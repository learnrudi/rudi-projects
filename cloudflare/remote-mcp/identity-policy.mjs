import {isDeepStrictEqual as same} from "node:util";
import {readFileSync} from "node:fs";
import {query} from "../provision.mjs";
import {checksum} from "../storage.mjs";

const label="RUDI Workspace MCP paired sign-in";
const rulePath="/access/policies/";
const schema=readFileSync(new URL("identity.sql",import.meta.url),"utf8").trim();
const normalize=sql=>sql.replace(" IF NOT EXISTS","").replace(/;$/,"").replace(/\s+/g," ").trim();

export async function identitySchema(api,db,apply=false){
  const read=()=>query(api,db,"SELECT type,sql FROM sqlite_schema WHERE tbl_name='mcp_identity_links' AND type IN ('table','trigger','view')");
  let rows=await read();
  if(!rows.length&&apply){
    await query(api,db,schema);
    rows=await read();
  }
  if(!rows.length&&!apply)return false;
  if(rows.length!==1||rows[0].type!=="table"||normalize(rows[0].sql)!==normalize(schema))
    throw Error("Unexpected MCP identity schema.");
  return true;
}

export function checkPair(input,email){
  if(!input||input.owner!==email||typeof input.alternate!=="string"||
     !/^[a-z0-9._+-]+@learnrudi\.com$/.test(input.alternate)||input.alternate===email||
     Object.keys(input).some(k=>!["owner","alternate"].includes(k)))throw Error("Supply the exact approved pair.");
  return input;
}

export async function identityBindings(app,pair){
  const bytes=new TextEncoder().encode(JSON.stringify([app.id,app.aud,pair.owner,pair.alternate]));
  return [{type:"plain_text",name:"MCP_ALTERNATE",text:pair.alternate},
    {type:"plain_text",name:"MCP_GENERATION",text:await checksum(bytes)}];
}

function definition(pair){
  return {name:label,decision:"allow",require:[],exclude:[],
    include:[pair.owner,pair.alternate].sort().map(email=>({email:{email}}))};
}
export async function checkDedicated(api,id,app,pair,attached=true){
  if(!id||!app?.id||!pair)throw Error("Expected dedicated MCP sign-in.");
  const rule=await api(rulePath+id);
  const expected=definition(pair);
  const allow=rule.include??[];
  const exact=allow.length===2&&expected.include.every(entry=>allow.some(item=>same(item,entry)));
  if(rule.id!==id||rule.name!==label||rule.decision!=="allow"||rule.require?.length||rule.exclude?.length||
     !exact)throw Error("Unexpected MCP sign-in rule.");
  const usage=await api(rulePath+id+"/usage");
  if(!Array.isArray(usage.apps)||usage.cross_account?.length||usage.apps.length!==(attached?1:0)||
      attached&&usage.apps[0].id!==app.id)throw Error("MCP sign-in rule is shared or detached.");
}

async function dedicated(api,app,pair){
  const policies=await api("/access/policies?per_page=100");
  const matches=policies.filter(p=>p.name===label);
  if(matches.length>1)throw Error("Ambiguous MCP sign-in policy.");
  const rule=matches[0]??await api("/access/policies",{method:"POST",body:definition(pair)});
  await checkDedicated(api,rule.id,app,pair,false);
  return rule.id;
}

function invariant(app){
  const result={...app};
  for(const field of ["created_at","updated_at","policies"])delete result[field];
  return result;
}

// Change one application reference only. Never edit a shared or reusable rule.
export async function attachIdentity({api,app,shared,pair,inspect,restore=false}){
  const original=app.policies[0].id;
  if(restore?original===shared:original!==shared)return;
  const selected=restore?shared:await dedicated(api,app,pair);
  const current=(await inspect()).app;
  if(!same(app,current)||app.domain!=="workspace-mcp.learnrudi.com"||!selected||selected===original)
    throw Error("Owner Access application changed.");
  const body={...app,policies:[{id:selected,precedence:1}]};
  for(const key of ["id","aud","created_at","updated_at","uid","account_id"])delete body[key];
  await api("/access/apps/"+app.id,{method:"PUT",body});
  const next=(await inspect()).app;
  if(!same(invariant(next),invariant(app))||next.policies.length!==1||next.policies[0].id!==selected)
    throw Error("Recheck the owner application and sign-in policy before continuing.");
  console.log(restore?"Original owner policy restored.":"Verified isolated owner MCP sign-in policy.");
}
