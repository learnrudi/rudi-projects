import {recordSave} from "./activity.mjs";
import {maxRow} from "./storage.mjs";

async function installed(db,client){
  if(!await db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='portal_directory'").first())return false;
  return !!await db.prepare("SELECT 1 FROM portal_directory WHERE client=? AND seed IS NULL").bind(client).first();
}

// Resolve only placements in the already-authorized Team projection. A viewer
// receives a local grouping number and the original approved labels, never
// the person's ID, directory name, private assignments or sign-in details.
export async function directoryProfiles(db,client,plans,owner=false){
  if(!await installed(db,client))return false;
  const visible=new Map();
  for(const plan of plans)if(plan.teamVisible)for(const member of plan.team){
    if(member.type==="human")visible.set(JSON.stringify([plan.slug,member.name]),member);
  }
  if(!visible.size)return true;
  const columns=owner?",d.name,d.version,a.role,a.team_group":"";
  const {results}=await db.prepare(`SELECT a.project,a.member,a.person_id${columns} FROM json_each(?) k
    JOIN portal_assignments a ON a.project=k.value->>0 AND a.member=k.value->>1
    JOIN portal_people d ON d.id=a.person_id AND d.client=a.client
    JOIN projects p ON p.slug=a.project AND p.client=d.client AND p.active=1
    WHERE d.client=?`).bind(JSON.stringify([...visible.keys()].map(key=>JSON.parse(key))),client).all();
  const groups=new Map();
  for(const row of results){
    const member=visible.get(JSON.stringify([row.project,row.member]));
    if(owner){
      delete member.identity;
      Object.assign(member,{personId:row.person_id,directoryName:row.name,personVersion:row.version,
        role:row.role,teamGroup:row.team_group});
    }
    if(!groups.has(row.person_id))groups.set(row.person_id,[]);
    groups.get(row.person_id).push(member);
  }
  if(owner&&results.length!==visible.size)throw Error("Refresh the portal roster");
  let number=0;
  for(const members of groups.values()){
    if(!owner&&members.length===1)continue;
    number++;
    for(const member of members)member.teamProfile=number;
  }
  return true;
}

const owned=`SELECT 1 FROM portal_assignments a JOIN projects p ON p.slug=a.project AND p.client=a.client
  JOIN members m ON m.project=p.slug AND m.enabled=1 AND m.role='owner'
  WHERE p.active=1 AND m.email=? AND a.client=d.client AND a.person_id=d.id`;
const conflict={status:409},bad={status:400};
const label=(s,max)=>typeof s==="string"&&s.length<=max&&s===s.trim()&&!/[\x00-\x1f]/.test(s);
const only=(fields,input)=>Object.keys(input).every(k=>["action","id","version",...fields].includes(k));

export async function editPerson(env,actor,{client,organization},input){
  const {DB:db}=env;
  if(actor.email!==env.WORKSPACE_OWNER||!await installed(db,client))return {status:403};
  const {id,version,name,action}=input;
  if(typeof id!=="string"||!Number.isSafeInteger(version))return bad;
  const keys=[client,id,version,actor.email];
  if(action==="renamePerson"){
    if(!only(["name"],input)||!name||!label(name,100)||name.includes(","))return bad;
    const updated=await db.prepare(`UPDATE portal_people AS d SET name=?,version=version+1
      WHERE client=? AND id=? AND version=? AND EXISTS(${owned}) RETURNING version`)
      .bind(name,...keys).first();
    return updated?{status:200,data:updated}:conflict;
  }
  const {slug,planRevision,role,group}=input;
  if(action!=="placePerson"||!only(["slug","planRevision","role","group"],input)||
    !label(slug,80)||typeof planRevision!=="string"||!label(role,120)||!label(group,80))return bad;
  const eligible=`SELECT d.name FROM portal_people d WHERE d.client=? AND d.id=? AND d.version=?
    AND EXISTS(${owned}) AND NOT EXISTS(SELECT 1 FROM portal_assignments WHERE project=? AND person_id=d.id)`;
  const scope=`slug=? AND client=? AND active=1 AND revision=? AND EXISTS
    (SELECT 1 FROM members WHERE project=projects.slug AND email=? AND role='owner' AND enabled=1)`;
  const target=[slug,client,planRevision,actor.email];
  const source=[...keys,slug];
  const project=await db.prepare(`SELECT slug,document,'owner' AS role,(${eligible}) AS person FROM projects WHERE ${scope}`)
    .bind(...source,...target).first();
  if(!project?.person)return conflict;
  const plan=JSON.parse(project.document);
  const member={name:project.person,type:"human",role,...(group?{teamGroup:group}:{})};
  if(plan.team.some(m=>m.name.toLowerCase()===member.name.toLowerCase()))return conflict;
  plan.team.push(member);
  const next=JSON.stringify(plan),revision=crypto.randomUUID();
  if(new TextEncoder().encode(next).length>maxRow)return {status:413};
  // Attach the selected profile before the editor sync runs. Both checks and
  // the edit receipt share the transaction. Never revive a dormant grant.
  const attach=db.prepare(`INSERT INTO portal_assignments(client,project,member,person_id,role,team_group)
    SELECT client,slug,?,?,?,? FROM projects WHERE ${scope} AND (${eligible})=?
      AND NOT EXISTS(SELECT 1 FROM ${organization?"portal_member_grants":"portal_initiative_access"} WHERE project=projects.slug AND member=?)
      AND NOT EXISTS(SELECT 1 FROM project_signin_links WHERE project=projects.slug AND member=?)`)
    .bind(member.name,id,role,group,...target,...source,member.name,member.name,member.name);
  const update=db.prepare(`UPDATE projects SET document=?,revision=?,edited_by=?,edited_at=?
    WHERE ${scope} AND EXISTS(SELECT 1 FROM portal_assignments
      WHERE project=projects.slug AND member=? AND person_id=?) RETURNING revision`)
    .bind(next,revision,actor.sub,new Date().toISOString(),...target,member.name,id);
  const saved=await recordSave(db,update,project,next,revision,[attach]);
  return saved?.revision===revision?{status:200,data:{revision}}:conflict;
}
