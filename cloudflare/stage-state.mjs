import {homedir} from "node:os";
import {join} from "node:path";
import {existsSync,readFileSync,writeFileSync,mkdirSync,lstatSync,renameSync} from "node:fs";
import {hash} from "./stage-candidate.mjs";

export const target=Object.freeze({worker:"rudi-workspace-web-staging",host:"staging.workspace.learnrudi.com",
  database:"rudi-workspace-web-staging-db",bucket:"rudi-workspace-web-staging-files"});
export const root="/workers/scripts/"+target.worker;
export const directory=join(homedir(),".rudi","workspace-web-staging");
export const label="RUDI Workspace web staging";
export const service="com.learnrudi.workspace-staging";

export function receipt(operator,write=false){
  const file=join(directory,"receipt.json");
  const key=hash(JSON.stringify([operator.account,operator.email,target]));
  if(write)mkdirSync(directory,{mode:0o700,recursive:true});
  for(const name of [directory,file])if(existsSync(name)){
    const stat=lstatSync(name);
    if(stat.uid!==process.getuid()||stat.mode&0o077||stat.isSymbolicLink())throw Error("Check staging file ownership");
  }
  const state=existsSync(file)?JSON.parse(readFileSync(file,"utf8")):{key};
  if(state.key!==key)throw Error("Staging account mismatch");
  function save(patch){
    if(!write)throw Error("Read-only staging receipt");
    const next={...state,...patch};
    writeFileSync(file+".new",JSON.stringify(next),{mode:0o600,flag:"wx"});
    renameSync(file+".new",file);
    Object.assign(state,patch);
  }
  return {state,save};
}

export function configuration(state,email,sha){
  if(!state.db||!state.aud||!state.issuer||!sha||!email)throw Error("Incomplete staging configuration");
  const values={STAGE_BUILD:sha,STAGE_OWNER:email,STAGE_ISSUER:state.issuer,STAGE_AUD:state.aud};
  const link=state.webOwner;
  if(link){
    if(!state.app||link.app!==state.app||link.domain!==target.host||link.aud!==state.aud||
       link.owner!==email||!link.policy||link.original===link.policy||
       typeof link.alternate!=="string"||!/^[a-z0-9._+-]+@learnrudi\.com$/.test(link.alternate)||link.alternate===email)
      throw Error("Check staging owner registration");
    values.STAGE_OWNER=link.alternate;
    values.STAGE_FALLBACK=email;
  }
  return {main_module:"worker.mjs",compatibility_date:"2026-08-01",bindings:[
    {type:"d1",name:"STAGE_DB",id:state.db},{type:"r2_bucket",name:"STAGE_FILES",bucket_name:target.bucket},
    ...Object.entries(values).map(([name,text])=>({type:"plain_text",name,text}))]};
}

export async function storage(api,state){
  const [db,r2]=await Promise.all([api("/d1/database?per_page=100"),api("/r2/buckets")]);
  const database=db.find(d=>d.name===target.database);
  const bucket=r2.buckets.find(b=>b.name===target.bucket);
  if(database?.uuid!==state.db||bucket?.creation_date!==state.bucketCreated||
    !!database!==!!state.db||!!bucket!==!!state.bucketCreated)throw Error("Staging storage ownership mismatch");
}
