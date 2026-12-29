import {validatePlan} from "../../src/plan.mjs";
import {normalized} from "./workforce-review.mjs";

// The directory trigger would otherwise remove the old membership, withdraw
// policies and allocate a fresh identity. Rename the single membership first.
// The final revision guard rolls back the entire batch on a lost plan write.
const eligible=`SELECT EXISTS (
  SELECT 1 FROM workforce_members w JOIN workforce_profiles d
    ON d.id=w.profile_id AND d.owner=w.owner AND d.kind=w.kind
  WHERE w.project=?1 AND w.owner=?2 AND w.profile_id=?3 AND w.member=?4
    AND d.name=?4 AND d.kind='agent' AND d.personal=0
    AND (SELECT count(*) FROM workforce_members WHERE profile_id=d.id)=1
    AND NOT EXISTS (SELECT 1 FROM workforce_profiles WHERE owner=w.owner AND lower(trim(name))=lower(?5))
    AND NOT EXISTS (SELECT 1 FROM project_signin_links WHERE project=w.project AND member IN (?4,?5))
    AND NOT EXISTS (SELECT 1 FROM workforce_policies a WHERE a.project=w.project AND
      (a.member IN (?4,?5) OR a.task_id IN (SELECT value FROM json_each(?6))))
) AS ok`;
const denied={error:"Use one supervised, single-project agent, an unused name and the exact profile ID. Resolve conflicting links or policies first."};

function renameReferences(plan,previous,name){
  const tasks=[];
  for(const t of plan.tasks){
    const people=(t.assignee??"").split(",").map(value=>value.trim());
    if(people.includes(name))throw Error("Existing assignment.");
    if(!people.includes(previous))continue;
    t.assignee=people.map(person=>person===previous?name:person).join(", ");
    if(t.assignee.length>120)throw Error("Assignment too long.");
    tasks.push(t.id);
  }
  let owned=0;
  for(const key of ["prospects","deliverables"]){
    for(const record of plan[key]??[]){
      if(record.owner===name)throw Error("Existing owner.");
      if(record.owner===previous){record.owner=name;owned++}
    }
  }
  return {tasks,owned};
}

export async function prepareRename(db,email,row,{profileId,previous,member}){
  const plan=JSON.parse(row.document),name=member.name;
  const old=plan.team.find(m=>m.name===previous&&m.type==="agent");
  if(!old||member.type!=="agent"||Object.keys(member).length!==2||(plan.type??"project")!=="project"||
    !plan.team.some(m=>m.type==="human"&&m.name===old.supervisor)||
    old.skills?.split(/[·,;\n]/).some(s=>s.trim()==="rudi-initiative-manager")||
    !/^[A-Za-z][A-Za-z0-9 .()&+_-]{0,99}$/.test(name)||name!==name.trim().replace(/ +/g," ")||
    plan.team.some(m=>normalized(m.name)===normalized(name)||m.supervisor===previous||m.supervisor===name))return denied;
  let affected;
  try{
    old.name=name;
    affected=renameReferences(plan,previous,name);
    validatePlan({...plan,library:undefined});
  }catch{return denied}
  const values=[row.slug,email,profileId,previous,name,JSON.stringify(affected.tasks)];
  if(!await db.prepare(eligible).bind(...values).first("ok"))return denied;
  const before=[
    db.prepare("INSERT INTO workspace_preconditions(valid) "+eligible).bind(...values),
    db.prepare("UPDATE workforce_members SET member=? WHERE project=? AND owner=? AND profile_id=? AND member=?")
      .bind(name,row.slug,email,profileId,previous),
    db.prepare("UPDATE workforce_profiles SET name=? WHERE owner=? AND id=? AND name=?").bind(name,email,profileId,previous)
  ];
  const after=revision=>db.prepare(`INSERT INTO workspace_preconditions(valid)
    SELECT EXISTS (SELECT 1 FROM projects p JOIN workforce_members w ON w.project=p.slug
      JOIN workforce_profiles d ON d.id=w.profile_id AND d.name=w.member AND d.owner=w.owner
      WHERE p.slug=? AND p.revision=? AND w.profile_id=? AND w.member=? AND w.owner=?)`)
    .bind(row.slug,revision,profileId,name,email);
  return {memberName:name,document:JSON.stringify(plan),before,after,
    rename:{profileId,previous,name,tasks:affected.tasks.length,owned:affected.owned}};
}
