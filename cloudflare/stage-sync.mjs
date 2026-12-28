import {connect} from "./account.mjs";
import {deployedWorker} from "./provision.mjs";
import {verifyBindings,verifyGate} from "./deploy.mjs";
import {promote,stageVersion} from "./release-version.mjs";
import {root,target,receipt,configuration,storage} from "./stage-state.mjs";
import {mainHead,candidate,hash} from "./stage-candidate.mjs";

// No Access credential, repository checkout, data migration, or configurable destination.
export async function inspectStaging(operator,state,source){
  const {api,email}=operator;
  if(!state.domain||!state.app||!state.schema||!state.db||!state.bucketCreated||!state.releaseVersion||
    !/^[0-9a-f]{40}$/.test(state.sha)||!/^https:\/\/[a-z0-9-]+\.cloudflareaccess\.com$/.test(state.issuer))
    throw Error("Require interactive staging setup");
  const [live,domains,flags,managed,custom]=await Promise.all([deployedWorker(api,target),api("/workers/domains"),
    api(root+"/subdomain"),api("/r2/buckets/"+target.bucket+"/domains/managed"),
    api("/r2/buckets/"+target.bucket+"/domains/custom"),storage(api,state),verifyGate(target,state)]);
  const bound=domains.filter(d=>d.service===target.worker||d.hostname===target.host);
  if(bound.length!==1||bound[0].id!==state.domain||bound[0].hostname!==target.host||bound[0].service!==target.worker||
    bound[0].environment!=="production"||bound[0].previews_enabled||bound[0].enabled===false||
    flags.enabled!==false||flags.previews_enabled!==false||managed.enabled!==false||custom.domains.length||
    live.id!==state.releaseVersion||live.tag!==state.workerTag)throw Error("Staging deployment drift");
  verifyBindings(live.bindings,configuration(state,email,state.sha).bindings);
  if(source&&(hash(source)!==state.build||!Buffer.from(await api(root,{binary:true})).includes(Buffer.from(source))))
    throw Error("Staged content differs");
}

export async function sync(operator,record,head=mainHead,read=candidate){
  const {state,save}=record;
  const sha=head();
  if(state.sha===sha)return "Already staged "+sha;
  const {source,digest,run}=read(sha,state.schema);
  await inspectStaging(operator,state);
  const config=configuration(state,operator.email,sha);
  const entry={operator,target,root,state,config,build:digest,previous:state.releaseVersion,
    previousConfig:configuration(state,operator.email,state.sha),schema:state.schema,
    save:patch=>save({...patch,sha,run,verified:new Date().toISOString()})};
  const version=await stageVersion(entry,source);
  await inspectStaging(operator,state);
  if(sha!==head())throw Error("Main changed during upload");
  await promote(entry,source,version,async tag=>{
    await inspectStaging(operator,{...state,workerTag:tag,releaseVersion:version,sha,build:digest});
    if(sha!==head())throw Error("Main changed during verification");
  });
  return "Staged "+sha+" "+digest;
}

export async function update(){
  const operator=connect();
  const record=receipt(operator);
  if(record.state.sha===mainHead())return "Already staged "+record.state.sha;
  return sync(operator,receipt(operator,true));
}
