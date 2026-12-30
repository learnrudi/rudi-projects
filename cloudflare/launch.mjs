import {activeClient,prepareFolders} from "./client-folders.mjs";
import {activatePortal} from "./portal-launch.mjs";
import {pilot} from "./account.mjs";
import {verifyPilot} from "./verify.mjs";
import {prepare,launchClient} from "./request.mjs";
import {clientAccess} from "./client-access.mjs";
import {journal,openLaunch,exclusive} from "./journal.mjs";
import {inspect,ensureStorage,initialize,query,seedProject} from "./provision.mjs";
import {checkWorker,upload,previewDomain,attach,release} from "./deploy.mjs";
import {onboardingSchema} from "./relationships-inventory.mjs";

export async function activateProject(operator,request,anchor,store,probe=fetch){
  if(request.action==="portal")return activatePortal(operator,request,anchor,store,probe);
  const {target,owner,members,plan,url}=request;
  const connection={...operator,target,email:owner};
  const {api}=connection;
  const rudi=target.client===pilot.client;
  const receipt=openLaunch(operator,request,anchor.receipt.state,store);
  const {state,save}=receipt;
  const zone=await inspect(connection,receipt);
  const existing=!!state.live;
  const run=(sql,params)=>query(api,state.db,sql,params);
  if(state.domain){
    if(!state.configured||!state.app||!state.policy||!state.db||!state.bucketCreated)
      throw Error("Incomplete workspace receipt");
    const [row]=await run("SELECT active FROM projects WHERE slug=?",[target.slug]);
    if(row&&!state.initial)throw Error("Project URL already exists outside this launch");
    if(!row&&state.seeded)throw Error("Project data is missing");
  }
  const before=state.db?await onboardingSchema(run,state,target.client):{};
  if(!existing)receipt.begin();
  const root=await ensureStorage(connection,receipt);
  if(!rudi&&!state.schema){
    await initialize(run);
    save({schema:true,tabDefaults:true});
  }
  // The seed stays inactive. Stage a closed Worker to preview DNS before changing Access.
  if(!state.domain&&rudi)throw Error("Missing RUDI binding");
  await seedProject(connection,receipt,root,plan,members);
  if(!state.domain){
    if(!state.configured)await upload(connection,receipt);
    await previewDomain(connection,zone);
  }
  const access=rudi?anchor.access:await clientAccess(connection,receipt,members,anchor.access.issuer,!existing);
  if(state.domain)await checkWorker(connection,state,access);
  else{
    await upload(connection,receipt,access);
    await attach(connection,receipt,zone);
  }
  const verified=rudi?(await verifyPilot(operator)).access:
    await clientAccess(connection,receipt,members,anchor.access.issuer,false);
  if(verified.audience!==access.audience||verified.issuer!==access.issuer)throw Error("Access target changed");
  const {boundary,ledger}=await onboardingSchema(run,state,target.client);
  if(boundary!==before.boundary)throw Error("D1 schema changed during onboarding");
  if(!existing&&!rudi&&ledger)save({onboardingD1:ledger});
  await release(connection,receipt,access,probe);
  return {url,existing,...(ledger?{ledger}:{})};
}

export async function launch(operator,input){
  const client=launchClient(input);
  if(input.clientFolders!==undefined&&typeof input.clientFolders!=="boolean")
    throw Error("Check the client folder selection.");
  const scope=activeClient();
  if((scope||input.clientFolders)&&client!==scope)throw Error("Open this client's registered workspace first.");
  return exclusive(".publish",()=>exclusive(client,async()=>{
    const store=journal(client);
    const request=prepare(input,operator.email,store.read());
    const finish=input.clientFolders&&prepareFolders(request,scope,store.read());
    const anchor=await verifyPilot(operator);
    const result=await activateProject(operator,request,anchor,store);
    if(!finish)return result;
    try{return {...result,folder:await finish(operator,store,anchor.access.issuer)}}
    catch{throw Error("Online launch succeeded. Review the client folders with --plan-client-folders before connecting.")}
  }));
}
