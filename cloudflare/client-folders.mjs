import {spawnSync} from "node:child_process";
import {homedir} from "node:os";
import {join} from "node:path";
import {fileURLToPath} from "node:url";
import {hostedLink} from "../src/workspace-tree.mjs";
import {clientAccess,signature} from "./client-access.mjs";
import {registeredTarget,launchClient} from "./request.mjs";
import {validCompanyLabel} from "./onboarding.mjs";
import {inspect,query,deployedWorker,ensureStorage} from "./provision.mjs";
import {verifyGate,checkWorker} from "./deploy.mjs";

const helper=fileURLToPath(new URL("client-folders.py",import.meta.url));
function python(script,input){
  const {HOME,PATH,USER,LANG,TMPDIR}=process.env;
  return spawnSync("python3",["-IB",script],{
    input,env:{HOME,PATH,USER,LANG,TMPDIR},encoding:"utf8",timeout:65000,maxBuffer:65536
  });
}

// Resolve only the caller's physical client entry. A name from a form never selects a share.
export function activeClient(){
  const base=join(homedir(),"RUDI/workspaces/clients");
  if(!process.cwd().startsWith(base+"/"))return null;
  const result=python(join(homedir(),".codex/skills/rudi-projects/scripts/organization.py"));
  const id=/^clients\/([a-z0-9-]+)$/.exec(result.stdout?.trim())?.[1];
  if(result.status!==0||!id||!validCompanyLabel(id)||process.cwd()!==join(base,id))
    throw Error("Open the exact registered client workspace.");
  return id;
}

function layout(link,approved){
  const result=python(helper,JSON.stringify({link,approved}));
  const value=JSON.parse(result.stdout||"{}");
  if(result.status!==0||!value.identity||!Array.isArray(value.missing))
    throw Error(value.error||"Unable to verify the client folder plan.");
  return value;
}

export function folderTarget(input,scope){
  const client=launchClient(input),{slug,type,owner}=input;
  if(!validCompanyLabel(client)||client!==scope||typeof owner!=="string"||
    !/^[^\s@]+@[^\s@]+$/.test(owner)||typeof slug!=="string"||slug.length<2)
    throw Error("Review the selected client, owner and initiative.");
  const {url}=hostedLink({client,slug,type,registration:"0".repeat(64)});
  return {client,slug,type,owner:owner.toLowerCase(),clientName:input.client.trim(),url};
}

function linkFor(target,state,project){
  const registration=signature([state.db,state.domain,project.initial,target.client,target.slug]);
  return hostedLink({...target,registration});
}

// Only the scoped operator can confirm the existing deployment. This path
// never creates a Worker, writes D1, seeds a plan or reconciles access.
export async function verifyHosted(operator,record,selection,issuer,probe=fetch){
  const {client,clientName,slug,type,owner,url}=selection;
  const state=record?.resources;
  const matches=record?.projects?.filter(p=>p.slug===slug);
  const project=matches?.[0];
  if(record?.portal||record?.key!==signature([operator.account,operator.email,client,clientName])||
    matches?.length!==1||!project.live||!project.seeded||!project.initial||!state?.db||!state.bucketCreated||
    !state.domain||!state.policy||!state.app||!state.configured||state.pendingAdmission||!state.admission||
    state.companySubdomain!==client||state.resourceStyle!=="workspace"||!state.schema||!state.workerTag)
    throw Error("Verify the original operator and completed collaborative Workspace registration.");
  const target=registeredTarget(client,slug,state);
  if("https://"+target.host+"/projects/"+slug!==url)throw Error("Hosted address mismatch.");
  const connection={...operator,target};
  const receipt={state,save(){throw Error("No configuration changes allowed.")}};
  await inspect(connection,receipt);
  await ensureStorage(connection,receipt);
  const access=await clientAccess(connection,receipt,[{email:owner}],issuer,false);
  const live=await deployedWorker(operator.api,target);
  if(live.tag!==state.workerTag||state.releaseVersion&&live.id!==state.releaseVersion)
    throw Error("Live Worker differs from registration.");
  await checkWorker(connection,state,access,undefined,live);
  await verifyGate(target,access,probe);
  const rows=await query(operator.api,state.db,
    `SELECT p.client,p.slug,json_extract(p.document,'$.type') AS type FROM projects p
     JOIN members m ON m.project=p.slug WHERE p.client=? AND p.slug=? AND p.active=1
     AND m.email=? AND m.enabled=1 AND m.role='owner'`,[client,slug,owner]);
  if(rows.length!==1||rows[0].client!==client||rows[0].slug!==slug||rows[0].type!==type)
    throw Error("The live initiative type, ID or active owner did not match.");
  return linkFor(selection,state,project);
}

export async function connectFolders({operator,store,selection,issuer,proof,apply=false},
  verify=verifyHosted,folders=layout){
  const record=store.read();
  const link=await verify(operator,record,selection,issuer);
  const preview=folders(link);
  const digest=signature([selection,link,preview]);
  if(signature(store.read())!==signature(record))throw Error("Registration changed. Review again.");
  const result={url:link.url,folder:preview.folder,legacy:preview.legacy,missing:preview.missing};
  if(!apply)return {...result,proof:digest};
  if(proof!==digest)throw Error("Folder plan changed. Review the current plan.");
  const saved=folders(link,preview);
  if(saved.missing.length||saved.folder!==preview.folder)throw Error("Verify incomplete folder setup.");
  return {...result,missing:[],status:preview.missing.length?"connected":"current"};
}

// New launch requests opt in explicitly. A conflict stops before any provider
// mutation. Resume a completed launch with the separate connection command.
export function prepareFolders(request,scope,record,folders=layout){
  const {target,plan,owner,clientName,action}=request;
  if(action==="portal"||target.worker!==target.client+"-workspace"||target.host!==target.client+".learnrudi.com")
    throw Error("Folder onboarding requires a collaborative short address.");
  const selection=folderTarget({client:clientName,owner,slug:target.slug,type:plan.type},scope);
  const project=record?.projects?.find(p=>p.slug===target.slug);
  const link=project?.live?linkFor(selection,record.resources,project):hostedLink({...selection,registration:"0".repeat(64)});
  const preview=folders(link);
  if(!project?.live&&preview.identity["hosted.json"])throw Error("A hosted link already occupies this folder.");
  return async(operator,store,issuer,verify=verifyHosted)=>{
    const saved=store.read();
    const confirmed=await verify(operator,saved,selection,issuer);
    if(signature(store.read())!==signature(saved))throw Error("Registration changed.");
    const after=folders(confirmed,preview);
    if(after.missing.length||after.folder!==preview.folder)throw Error("Verify incomplete folder setup.");
    return after.folder;
  };
}
