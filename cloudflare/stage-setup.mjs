import {stageOwners} from "./stage-owners.mjs";
import {verifyWebOwner} from "./web-owner-policy.mjs";
import {connect} from "./account.mjs";
import {primaryCheckout} from "./portal-home.mjs";
import {ownerReceipt,inventory} from "./remote-mcp/staging.mjs";
import {attach,verifyWorker} from "./remote-mcp/publish.mjs";
import {ensureStorage,query} from "./provision.mjs";
import {verifyGate,workerBody} from "./deploy.mjs";
import {receipt,configuration,target,label,storage,root} from "./stage-state.mjs";
import {hash,mainHead} from "./stage-candidate.mjs";
import {schema,seed} from "./stage-data.mjs";
import {execFileSync} from "node:child_process";

function check(app,policy){
  if(app.name!==label||app.domain!==target.host||app.type!=="self_hosted"||!app.id||!app.aud||
    app.app_launcher_visible!==false||app.policies?.length!==1||app.policies[0].id!==policy||
    app.oauth_configuration?.enabled||app.destinations?.some(d=>d.uri!==target.host||d.type!=="public")||
    app.self_hosted_domains?.some(name=>name!==target.host))throw Error("Staging Access configuration changed");
}

async function prepare(operator,apply,verify,owners){
  const {api,email}=operator;
  const policy=await ownerReceipt(operator);
  const {state,save}=receipt(operator,apply);
  const inspect=async()=>{
    const live=await inventory(operator,policy,{target,label,check:(app,id)=>check(app,state.webOwner?.policy??id)});
    if(state.webOwner)await verifyWebOwner(api,live.app,policy,email,state.webOwner);
    return live;
  };
  let live=await inspect();
  await storage(api,state);
  if(live.app?.id!==state.app||live.domain?.id!==state.domain||!!live.worker!==!!state.workerTag||
    state.app&&(live.app.aud!==state.aud||state.issuer!==live.issuer))throw Error("Unexpected staging resources");
  console.log("RUDI staging owner, account and zone verified.",{access:!!live.app,storage:!!state.db,worker:!!live.worker,host:!!live.domain});
  if(owners){
    const result=await stageOwners(operator,{state,save},policy,apply);
    console.log(JSON.stringify(result));
    return;
  }
  if(!apply&&!verify)return;
  if(apply&&!state.app){
    const app=await api("/access/apps",{method:"POST",body:{name:label,type:"self_hosted",domain:target.host,
      app_launcher_visible:false,session_duration:"8h",policies:[{id:policy,precedence:1}]}});
    live=await inspect();
    if(!app.id||app.id!==live.app?.id)throw Error("Check staging Access creation");
    save({app:app.id,issuer:live.issuer,aud:live.app.aud});
  }
  if(!state.app||!apply&&(!state.db||!state.bucketCreated||!state.domain))throw Error("Incomplete staging setup");
  await ensureStorage({api,target},{state,save});
  await storage(api,state);
  const run=(sql,params)=>query(api,state.db,sql,params);
  const statements=schema();
  const schemaId=hash(JSON.stringify(statements));
  if(apply&&schemaId!==state.schema){
    for(const sql of statements)await run(sql);
    await seed(run);
    save({schema:schemaId});
  }
  const [data]=await run("SELECT COUNT(*) AS n FROM projects WHERE client='rudi-online' AND edited_by='sample-owner'");
  if(!data.n||state.schema!==schemaId)throw Error("Check synthetic data or staging schema");
  const config=configuration(state,email,state.sha??"0".repeat(40));
  if(apply&&!live.worker){
    const placeholder="export default {fetch(){return new Response(null,{status:503})}}";
    const created=await api(root,{method:"PUT",body:workerBody(config,placeholder)});
    if(created.id!==target.worker||!created.etag)throw Error("Check initial staging Worker");
    save({workerTag:created.etag,sha:"0".repeat(40),build:hash(placeholder)});
    await api(root+"/subdomain",{method:"POST",body:{enabled:false,previews_enabled:false}});
  }
  const id=await verifyWorker(api,config.bindings,state.workerTag,target);
  if(!state.releaseVersion&&apply)save({releaseVersion:id});
  if(id!==state.releaseVersion)throw Error("Staging version mismatch");
  if(!state.domain&&apply){
    if((await inspect()).app.id!==state.app)throw Error("Recheck staging Access");
    save({domain:await attach(api,live.zone,target)});
  }
  if((await inspect()).domain?.id!==state.domain)throw Error("Verify staging domain");
  await verifyGate(target,state);
  console.log("Staging host, version, isolated bindings, samples and Access verified.",state.sha);
}

try{
  const mode=process.argv[2];
  const owners=["--plan-stage-owners","--apply-stage-owners"].includes(mode);
  const apply=mode==="--setup-web-staging"||mode==="--apply-stage-owners";
  if(!process.env.PROJECTS_ACCESS_TOKEN||!owners&&!["--plan-web-staging","--verify-web-staging","--setup-web-staging"].includes(mode))
    throw Error("Use the interactive staging provisioner");
  if(apply||owners){
    const git=(...args)=>execFileSync("git",args,{cwd:primaryCheckout(),encoding:"utf8"}).trim();
    if(primaryCheckout().href!==new URL("../",import.meta.url).href||git("branch","--show-current")!=="main"||
      git("status","--porcelain")||git("rev-parse","HEAD")!==mainHead())throw Error("Use clean accepted main for staging");
  }
  await prepare(connect(),apply,mode==="--verify-web-staging",owners);
}catch(error){
  console.error("Staging paused.",error instanceof SyntaxError?"Invalid configuration":error.message);
  process.exitCode=1;
}
