import {signature} from "./client-access.mjs";
import {workspaceSchemaEvidence} from "./relationships-inventory.mjs";
import {webTabs,effectiveTabs,originalTabs} from "./permissions.mjs";
import {pilot} from "./account.mjs";
import {verifyActivitySchema} from "./d1-baseline.mjs";

// Compare what members and pending invitations can actually open, including
// people without an explicit selection. Never fetch files, invite codes or plan text.
export async function accessSnapshot(run,target,owner,{requireSchema=false,reference=false,requireActivity=false}={}){
  const tables=await run("SELECT name FROM sqlite_master WHERE type='table'");
  const has=name=>tables.some(row=>row.name===name);
  const rudi=target.client===pilot.client;
  if(rudi&&!has("workspace_invites"))throw Error("Expected an initialized workspace");
  const migrated=has("original_tab_layouts");
  if((requireSchema&&!migrated)||((migrated||requireSchema)&&!has("project_tab_access")))
    throw Error("Expected permission tables are missing. Review the database before releasing.");
  const plans=await run(`SELECT p.slug,p.client,p.revision,p.active,coalesce(p.document->>'$.type','project') AS type,
    CASE WHEN json_type(p.document,'$.tabs')='array' THEN
      (SELECT json_group_array(json_object('id',value->>'$.id','visible',value->>'$.visible',
       'name',CASE WHEN lower(value->>'$.name')='library' THEN 'library' END))
       FROM json_each(p.document,'$.tabs')) END AS layout,p.document->'$.capabilities' AS capabilities,
    ${migrated?"l.layout":"NULL"} AS originalLayout
    FROM projects p ${migrated?"LEFT JOIN original_tab_layouts l ON l.project=p.slug":""}
    ORDER BY p.slug`);
  const bySlug=new Map(plans.map(p=>[p.slug,p]));
  if(!bySlug.has(target.slug)||plans.some(p=>p.client!==target.client&&!(rudi&&p.client==="rudi-online")))
    throw Error("Unexpected project partition");
  const members=await run("SELECT project,email,role,enabled FROM members ORDER BY project,email");
  if(rudi&&(!bySlug.get(target.slug).active||!members.some(m=>m.project===target.slug&&m.role==="owner"&&m.enabled&&m.email===owner)))
    throw Error("Original RUDI owner not verified");
  const invites=rudi?await run("SELECT project,email,role,state,expires FROM workspace_invites ORDER BY project,email"):[];
  const workspaces=rudi&&has("workspace_memberships")?await run("SELECT * FROM workspace_memberships ORDER BY id"):[];
  const accounts=rudi&&has("organization_accounts")?
    await run("SELECT organization,email,enabled FROM organization_accounts ORDER BY organization,email"):[];
  if(rudi&&has("organization_accounts")&&members.some(m=>m.enabled&&!accounts.some(a=>a.organization==="rudi"&&a.email===m.email)))
    throw Error("Incomplete organization membership");
  // Newly enrolled identities carry exactly their existing project access.
  // Protect independent and suspended accounts across every subsequent release.
  const independent=accounts.filter(a=>!a.enabled||a.organization!=="rudi"||!members.some(m=>m.email===a.email&&m.enabled));
  const grants=has("project_tab_access")?await run("SELECT * FROM project_tab_access ORDER BY project,email"):[];
  const links=has("project_signin_links")?await run("SELECT * FROM project_signin_links ORDER BY project,email"):[];
  const choices=new Map(grants.map(row=>[JSON.stringify([row.project,row.email]),row.tabs]));
  const people=[...members,...invites.filter(i=>i.state==="pending")];
  const views=people.map(({project,email,role})=>{
    const plan=bySlug.get(project);
    if(!plan)throw Error("Orphan project membership");
    if(role==="owner")return "owner";
    const stored=choices.get(JSON.stringify([project,email]))??null;
    const allowed=webTabs({type:plan.type,tabs:JSON.parse(plan.layout),capabilities:JSON.parse(plan.capabilities)});
    if(reference||!migrated){
      // The preflight contract is independent of the candidate's grant filtering.
      const original=stored===null?originalTabs(migrated?plan.originalLayout:plan.layout,plan.type):JSON.parse(stored);
      return allowed.filter(id=>original.includes(id));
    }
    return effectiveTabs(allowed,stored,plan.originalLayout,plan.type);
  });
  // Existing revisions cover organization branding and document references.
  // The plan's tools count through the views they open.
  const revisions=plans.map(({originalLayout,capabilities,...plan})=>plan);
  const slugs=plans.filter(p=>p.client===target.client).map(p=>p.slug).sort();
  const {boundary,ledger}=await workspaceSchemaEvidence(run,tables,target.client);
  const evidence=[revisions,members,invites,grants,links,views,workspaces,independent];
  if(boundary)evidence.push(boundary);
  // A base upgrade can add empty tables. Existing enrollments and device
  // revocations must remain identical throughout the release.
  if(await verifyActivitySchema(run,{base:rudi,required:rudi&&requireActivity})){
    const pilots=await run("SELECT owner,project,enabled FROM agent_pilots ORDER BY project");
    const devices=await run("SELECT id,owner,project,digest,role,enabled FROM agent_devices ORDER BY id");
    if(pilots.length||devices.length)evidence.push(signature([pilots,devices]));
  }
  return {projects:plans.length,slugs,access:signature(evidence),...(ledger?{ledger}:{})};
}

export async function checkSnapshot(entry,requireSchema,requireActivity){
  const {run,target,operator,before}=entry;
  const current=await accessSnapshot(run,target,operator.email,{requireSchema,requireActivity});
  if(current.access!==before.access)throw Error("Project revisions, invitations, memberships, profile links or tab access changed");
}
