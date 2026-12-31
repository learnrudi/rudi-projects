import {readFileSync} from "node:fs";
import {primaryCheckout} from "../portal-home.mjs";
import {pilot} from "../account.mjs";
import {verifyActivitySchema} from "../d1-baseline.mjs";
import {deployedWorker,query} from "../provision.mjs";
import {workerBody,verifyBindings} from "../deploy.mjs";
import {checksum} from "../storage.mjs";
import {bundleMcp} from "./bundle.mjs";
import {ownerOAuth,inventory} from "./staging.mjs";
import {verifyWorker,attach,discovery} from "./publish.mjs";
import {identitySchema,checkDedicated,attachIdentity,identityBindings} from "./identity-policy.mjs";
import {releaseOwner} from "./owner-release.mjs";

const target={host:"workspace-mcp.learnrudi.com",worker:"rudi-workspace-mcp-owner"};
const label="RUDI Workspace MCP owner";
const root="/workers/scripts/"+target.worker;

export async function baseStorage({api,email},issuer,receipt){
  const {bindings}=await deployedWorker(api,pilot);
  const expected={WORKSPACE_OWNER:email,CLIENT:"rudi",ACCESS_ISSUER:issuer,WORKSPACE_DOMAIN:pilot.zone,TASK_MANAGER:"1"};
  const storage=[{type:"d1",name:"DB",id:receipt.db},{type:"r2_bucket",name:"FILES",bucket_name:pilot.bucket}];
  if(!receipt.db||!receipt.workspaceApp||!receipt.live||!receipt.bucketCreated)throw Error("Missing base deployment receipt.");
  verifyBindings(bindings,[...storage,...plain(expected)],false);
  const web=await api("/access/apps/"+receipt.workspaceApp);
  if(!web.aud||!bindings.some(b=>b.name==="WORKSPACE_AUD"&&b.text===web.aud))throw Error("Check Workspace audience.");
  const tables=["projects","plan_ids","members","project_tab_access","workspace_client_plans","plan_activity",
    "workspace_activity","project_signin_links","original_tab_layouts","edits"];
  const rows=await query(api,receipt.db,"SELECT name FROM sqlite_schema WHERE type='table' AND name IN ("+tables.map(()=>"?").join(",")+")",tables);
  if(rows.length!==tables.length)throw Error("Incomplete Workspace schema.");
  await verifyActivitySchema((sql,args)=>query(api,receipt.db,sql,args),{base:true,required:true});
  return {storage,audiences:bindings.filter(b=>b.name.endsWith("_AUD")).map(b=>b.text)};
}
const plain=vars=>Object.entries(vars).map(([name,text])=>({type:"plain_text",name,text}));

export async function ownerDeployment(operator,policy,mode,pair,reader){
  const {api,email}=operator;
  const receipt=JSON.parse(readFileSync(new URL("private/cloudflare-rudi.local.json",primaryCheckout()),"utf8"));
  const authorizePair=pair?(api,id,app)=>checkDedicated(api,id,app,pair):undefined;
  const inspect=()=>inventory(operator,policy,{target,label,authorizePair});
  let state=await inspect();
  const {storage,audiences}=await baseStorage(operator,state.issuer,receipt);
  console.log("Verified RUDI owner, active Workspace storage, permissions schema and Access policy.",{
    app:!!state.app,worker:!!state.worker,hostname:!!state.domain});
  if(mode==="--update-mcp-owner"&&!pair)throw Error("Use the reviewed identity update with the approved pair.");
  if(pair||["--plan-mcp-owner","--update-mcp-owner","--rollback-mcp-owner"].includes(mode)){
    if(mode==="--plan-mcp-owner"&&!state.worker)return;
    const recheck=async()=>{
      const end=await inspect();
      if(!end.worker||!end.app||!end.domain||end.app.id!==state.app.id||end.app.aud!==state.app.aud||
        end.domain.id!==state.domain.id||end.zone!==state.zone||end.issuer!==state.issuer)
        throw Error("Owner configuration changed.");
      const latest=await baseStorage(operator,end.issuer,receipt);
      if(latest.audiences.includes(end.app.aud))throw Error("Shared owner audience.");
    };
    if(!state.domain?.id||!state.worker||!state.app?.aud||audiences.includes(state.app.aud))
      throw Error("Existing dedicated owner deployment required.");
    const bindings=[...storage,...plain({MCP_OWNER:email,MCP_AUD:state.app.aud,ACCESS_ISSUER:state.issuer,
      MCP_SCOPE:"rudi-online-owner"})];
    if(mode==="--verify-mcp-owner"&&pair&&state.app.policies[0].id===policy)throw Error("Dedicated identity policy required.");
    const additions=pair?await identityBindings(state.app,pair):[];
    if(reader){
      if(state.app.policies[0].id===policy||!await identitySchema(api,receipt.db))throw Error("Verify identity release first.");
      const {configureReader}=await import("./reader-deploy.mjs");
      const base={db:receipt.db,issuer:state.issuer,email,mcp:state.app.aud,audience:receipt.audience,workspace:receipt.workspaceAud,audiences};
      return configureReader({operator,target,bindings:[...bindings,...additions],recheck,mode,base,reader});
    }
    const options={api,app:state.app,shared:policy,pair,inspect};
    const prepare=async()=>{
      if(state.app.policies[0].id!==policy)throw Error("Verify the original owner policy before upgrade.");
      await identitySchema(api,receipt.db,true);
    };
    const restore=()=>attachIdentity({...options,restore:true});
    if(pair)console.log("Identity table",await identitySchema(api,receipt.db)?"verified":"pending");
    await releaseOwner({operator,target,bindings,recheck,mode,additions,prepare,restore});
    if(!pair||mode!=="--update-mcp-owner")return;
    if(!await identitySchema(api,receipt.db))throw Error("Missing identity schema.");
    await attachIdentity(options);
    const end=await inspect();
    if(end.app.policies[0].id===policy||end.app.aud!==state.app.aud)throw Error("Dedicated identity policy required.");
    return releaseOwner({operator,target,bindings,recheck,mode:"--verify-mcp-owner",additions});
  }
  const apply=mode==="--deploy-mcp-owner";
  const source=await bundleMcp("owner");
  const digest=await checksum(new TextEncoder().encode(source));
  if(apply&&!state.app){
    const app=await api("/access/apps",{method:"POST",body:{type:"self_hosted",domain:target.host,
      name:label,session_duration:"8h",app_launcher_visible:false,policies:[{id:policy,precedence:1}],oauth_configuration:ownerOAuth}});
    state=await inspect();
    if(!app.id||app.id!==state.app?.id)throw Error("Owner Access creation not confirmed.");
  }
  if(!state.app?.aud||audiences.includes(state.app.aud))throw Error("Dedicated MCP audience required.");
  const bindings=[...storage,...plain({MCP_OWNER:email,MCP_AUD:state.app.aud,ACCESS_ISSUER:state.issuer,
    MCP_BUILD:digest,MCP_SCOPE:"rudi-online-owner"})];
  let tag=state.worker?.etag;
  if(apply&&!state.worker){
    const config={main_module:"worker.mjs",compatibility_date:"2026-08-01",bindings};
    const created=await api(root,{method:"PUT",body:workerBody(config,source)});
    if(created.id!==target.worker||!created.etag)throw Error("Check owner Worker receipt.");
    tag=created.etag;
    await api(root+"/subdomain",{method:"POST",body:{enabled:false,previews_enabled:false}});
  }
  if(!tag)throw Error("No owner Worker.");
  const revision=await verifyWorker(api,bindings,tag,target);
  const domain=state.domain?.id||(apply&&await attach(api,state.zone,target));
  const end=await inspect();
  if(!domain||domain!==end.domain?.id||end.worker?.etag!==tag||state.app.aud!==end.app?.aud||
    state.issuer!==end.issuer||await verifyWorker(api,bindings,tag,target)!==revision)throw Error("Owner deployment changed.");
  await baseStorage(operator,end.issuer,receipt);
  await discovery(end.issuer,fetch,"https://"+target.host);
  console.log("Verified dedicated owner-only MCP deployment.",{revision,digest});
}
