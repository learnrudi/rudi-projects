// Operator-side only. Never infer a database, bucket or owner from the request.
import {isDeepStrictEqual as same} from "node:util";
import {checkpoint,pilot} from "./account.mjs";
import {journal} from "./journal.mjs";
import {deployedWorker} from "./provision.mjs";
import {verifyBindings} from "./deploy.mjs";
import {validId} from "./workspace-clients.mjs";
import {signature} from "./client-access.mjs";

async function registered(operator){
  const {state}=await checkpoint(operator,false);
  return {anchor:state,launch:journal(pilot.client).read()};
}

function readyLaunch(launch,state){
  if(!same(launch?.resources,state)||!Array.isArray(launch?.projects)||launch.portal)return false;
  const seen=new Set([pilot.slug]);
  for(const project of launch.projects){
    if(project?.live!==true||project.seeded!==true||typeof project.slug!=="string"||
        !/^[a-z0-9][a-z0-9-]{0,78}[a-z0-9]$/.test(project.slug)||seen.has(project.slug))return false;
    seen.add(project.slug);
  }
  return true;
}

// A binding provider is scoped once, after checking the original primary
// registration. There is no credential discovery or fallback to a local DB.
export async function rudiUpgradeTarget(operator,readRegistration=registered){
  const {account,email,api}=operator;
  const {anchor:state,launch}=structuredClone(await readRegistration(operator));
  if(!account||!email||!state?.live||!state.configured||!state.workspaceActive||
      !state.workspaceApp||!state.workspacePolicy||state.pendingAdmission||
      !validId(state.db)||!state.bucketCreated||!state.workerTag||!state.releaseVersion||
      !state.build||!readyLaunch(launch,state))throw Error("RUDI registration is not pinned");
  const registration={account,worker:pilot.worker,client:pilot.client,organization:"rudi",
    database:pilot.database,uuid:state.db,bucket:pilot.bucket,created:state.bucketCreated,
    releaseD1:state.releaseD1,onboardingD1:state.onboardingD1};
  const expected=[{name:"DB",type:"d1",id:state.db},{name:"FILES",type:"r2_bucket",bucket_name:pilot.bucket},
    ...Object.entries({CLIENT:"rudi",WORKSPACE_DOMAIN:pilot.zone,WORKSPACE_OWNER:email,
      TASK_MANAGER:"1"}).map(([name,text])=>({type:"plain_text",name,text}))];
  const deployment=signature([registration,state.releaseVersion,state.workerTag,state.build,email,launch]);
  const root="/r2/buckets/"+pilot.bucket;
  async function inspect(){
    const latest=await readRegistration(operator);
    if(operator.account!==account||operator.email!==email||
        !same(latest.anchor,state)||!same(latest.launch,launch))throw Error("RUDI receipt changed");
    const [live,db,store,managed,custom]=await Promise.all([deployedWorker(api,pilot),
      api("/d1/database/"+state.db),api(root),api(root+"/domains/managed"),api(root+"/domains/custom")]);
    if(live.id!==state.releaseVersion||live.tag!==state.workerTag||
        db.uuid!==state.db||db.name!==pilot.database||store.name!==pilot.bucket||
        store.creation_date!==state.bucketCreated||managed.enabled!==false||
        !Array.isArray(custom.domains)||custom.domains.length||
        new Set(live.bindings.map(b=>b.name)).size!==live.bindings.length||
        live.bindings.some(b=>b.name==="PORTAL_DIGEST"))throw Error("RUDI deployment changed");
    verifyBindings(live.bindings,expected,false);
    return {account,worker:pilot.worker,database:db,store:{...store,managed:false,domains:[]},bindings:live.bindings};
  }
  await inspect();
  const slugs=[pilot.slug,...launch.projects.map(project=>project.slug)].sort();
  return {registration,inspect,deployment,owner:email,slugs};
}
