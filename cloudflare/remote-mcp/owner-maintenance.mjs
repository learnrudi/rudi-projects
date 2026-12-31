import {createHash} from "node:crypto";
import {setupSchema} from "./setup-migration.mjs";
import {runMigration,directorySchema} from "../directory-migration.mjs";
import {deployedWorker,query} from "../provision.mjs";
import {inventory,codeCallback,checkApp,ownerOAuth} from "./staging.mjs";
import {readFileSync} from "node:fs";
import {isDeepStrictEqual as same} from "node:util";
import {primaryCheckout} from "../portal-home.mjs";
import {baseStorage} from "./owner-deploy.mjs";
import {identityBindings,identitySchema,checkPair,checkDedicated} from "./identity-policy.mjs";
import {sameAccessOwner} from "./owner-same-access.mjs";
import {releaseOwner} from "./owner-release.mjs";

const baseline={id:"714f9d0a-adce-4e57-a182-ddde957cc09a",
  digest:"b26542efdd46f98d8f0e9636b2a80471ef1a493d8563d95bf9e0d17787773039"};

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
  if(mode.endsWith("-session-owner")){
    const verified=async()=>{
      const end=await inspect();
      if(end.domain?.id!==state.domain.id||end.zone!==state.zone||end.issuer!==state.issuer||
        end.app?.aud!==state.app.aud||end.app?.id!==state.app.id||end.app?.policies?.[0]?.id!==state.app.policies[0].id)
        throw Error("Owner destination changed.");
      return end;
    };
    if(mode==="--diagnose-session-owner")return sessionEvents(api,state.app);
    return ownerSession({api,app:state.app,inspect:verified,apply:mode==="--apply-session-owner"});
  }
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
  }
  if(mode.endsWith("-outreach-owner")){
    const {configureOutreach}=await import("./outreach-deploy.mjs");
    return configureOutreach({operator,target,bindings,mode,recheck,live});
  }
  const release=mode=>releaseOwner({operator,target,bindings,mode,recheck,baseline});
  const run=(sql,params)=>query(api,receipt.db,sql,params);
  if(mode.endsWith("-setup-owner")){
    await release("--plan-mcp-owner");
    await recheck();
    const ready=await setupSchema(run,mode==="--migrate-setup-owner");
    console.log(ready?"Verified owner setup schema.":"Owner setup schema migration required.");
    return;
  }
  const writerMaintenance=mode.endsWith("-maintenance-owner")&&!!field("MCP_PORTAL_WRITER");
  const checkRelease=writerMaintenance||["--plan-maintenance-owner","--update-maintenance-owner","--verify-maintenance-owner"].includes(mode);
  if(checkRelease&&!await setupSchema(run))
    throw Error("Check the owner setup migration first.");
  if(mode.endsWith("-directory-owner")){
    await release("--plan-mcp-owner");
    await recheck();
    return runMigration(operator,receipt.db,mode);
  }
  if(checkRelease&&!await directorySchema(run))
    throw Error("Check the RUDI directory migration first.");
  if(mode==="--resume-maintenance-owner"&&!writerMaintenance)throw Error("Expected an enrolled Owner writer.");
  if(writerMaintenance){
    const resumeId=mode==="--resume-maintenance-owner"?readFileSync(0,"utf8").trim():undefined;
    return sameAccessOwner({operator,target,bindings,mode,recheck,resumeId});
  }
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

// Access configuration only. No Worker publish, policy edit or token exchange.
export async function ownerSession({api,app,inspect,apply}){
  const policy=app.policies[0].id;
  checkApp(app,policy,{target,label});
  const desired=ownerOAuth.grant.session_duration;
  const grant=app.oauth_configuration.grant;
  if(!grant?.session_duration||!grant.access_token_lifetime)throw Error("Unknown OAuth grant settings.");
  console.log("Verified owner durations",{accessToken:grant.access_token_lifetime,
    refreshGrant:grant.session_duration,browser:app.session_duration,requestedGrant:desired});
  if(!apply||grant.session_duration===desired)return;
  if(grant.session_duration!=="8h")throw Error("Unexpected prior OAuth grant duration.");
  const expected=structuredClone(app);
  expected.oauth_configuration.grant.session_duration=desired;
  const body={...expected,policies:[{id:policy,precedence:1}]};
  for(const key of ["id","aud","created_at","updated_at","uid","account_id"])delete body[key];
  if(!same((await inspect()).app,app))throw Error("Owner application changed. Recheck before applying.");
  await api("/access/apps/"+app.id,{method:"PUT",body});
  const saved=(await inspect()).app;
  if(!same(comparable(saved),comparable(expected)))throw Error("Recheck owner application after the session update.");
  console.log("Verified 14-day owner OAuth grant and unchanged remaining settings.");
}

// Aggregate only this application's recent authentication outcomes. Avoid
// fetching addresses, client IPs, identifiers for individuals or credentials.
export async function sessionEvents(api,app){
  checkApp(app,app.policies[0].id,{target,label});
  const since=new Date(Date.now()-24*60*60*1000).toISOString();
  const query=new URLSearchParams({app_uid:app.id,app_uidOp:"eq",since,per_page:"100",
    fields:"app_uid,allowed,created_at,action"});
  const rows=await api("/access/logs/access_requests?"+query);
  const events=rows.filter(r=>r.app_uid===app.id);
  if(rows.length&&!events.length)throw Error("No verified owner events in result.");
  const times=events.map(e=>Date.parse(e.created_at)).filter(Number.isFinite).sort((a,b)=>b-a);
  console.log("Owner authentication events over 24 hours",{allowed:events.filter(r=>r.allowed===true).length,
    denied:events.filter(r=>r.allowed===false).length,last:times.length?new Date(times[0]).toISOString():null,
    recentIntervalsMinutes:times.slice(1,10).map((at,i)=>Math.round((times[i]-at)/60000))});
}
