// Only the RUDI workspace has the schema and the scheduled reader.
// Plan content, team profiles and links never grant access.
export function hosted(env){
  return env.HOST==="rudi-projects.learnrudi.com"&&!!env.WORKSPACE_OWNER&&
    (env.CLIENT==="rudi"||env.CLIENT==="rudi-online");
}

// A failed or competing save cannot write an orphan entry. The existing edits
// table records the authenticated subject. Never copy notes, files or emails.
export function appendEvents(slug,revision,entries){
  return {
    sql:`INSERT INTO plan_activity(project,event_key,revision,saved_at,details)
      SELECT p.slug,json_extract(e.value,'$.key'),p.revision,p.edited_at,json_extract(e.value,'$.details')
      FROM projects p,json_each(?) e WHERE p.slug=? AND p.revision=? AND p.active=1`,
    params:[JSON.stringify(entries),slug,revision]
  };
}

function changedFields(before,after){
  const keys=new Set([...Object.keys(before),...Object.keys(after)]);
  return [...keys].filter(k=>JSON.stringify(before[k])!==JSON.stringify(after[k]));
}

export function editSummary(previous,next,role){
  const before=JSON.parse(previous),after=JSON.parse(next);
  const tasks=new Map(before.tasks.map(t=>[t.id,t]));
  const changes=[];
  for(const task of after.tasks){
    const prior=tasks.get(task.id);
    tasks.delete(task.id);
    if(!prior)changes.push(task.name+" · added");
    else{
      const fields=changedFields(prior,task);
      if(!fields.length)continue;
      const labels=fields.map(k=>k==="status"?prior.status+" → "+task.status:k);
      changes.push(task.name+" · "+labels.join(", "));
    }
  }
  for(const task of tasks.values())changes.push(task.name+" · removed");
  const fields=changedFields(before,after);
  return {kind:"edit",role,fields,changes};
}

export async function recordSave(db,update,project,next,revision,guards=[],bindings=[]){
  const details=editSummary(project.document,next,project.role);
  const event=appendEvents(project.slug,revision,[{key:"edit:"+revision,details}]);
  const saved=(await db.batch([...guards,update,...bindings,db.prepare(event.sql).bind(...event.params)]))[guards.length];
  return saved.results[0];
}

export async function history(env,target,actor,before){
  const db=env.DB;
  const scope=`FROM projects p JOIN members m ON m.project=p.slug
    WHERE p.slug=? AND p.client=? AND p.active=1 AND m.email=? AND m.role='owner' AND m.enabled=1`;
  const keys=[target.slug,target.client,actor.email];
  const [access,events]=await db.batch([
    db.prepare(`SELECT (SELECT checked_at FROM plan_sync WHERE project=p.slug) AS checked,
      (SELECT repo FROM plan_github WHERE project=p.slug AND enabled=1) AS repo,
      (SELECT failed_at FROM plan_github WHERE project=p.slug AND enabled=1) AS failed ${scope}`).bind(...keys),
    db.prepare(`SELECT id,revision,saved_at,details FROM plan_activity
      WHERE project IN (SELECT p.slug ${scope}) AND id<? ORDER BY id DESC LIMIT 26`)
      .bind(...keys,before)
  ]);
  if(!access.results.length)return null;
  const rows=events.results.slice(0,25).map(row=>({...row,details:JSON.parse(row.details)}));
  const {repo,checked,failed}=access.results[0];
  return {rows,github:!!repo,checked:repo?checked:null,failed,more:events.results.length>25};
}
