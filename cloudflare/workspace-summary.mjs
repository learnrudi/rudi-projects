import {canCreate,denied,result} from "./invitations.mjs";

// Select only dashboard fields in the same snapshot as membership and tab grants.
// Never serialize notes, comments, evidence, permissions or another person's sign-in.
export const dashboardColumns=`
    p.revision AS planRevision,s.member AS linkedMember,s.link_id AS linkVersion,
    (SELECT json_group_array(json_object('id',t.value->>'$.id','name',t.value->>'$.name',
       'end',t.value->>'$.end','kind',t.value->>'$.kind','status',t.value->>'$.status',
       'assignee',t.value->>'$.assignee')) FROM json_each(p.document,'$.tasks') t) AS scheduled,`;

export function overviewFields(row,team,tabs,scheduled){
  const visibleTeam=tabs.includes("team");
  const tasks=scheduled?JSON.parse(row.scheduled):[];
  const linked=visibleTeam&&team.some(m=>m.type==="human"&&m.name===row.linkedMember);
  const supervised=new Set(linked?team.filter(m=>m.type==="agent"&&m.supervisor===row.linkedMember).map(m=>m.name):[]);
  for(const t of tasks){
    if(!visibleTeam){delete t.assignee;continue}
    if(!linked)continue;
    const names=(t.assignee||"").split(",").map(n=>n.trim());
    // One row per source task, including work shared by multiple supervised agents.
    if(names.includes(row.linkedMember))t.mine="direct";
    else if(names.some(n=>supervised.has(n)))t.mine="supervised";
  }
  const fields={scheduleVisible:scheduled,teamVisible:visibleTeam,tasks};
  if(scheduled)fields.scheduleTab=tabs.includes("gantt")?"gantt":"tasks";
  if(visibleTeam){
    fields.planRevision=row.planRevision;
    if(linked){
      fields.me=row.linkedMember;
      if(row.role==="owner")fields.linkVersion=row.linkVersion;
    }
  }
  return fields;
}

// An owner can attach only their own existing sign-in. Never take an email, role or grant from the form.
export async function linkOwner(env,actor,input){
  if(!canCreate(env,actor))return denied();
  const {action,slug,planRevision,member,linkVersion}=input;
  const create=action==="linkSelf";
  if(typeof slug!=="string"||typeof planRevision!=="string"||typeof member!=="string"||!member||
    (!create&&typeof linkVersion!=="string")||Object.keys(input).some(k=>
      !["action","slug","planRevision","member","linkVersion"].includes(k)))return result(400);
  const scope=`FROM projects p JOIN members m ON m.project=p.slug
    WHERE p.slug=? AND p.revision=? AND p.active=1 AND m.email=? AND m.enabled=1 AND m.role='owner'
    AND (p.client='rudi-online' OR (p.client='rudi' AND ?='rudi'))
    AND EXISTS (SELECT 1 FROM json_each(p.document,'$.team') t
      WHERE t.value->>'$.type'='human' AND t.value->>'$.name'=?)`;
  const args=[slug,planRevision,actor.email,env.CLIENT,member];
  const write=create?
    env.DB.prepare("INSERT INTO project_signin_links(project,email,member,link_id) SELECT p.slug,m.email,?,? "+scope+" ON CONFLICT DO NOTHING")
      .bind(member,crypto.randomUUID(),...args):
    env.DB.prepare("DELETE FROM project_signin_links WHERE project=? AND email=? AND member=? AND link_id=? AND EXISTS (SELECT 1 "+scope+")")
      .bind(slug,actor.email,member,linkVersion,...args);
  return (await write.run()).meta.changes===1?result(200):result(409,{reason:"profileChanged"});
}
