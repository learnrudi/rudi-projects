import {readFileSync} from "node:fs";
import {clientAccess,signature} from "./client-access.mjs";
import {deployedWorker,ensureStorage,initialize,inspect,query,seedProject} from "./provision.mjs";
import {attach,previewDomain,verifyBindings,workerBody} from "./deploy.mjs";
import {portalBundle} from "./portal-bundle.mjs";
import {portalTabs} from "./portal-profile.mjs";
import {portalSite,storeProfile} from "./portal-store.mjs";
import {portalMetadata,prepareReviewed} from "./reviewed-release.mjs";

async function portalAccess(connection,receipt,viewers,issuer){
  const {target,api,email}=connection,{state,save}=receipt;
  const view=await clientAccess(connection,receipt,viewers,issuer,true);
  const editorState={app:state.editorApp,policy:state.ownerPolicy,admission:state.ownerAdmission};
  const editor={state:editorState,save(fields){
    Object.assign(editorState,fields);
    save({editorApp:editorState.app,ownerPolicy:editorState.policy,ownerAdmission:editorState.admission});
  }};
  const owner=await clientAccess({...connection,target:{...target,host:target.host+"/projects"}},editor,[{email}],issuer,true);
  const emails=viewers.map(m=>m.email).sort();
  const app=await api("/access/apps/"+state.app);
  if(owner.audience===view.audience||state.admission!==signature(emails)||state.ownerAdmission!==signature([email]))
    throw Error("Unexpected portal membership");
  save({issuer,editorAud:owner.audience,viewerAud:view.audience,viewerRoster:signature(emails),
    viewerFingerprint:signature([app.id,app.aud,app.allowed_idps,app.session_duration,state.policy,emails])});
}

async function upload(connection,receipt,source,config,ready){
  const {api,target}=connection,{state,save}=receipt;
  if(state.domain)throw Error("Cannot replace a live client portal during launch");
  const root="/workers/scripts/"+target.worker;
  const current=(await api("/workers/scripts")).find(w=>w.id===target.worker);
  if(current?.etag!==state.workerTag||!!current!==!!state.workerTag)throw Error("Worker changed during launch");
  const uploaded=await api(root,{method:"PUT",body:workerBody(config,source)});
  if(!uploaded.etag||uploaded.id!==target.worker)throw Error("Unexpected portal upload");
  save({workerTag:uploaded.etag,configured:false});
  await api(root+"/subdomain",{method:"POST",body:{enabled:false,previews_enabled:false}});
  const live=await deployedWorker(api,target);
  if(live.tag!==uploaded.etag)throw Error("Portal version changed");
  verifyBindings(live.bindings,config.bindings);
  const flags=await api(root+"/subdomain");
  if(flags.enabled!==false||flags.previews_enabled!==false)throw Error("Disable alternate portal URLs");
  if(!ready)return;
  return live;
}

export async function activatePortal(operator,request,anchor,store,probe){
  const {target,plan,members,profile,tabs,url,viewerURL}=request;
  const {slug,client}=target,{api,account,email}=operator;
  const connection={...operator,target};
  const fingerprint=signature([account,email,request]);
  const data=store.read()??{portal:{target},fingerprint,resources:{resourceStyle:"workspace"}};
  if(data.fingerprint!==fingerprint||!data.portal)throw Error("Choose an unused client or resume the original portal request.");
  if(signature(data.portal.target)!==signature(target))throw Error("Portal target differs from the launch receipt.");
  const state=data.resources;
  const save=fields=>{Object.assign(state,fields);store.write(data)};
  const receipt={state,save};
  const zone=await inspect(connection,receipt,state.editorApp);
  const source=await portalBundle();
  const issuer=anchor.access.issuer;
  const verify=()=>prepareReviewed(operator,portalSite(store,data,source),issuer,probe);
  if(state.live){
    await verify();
    return {url,viewerURL,existing:true};
  }
  save({});
  const root=await ensureStorage(connection,receipt);
  const run=(sql,params)=>query(api,state.db,sql,params);
  const viewers=members.filter(m=>m.role==="viewer");
  if(!state.schema){
    await initialize(run);
    for(const file of ["activity","manager","portal","profile"]){
      const sql=readFileSync(new URL(file+".sql",import.meta.url),"utf8");
      for(const statement of sql.trim().split(/;\n\n/))await run(statement);
    }
    save({schema:true});
  }
  await seedProject(connection,receipt,root,plan,[{email,role:"owner"}]);
  if(!state.enrolled){
    for(const viewer of viewers)await run("INSERT OR IGNORE INTO viewer_access(project,email,member,tabs) VALUES(?,?,'',?)",
      [slug,viewer.email,JSON.stringify(tabs)]);
    const rows=await run("SELECT email,tabs FROM viewer_access WHERE project=?",[slug]);
    if(rows.length!==viewers.length||rows.some(r=>r.tabs!==JSON.stringify(tabs)||!viewers.some(v=>v.email===r.email)))
      throw Error("Viewer enrollment changed");
    data.portal=await storeProfile(api,target,profile);
    save({portalContract:signature(data.portal),enrolled:true});
  }
  if(!state.domain){
    if(!state.configured){
      await upload(connection,receipt,source,{main_module:"worker.mjs",compatibility_date:"2026-08-01",bindings:[]},false);
      await previewDomain(connection,zone);
      await portalAccess(connection,receipt,viewers,issuer);
      const {digest}=data.portal;
      const config=portalMetadata(state,email,target,digest);
      const live=await upload(connection,receipt,source,config,true);
      save({configured:true,portalRelease:{deployed:live.id,workerTag:live.tag,digest,build:signature([source,digest])}});
    }
    await attach(connection,receipt,zone);
  }
  save({key:signature([account,email,state.domain,target,null]),previous:null});
  const site={...data.portal,defaults:portalTabs,receipt:state,initial:state.initial,prior:state.portalRelease,
    build:signature([source,data.portal.digest])};
  if((await prepareReviewed(operator,site,issuer,probe)).change)throw Error("Portal changed before activation");
  await run("UPDATE projects SET active=1 WHERE slug=? AND client=? AND active=0 AND revision=?",
    [slug,client,state.initial]);
  const [planState]=await run("SELECT active FROM projects WHERE slug=? AND client=?",[slug,client]);
  if(planState?.active!==1)throw Error("Portal activation failed");
  save({live:true});
  await verify();
  return {url,viewerURL,existing:false};
}
