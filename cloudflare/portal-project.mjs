import {isDeepStrictEqual as same} from "node:util";
import {decodePlan} from "../src/plan.mjs";
import {appendEvents} from "./activity.mjs";
import {signature} from "./client-access.mjs";
import {portalBundle} from "./portal-bundle.mjs";
import {portalSite,verifyProfile} from "./portal-store.mjs";
import {query,seedProject} from "./provision.mjs";
import {applyReviewed,prepareReviewed,reviewedSnapshot} from "./reviewed-release.mjs";
import {requireVersion} from "./release-version.mjs";
import {decompose} from "./storage.mjs";

export function privateInput(input,portal){
  const {client,host,slug,reviewed,snapshot}=input;
  if(typeof slug!=="string"||!portal||portal.target.client!==client||portal.target.host!==host||portal.target.slug!==reviewed||
     !/^[a-z0-9][a-z0-9-]{0,62}[a-z0-9]$/.test(slug)||[reviewed,"projects","task-manager","cdn-cgi"].includes(slug))
    throw Error("Verify the existing portal, host and a distinct project slug");
  const {plan}=decodePlan(snapshot,slug);
  if(plan.type!=="project"||plan.library?.items?.length||plan.team.some(person=>person.access))
    throw Error("Import a project without files or account settings");
  return plan;
}

async function inventory(run,slug){
  const [row]=await run(`SELECT p.active,p.revision,p.document,i.plan_id AS id,
    (SELECT count(*) FROM plan_activity WHERE project=p.slug AND event_key='create:'||p.revision) AS creation
    FROM projects p JOIN plan_ids i ON p.slug=i.project WHERE p.slug=?`,[slug]);
  return row;
}

// The existing project and viewer rows remain untouched. The journal records
// the initial revision before insertion. Never re-seed an existing slug.
export async function insertPrivateProject({operator,store,entry,plan,slug,document,run}){
  const {api,email}=operator,{target,receipt}=entry;
  const original=store.read();
  if(!same(original.resources,receipt)||original.resources.pendingProject||await inventory(run,slug))
    throw Error("Check the current portal and unfinished launches");
  const state={db:receipt.db,initial:crypto.randomUUID()};
  let previous=original;
  function write(resources){
    if(!same(store.read(),previous))throw Error("Portal journal changed");
    previous={...original,resources};
    store.write(previous);
  }
  const save=change=>{
    Object.assign(state,change);
    write({...receipt,pendingProject:{slug,initial:state.initial,seeded:!!state.seeded}});
  };
  await requireVersion(entry,entry.previous);
  save({});
  await seedProject({api,target:{...target,slug}},{state,save},"/r2/buckets/"+target.bucket,
    plan,[{email,role:"owner"}]);
  const initial=state.initial,stamp=new Date().toISOString();
  const [existing]=await run("SELECT revision FROM projects WHERE slug=? AND client=? AND active=1",
    [target.slug,target.client]);
  if(!existing)throw Error("Existing plan unavailable");
  const next={...receipt,privateProjects:[...(receipt.privateProjects??[]),slug]};
  const draft=await reviewedSnapshot(run,{...entry,initial,receipt:next,pendingSlug:slug},email);
  if(draft.reviewed!==entry.before.reviewed)throw Error("Reviewed portal changed during import");
  await requireVersion(entry,entry.previous);
  await run(`UPDATE projects SET active=1,edited_at=? WHERE slug=? AND client=? AND active=0 AND revision=?
    AND EXISTS(SELECT 1 FROM projects WHERE slug=? AND revision=? AND active=1)
    AND EXISTS(SELECT 1 FROM members WHERE project=? AND email=? AND enabled=1 AND role='owner')
    AND (SELECT count(*) FROM members WHERE project=?)=1`,
    [stamp,slug,target.client,initial,target.slug,existing.revision,slug,email,slug]);
  const created=appendEvents(slug,initial,[{key:"create:"+initial,details:{kind:"create"}}]);
  await run(created.sql,created.params);
  const row=await inventory(run,slug);
  if(row?.active!==1||row.document!==document||row.revision!==initial||row.creation!==1)
    throw Error("Initial project verification failed. Retain journal for reconciliation.");
  const after=await reviewedSnapshot(run,{...entry,receipt:next},email);
  if(after.reviewed!==entry.before.reviewed)throw Error("Reviewed project changed before receipt");
  write(next);
  return row;
}

export async function portalProject({operator,store,issuer,input,apply=false,request=fetch}){
  const data=store.read(),{slug}=input;
  const plan=privateInput(input,data?.portal);
  if(data.resources.pendingProject)throw Error("Reconcile pending project with the original receipt");
  if(!!data.sharedAccess!==!!data.resources.portalRelease.guests)
    throw Error("Complete the separate guest release before adding a project");
  const source=await portalBundle();
  const verify=()=>prepareReviewed(operator,portalSite(store,store.read(),source),issuer,request);
  let entry=await verify();
  const profile=await verifyProfile(operator.api,entry);
  plan.branding=profile.review.workspace.branding;
  const {document}=await decompose(plan,slug);
  const run=(sql,params)=>query(operator.api,entry.receipt.db,sql,params);
  const row=await inventory(run,slug);
  const proof=signature([entry.previous,entry.before.hash,entry.build,document,slug]);
  const summary={host:entry.target.host,slug,tasks:plan.tasks.length,deliverables:plan.deliverables.length,
    reviewed:entry.before.reviewed,version:entry.previous,proof};
  if(row){
    if(apply||!entry.receipt.privateProjects?.includes(slug))throw Error("Existing project. No changes made.");
    return {...summary,status:"present",matches:row.document===document,id:row.id,revision:row.revision,creation:row.creation};
  }
  if(!apply)return {...summary,status:"new",updateWorker:entry.change};
  if(input.proof!==proof)throw Error("Run a fresh review for this exact deployment and project");
  if(entry.change){
    await applyReviewed(entry);
    entry=await verify();
    if(entry.change||entry.before.reviewed!==summary.reviewed)throw Error("Portal changed before import");
  }
  const added=await insertPrivateProject({operator,store,entry,plan,slug,document,run});
  const final=await verify();
  if(final.change||final.before.reviewed!==summary.reviewed)throw Error("Verify portal and viewer records");
  return {...summary,status:"added",version:final.previous,id:added.id,revision:added.revision};
}
