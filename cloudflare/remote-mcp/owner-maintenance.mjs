import {createHash} from "node:crypto";
import {runMigration,directorySchema} from "../directory-migration.mjs";
import {deployedWorker,query} from "../provision.mjs";
import {inventory,codeCallback,checkApp} from "./staging.mjs";
import {readFileSync} from "node:fs";
import {isDeepStrictEqual as same} from "node:util";
import {primaryCheckout} from "../portal-home.mjs";
import {baseStorage} from "./owner-deploy.mjs";
import {identityBindings,identitySchema,checkPair,checkDedicated} from "./identity-policy.mjs";
import {releaseOwner} from "./owner-release.mjs";

const baseline={id:"46b9a4ed-511b-424d-b7ba-13e2c6ae5b27",
  digest:"f8dfbef249945e0eedaae01c7e025dd6b87b71d78bc2d3409317d27cd6e2b6a6"};

const target={host:"workspace-mcp.learnrudi.com",worker:"rudi-workspace-mcp-owner"};
const label="RUDI Workspace MCP owner";

export async function maintain(operator,policy,mode){
  const {api,email}=operator;
  const live=await deployedWorker(api,target);
  const field=name=>live.bindings.find(b=>b.type==="plain_text"&&b.name===name)?.text;
  const pair=checkPair({owner:field("MCP_OWNER"),alternate:field("MCP_ALTERNATE")},email);
  const authorizePair=(api,id,app)=>checkDedicated(api,id,app,pair);
  const inspect=()=>inventory(operator,policy,{target,label,authorizePair});
  const state=await inspect();
  if(!state.worker||!state.domain?.id||!state.app?.aud||state.app.policies[0].id===policy||
     state.app.aud!==field("MCP_AUD")||state.issuer!==field("ACCESS_ISSUER")||
     field("MCP_SCOPE")!=="rudi-online-owner")throw Error("Expected the paired owner release.");
  if(mode==="--inspect-maintenance-owner"){
    console.log("Paired owner MCP version.",{id:live.id,digest:field("MCP_BUILD"),bindings:live.bindings.map(b=>b.name)});
    return;
  }
  const receipt=JSON.parse(readFileSync(new URL("private/cloudflare-rudi.local.json",primaryCheckout()),"utf8"));
  const storage=async()=>{
    const base=await baseStorage(operator,state.issuer,receipt);
    if(base.audiences.includes(state.app.aud)||!await identitySchema(api,receipt.db))
      throw Error("Verify dedicated owner and identity migration.");
    return base;
  };
  const bindings=[...(await storage()).storage,...await identityBindings(state.app,pair)];
  for(const name of ["MCP_OWNER","MCP_AUD","ACCESS_ISSUER","MCP_SCOPE"])
    bindings.push({name,type:"plain_text",text:field(name)});
  // Pin the complete opaque portal binding tuple. The scoped writer rechecks
  // the portal separately and preserves the route and both storage bindings.
  const keep=live.bindings.filter(b=>["PORTAL_DB","PORTAL_FILES","MCP_PORTAL"].includes(b.name))
    .sort((a,b)=>a.name.localeCompare(b.name));
  const tuple=keep.map(t=>[t.name,t.type,t.text??t.id??t.bucket_name]);
  if(createHash("sha256").update(JSON.stringify(tuple)).digest("hex")!==
    "997fb8bc2bf7e8af771acf4425c101e9253d5a468cd05e6eb25d7bab044dd40c")
    throw Error("Unexpected existing reader bindings.");
  bindings.push(...keep);
  const recheck=async()=>{
    const end=await inspect();
    if(!same(end.app,state.app)||end.domain?.id!==state.domain.id||end.issuer!==state.issuer||
       end.zone!==state.zone||!end.worker)throw Error("Owner configuration changed.");
    await storage();
  };
  if(mode.endsWith("-writer-owner")){
    const {configureWriter}=await import("./writer-deploy.mjs");
    return configureWriter({operator,target,bindings,keep,mode,receipt,storage,recheck,field});
  }
  if(field("MCP_PORTAL_WRITER")){
    const {writerPin}=await import("./portal-writer.mjs");
    const text=await writerPin(Object.fromEntries(bindings.map(b=>[b.name,b.text])));
    if(text!==field("MCP_PORTAL_WRITER"))throw Error("Unexpected portal writer binding.");
    bindings.push({type:"plain_text",name:"MCP_PORTAL_WRITER",text});
    if(mode==="--rollback-maintenance-owner")throw Error("Use the scoped writer rollback.");
  }
  const release=mode=>releaseOwner({operator,target,bindings,mode,recheck,baseline});
  if(mode.endsWith("-directory-owner")){
    await release("--plan-mcp-owner");
    await recheck();
    return runMigration(operator,receipt.db,mode);
  }
  if(["--update-maintenance-owner","--verify-maintenance-owner"].includes(mode)&&
    !await directorySchema((sql,params)=>query(api,receipt.db,sql,params)))
    throw Error("Check the RUDI directory migration first.");
  if(!mode.endsWith("-callback-owner"))return release(mode.replace("-maintenance-","-mcp-"));
  await release("--plan-mcp-owner");
  return callback({api,app:state.app,inspect,apply:mode==="--apply-callback-owner"});
}

function comparable(app){
  const copy=structuredClone(app);
  delete copy.updated_at;
  copy.oauth_configuration.dynamic_client_registration.allowed_uris.sort();
  return copy;
}

// Separate operator action. Never enable unrestricted loopback redirects.
export async function callback({api,app,inspect,apply}){
  const policy=app.policies[0].id;
  checkApp(app,policy,{target,label});
  const expected=structuredClone(app);
  const dcr=expected.oauth_configuration.dynamic_client_registration;
  if(dcr.allowed_uris.includes(codeCallback)){
    console.log("Verified Claude Code owner callback.");
    return;
  }
  if(!apply){
    console.log("Pending single owner callback.",codeCallback);
    return;
  }
  dcr.allowed_uris.push(codeCallback);
  if(!same((await inspect()).app,app))throw Error("Owner application changed.");
  const body={...expected,policies:[{id:policy,precedence:1}]};
  for(const key of ["id","aud","created_at","updated_at","uid","account_id"])delete body[key];
  await api("/access/apps/"+app.id,{method:"PUT",body});
  const next=(await inspect()).app;
  if(!same(comparable(next),comparable(expected)))throw Error("Recheck owner application before continuing.");
  console.log("Verified one added Claude Code callback and unchanged owner settings.");
}
