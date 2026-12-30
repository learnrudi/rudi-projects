import {onboardingSchema} from "./relationships-inventory.mjs";
import {unpackGrant} from "./initiative-policy.mjs";
import {viewerAreas,portalTabs} from "./portal-profile.mjs";
import {verifyWebOwner} from "./web-owner-policy.mjs";
import {reviewedProfiles,createProfiles} from "./profile-schema.mjs";
import {guestAccess} from "./guest-access.mjs";
import {inviteBindings,verifySender} from "./invite-sender.mjs";
import {verifyProfile} from "./portal-store.mjs";
import {pilot} from "./account.mjs";
import {signature} from "./client-access.mjs";
import {deployedWorker,ensureStorage,inspect,query} from "./provision.mjs";
import {livePilotVersion,verifyBindings} from "./deploy.mjs";
import {checksum} from "./storage.mjs";
import {stageVersion,promote,requireVersion} from "./release-version.mjs";

export function portalMetadata(receipt,email,target,digest,registration,alternate){
  const vars={ACCESS_ISSUER:receipt.issuer,ACCESS_AUD:receipt.editorAud,VIEW_AUD:receipt.viewerAud,WORKSPACE_OWNER:email};
  if(alternate)vars.WEB_OWNER_ALTERNATE=alternate;
  if(digest)vars.PORTAL_DIGEST=digest;
  if(registration){
    const {audience}=registration;
    if(!digest||!audience||[receipt.editorAud,receipt.viewerAud].includes(audience)||target.slug==="shared")
      throw Error("Invalid portal guest audience");
    vars.PORTAL_GUEST_AUD=audience;
  }
  return {main_module:"worker.mjs",compatibility_date:"2026-08-01",bindings:[
    {type:"d1",name:"DB",id:receipt.db},{type:"r2_bucket",name:"FILES",bucket_name:target.bucket},
    ...Object.entries(vars).map(([name,text])=>({name,type:"plain_text",text})),
    ...(registration?inviteBindings():[])]};
}

async function policies({operator:{api,email},target:{host},receipt}){
  const apps=await api("/access/apps?per_page=100");
  const main=apps.find(a=>a.domain===host);
  if(!main||!receipt.editorApp||!receipt.ownerPolicy)throw Error("Missing reviewed site Access application");
  const app=await api("/access/apps/"+main.id);
  const editor=await api("/access/apps/"+receipt.editorApp);
  const rules=await api("/access/apps/"+main.id+"/policies?per_page=100");
  const owner=await api("/access/policies/"+receipt.ownerPolicy);
  const selected=await verifyWebOwner(api,editor,receipt.ownerPolicy,email,receipt.webOwner);
  const valid=(item,domain,rule,aud,policy=rule.id)=>item.type==="self_hosted"&&item.domain===domain&&item.aud===aud&&aud&&
    item.policies.length===1&&item.policies[0].id===policy&&rule.decision==="allow"&&
    !rule.require?.length&&!rule.exclude?.length&&rule.include.length&&
    rule.include.every(r=>Object.keys(r).length===1&&r.email?.email)&&
    !item.destinations?.some(d=>d.uri!==domain)&&!item.self_hosted_domains?.some(d=>d!==domain);
  if(rules.length!==1||!valid(app,host,rules[0],receipt.viewerAud)||receipt.viewerAud===receipt.editorAud||
    !valid(editor,host+"/projects",owner,receipt.editorAud,selected)||owner.include.length!==1||
    owner.include[0].email.email.toLowerCase()!==email||editor.app_launcher_visible!==false)
    throw Error("Reviewed site sign-in boundaries changed");
  const emails=rules[0].include.map(r=>r.email.email.toLowerCase()).sort();
  if(emails.includes(email)||signature(emails)!==receipt.viewerRoster||
    signature([app.id,app.aud,app.allowed_idps,app.session_duration,rules[0].id,emails])!==receipt.viewerFingerprint)
    throw Error("Reviewed audience changed");
  return app.id;
}

export async function reviewedSnapshot(run,{target,receipt,defaults,initial,config,pendingSlug},email){
  const plans=await run("SELECT slug,client,active,revision FROM projects ORDER BY slug");
  const members=await run("SELECT * FROM members ORDER BY project,email");
  const ids=await run("SELECT plan_id,project FROM plan_ids ORDER BY project");
  const links=await run("SELECT * FROM project_signin_links ORDER BY project,email");
  const expected=[target.slug,...(receipt.privateProjects??[])];
  if(new Set(expected).size!==expected.length||plans.length!==expected.length||members.length!==expected.length||
     ids.length!==expected.length||links.some(link=>link.project!==target.slug&&(!expected.includes(link.project)||link.email!==email)))throw Error("Unexpected portal inventory");
  for(const slug of expected){
    const plan=plans.find(p=>p.slug===slug),owner=members.find(m=>m.project===slug);
    const ready=plan?.active===1||slug===(pendingSlug??target.slug)&&initial&&plan?.revision===initial;
    if(!ready||plan.client!==target.client||owner?.email!==email||owner.role!=="owner"||owner.enabled!==1||
       !ids.some(id=>id.project===slug&&id.plan_id>0))throw Error("Unexpected reviewed project or owner");
  }
  const viewers=await run("SELECT * FROM viewer_access ORDER BY email");
  // An explicitly configured guest audience may add owner-approved viewers.
  // The original Access policy and its entire pinned roster still have to match.
  const guest=config?.bindings?.find(binding=>binding.name==="PORTAL_GUEST_AUD");
  let approvals=[];
  if(guest){
    if(guest.type!=="plain_text"||!guest.text||[receipt.viewerAud,receipt.editorAud].includes(guest.text))
      throw Error("Invalid portal guest audience");
    approvals=await run("SELECT * FROM portal_approvals ORDER BY viewer_id");
  }
  const approved=new Set(approvals.map(row=>row.viewer_id));
  const tables=receipt.privateProjects?.length?
    await run("SELECT name FROM sqlite_master WHERE type='table' AND name IN ('portal_initiative_access','portal_organizations')"):[];
  const enrolled=tables.some(t=>t.name==="portal_organizations")&&(await run("SELECT * FROM portal_organizations")).length;
  const accounts=enrolled?await run("SELECT * FROM portal_memberships ORDER BY id"):viewers;
  const original=enrolled?accounts.filter(a=>a.audience==="viewer"):viewers.filter(row=>!approved.has(row.id));
  if(approvals.some(row=>!row.approved_by||!row.approved_at)||
     !enrolled&&viewers.length!==original.length+approvals.length||
     viewers.some(row=>approved.has(row.id)&&(row.tabs===null||row.email===email))||
     signature(original.map(row=>row.email).sort())!==receipt.viewerRoster)throw Error("Approved sign-ins differ");
  // This also verifies older released portals. Keep their original allowlist.
  const choices=JSON.stringify(defaults)===JSON.stringify(portalTabs)?viewerAreas:defaults;
  const access=viewers.map(row=>{
    const tabs=row.tabs===null?defaults:unpackGrant(row.tabs).keys;
    if(row.project!==target.slug||!Array.isArray(tabs)||tabs.some(tab=>!choices.includes(tab))||
       new Set(tabs).size!==tabs.length||(row.member===null)!==(row.tabs===null))throw Error("Unverified viewer selection");
    return tabs;
  });
  const state=[plans,members,ids,viewers,access,links];
  if(approvals.length)state.push(approvals);
  const extra=[];
  if(tables.length){
    if(enrolled){
      const owner=accounts.find(a=>a.id===0);
      if(owner?.email!==email||owner.audience!=="owner"||owner.enabled!==1||
        accounts.some(a=>a.client!==target.client||a.audience==="guest"&&(!guest||!a.approved_by||!a.approved_at))||
        viewers.some(v=>!accounts.some(a=>a.id===v.id&&a.email===v.email&&a.audience===(approved.has(v.id)?"guest":"viewer")))||
        (await run("SELECT 1 FROM portal_initiative_access LIMIT 1")).length)
        throw Error("Unverified organization membership");
      const changes=accounts.filter(a=>!a.enabled||a.id&&!viewers.some(v=>v.id===a.id));
      if(changes.length){state.push(changes);extra.push(changes)}
    }
    const table=enrolled?"portal_member_grants":"portal_initiative_access";
    const grants=await run("SELECT * FROM "+table+" ORDER BY project,viewer_id");
    for(const grant of grants){
      if(!receipt.privateProjects.includes(grant.project)||!grant.version||!grant.approved_by||!grant.approved_at||
        !accounts.some(v=>v.id===grant.viewer_id&&v.email===grant.email)||grant.email===email||
        !JSON.parse(grant.snapshot).review.workspace.team.some(person=>person.name===grant.member))
        throw Error("Unverified initiative access");
    }
    if(grants.length){extra.push(grants);state.push(grants)}
  }
  const reviewed=signature([plans.find(p=>p.slug===target.slug),members.find(m=>m.project===target.slug),
    ids.find(i=>i.project===target.slug),viewers,access,links,approvals,...extra]);
  const {boundary,ledger}=await onboardingSchema(run,receipt,target.client);
  if(boundary)state.push(boundary);
  return {hash:signature(state),reviewed,viewers:viewers.length,...(ledger?{ledger}:{}),
    configured:viewers.filter(v=>v.tabs!==null).length};
}

async function challenges({target,receipt,pdf,request,defaults,registration}){
  const view="/"+target.slug+"/",editor="/projects/"+target.slug;
  const paths=["/","/projects/","/workspace","/workspace/","/workspace/home","/projects/workspace/profile",view,view+"index.html",view+"workspace",view.slice(0,-1),
    "/projects/workspace/home","/projects/workspace/project",editor,editor+"/permissions",editor+"/activity",
    editor+"/preview",editor+"/preview/1",editor+"/preview/1/draft/"+"0".repeat(defaults.length),
    ...(receipt.privateProjects?.length?["/projects/portfolio/gantt"]:[]),
    ...(receipt.privateProjects??[]).flatMap(slug=>["/projects/"+slug,"/projects/"+slug+"/activity",
      "/projects/workspace/access/"+slug,"/workspace/initiatives/"+slug+"/"]),"/projects/workspace/viewers/1",
    "/projects/task-manager/1",...Object.keys(pdf).flatMap(p=>[p,"/projects"+p])];
  await Promise.all(paths.map(async path=>{
    const res=await request("https://"+target.host+path,{redirect:"manual",signal:AbortSignal.timeout(15000)});
    const url=new URL(res.headers.get("location"));
    // A short home redirect may only lead to this portal's separately
    // verified email sign-in. All other protected paths keep their audience.
    if(["/","/workspace","/workspace/"].includes(path)&&registration&&res.status===302&&
       url.href==="https://"+target.host+"/shared/")return;
    if(res.status!==302||url.origin!==receipt.issuer||
       url.searchParams.get("kid")!==(path.startsWith("/projects/")?receipt.editorAud:receipt.viewerAud))
      throw Error("Incorrect sign-in challenge on reviewed route");
  }));
}

async function verify(entry,workerTag,active=false){
  const {operator,target,receipt,root,config,pdf}=entry;
  const {api,account,email}=operator;
  const hosts=(await api("/workers/domains")).filter(d=>d.service===target.worker);
  if(hosts.length!==1||hosts[0].hostname!==target.host||
     signature([account,email,hosts[0].id,target,receipt.previous])!==receipt.key)
    throw Error("Reviewed deployment identity changed");
  const app=await policies(entry);
  const state={...receipt,app,domain:hosts[0].id,workerTag};
  const connection={...operator,target:{...target,zone:pilot.zone},api(path,opts){
    if(opts?.method)throw Error("Unexpected reviewed resource write");
    return api(path,opts);
  }};
  if(entry.registration)await guestAccess(connection.api,entry.registration,receipt.issuer,entry.request,entry);
  const zone=await inspect(connection,{state},receipt.editorApp,entry.registration?.app);
  if(entry.registration)await verifySender(connection.api,zone.id);
  await ensureStorage(connection,{state});
  const deployed=await deployedWorker(api,target);
  if(deployed.tag!==workerTag||!active&&deployed.id!==entry.previous)throw Error("Unexpected active portal Worker");
  verifyBindings(deployed.bindings,active?config.bindings:entry.previousConfig.bindings);
  if(entry.digest)await verifyProfile(api,entry);
  const flags=await api(root+"/subdomain");
  if(flags.enabled!==false||flags.previews_enabled!==false||(await api(root+"/schedules")).schedules.length)
    throw Error("Reviewed site routes or schedules changed");
  await challenges(entry);
  await Promise.all(Object.values(pdf).map(async digest=>{
    if(!/^[a-f0-9]{64}$/.test(digest))throw Error("Invalid document reference");
    const path="/r2/buckets/"+target.bucket+"/objects/projects/"+target.slug+"/files/"+digest;
    if(await checksum(await api(path,{binary:true}))!==digest)throw Error("Reviewed file changed");
  }));
  const snapshot=await reviewedSnapshot((sql,params)=>query(api,state.db,sql,params),entry,email);
  if(entry.before&&snapshot.hash!==entry.before.hash)throw Error("Reviewed access or project changed");
  return snapshot;
}

export async function prepareReviewed(operator,site,issuer,request){
  const {target,receipt,prior,build}=site;
  if(!target.host.endsWith("."+pilot.zone)||receipt.issuer!==issuer||!receipt.db||!receipt.bucketCreated)
    throw Error("Check reviewed site ownership");
  const root="/workers/scripts/"+target.worker;
  const {id:previous,tag:workerTag,bindings}=await deployedWorker(operator.api,target);
  if(previous!==prior.deployed||!workerTag||prior.workerTag&&prior.workerTag!==workerTag)
    throw Error("Unexpected reviewed site revision");
  const previousConfig=portalMetadata(receipt,operator.email,target,prior.digest,prior.guests?site.registration:undefined,prior.alternate);
  const config=portalMetadata(receipt,operator.email,target,site.digest,site.registration,receipt.webOwner?.alternate);
  const entry={...site,operator,request,root,previous,state:{workerTag},previousConfig,config};
  verifyBindings(bindings,previousConfig.bindings);
  entry.before=await verify(entry,workerTag);
  console.log(target.worker,"reviewed viewer checks passed",entry.before.viewers,"approved",entry.before.configured,
    "customized",Object.keys(entry.pdf).length,"documents",entry.before.hash.slice(0,16));
  console.log(target.worker,build===prior.build?"current":"update");
  const profiles=await reviewedProfiles(entry);
  console.log(target.worker,"workspace_profiles",profiles);
  const ledger=entry.before.ledger;
  const save=(changes,previous)=>site.save(ledger?{...changes,releaseD1:ledger}:changes,previous);
  return {...entry,save,profiles,change:build!==prior.build||profiles==="missing",reviewed:true};
}

export async function applyReviewed(entry){
  const {previous,state,source}=entry;
  await requireVersion(entry,previous);
  if(entry.change){
    const version=await stageVersion(entry,source);
    await verify(entry,state.workerTag);
    if(await reviewedProfiles(entry)!==entry.profiles)throw Error("Recheck workspace profile schema");
    if(entry.profiles==="missing")await createProfiles(entry);
    await verify(entry,state.workerTag);
    await promote(entry,source,version,tag=>verify(entry,tag,true));
  }else await verify(entry,state.workerTag);
  console.log(entry.target.worker,"verified version",await livePilotVersion(entry.operator.api,entry.target),
    "preserved",entry.before.hash.slice(0,16));
}
