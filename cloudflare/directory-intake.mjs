// Directory identity is separate from a placement. Only use current owner
// assignments. Never copy a sign-in, context, credentials or a local role.
import {normalized} from "./remote-mcp/workforce-review.mjs";

const roster=`SELECT json_group_array(json_array(id,kind,name,initiative,member,manager)) AS value FROM (
  SELECT d.id,d.kind,d.name,p.document->>'$.name' AS initiative,w.member,
    coalesce(t.value->>'$.skills'='rudi-initiative-manager' AND
      t.value->>'$.role' IN (d.name||' · Setup required',d.name||' · Adaptive team review') AND
      t.value->>'$.name'=d.name,0) AS manager
  FROM workforce_profiles d JOIN workforce_members w ON w.owner=d.owner AND w.profile_id=d.id AND w.kind=d.kind
  JOIN workforce_roster r ON r.owner=w.owner AND r.project=w.project AND r.kind=w.kind AND r.member=w.member
  JOIN projects p ON p.slug=w.project JOIN json_each(p.document,'$.team') t ON t.value->>'$.name'=w.member AND t.value->>'$.type'=w.kind
  WHERE d.owner=? ORDER BY d.id,p.slug)`;

function candidates(rows,member){
  const matches=new Map();
  for(const [id,kind,name,initiative,local,manager] of rows){
    if(kind!==member.type||![name,local].some(n=>normalized(n)===normalized(member.name)))continue;
    if(!matches.has(id))matches.set(id,{id,name,initiative,manager:!!manager});
    if(!manager)matches.get(id).manager=false;
  }
  return [...matches.values()];
}

// The product's built-in manager has a fixed skill and role. A custom agent
// or a human sharing a name is never linked by this rule.
function standard(member){
  return member.type==="agent"&&["Project Manager","Campaign Manager","Operations Manager"].includes(member.name)&&
    member.skills==="rudi-initiative-manager"&&["Setup required","Adaptive team review"].some(s=>member.role===member.name+" · "+s);
}

export async function reviewIntake(db,email,team,choices=[]){
  const empty={bindings:[],pending:[],guards:[]};
  if(!team.length)return empty;
  const enabled=await db.prepare("SELECT 1 FROM sqlite_schema WHERE type='view' AND name='workforce_import'").first();
  if(!enabled)return choices.length?{error:"Profile directory unavailable."}:empty;
  const data=await db.prepare(roster).bind(email).first("value");
  const rows=JSON.parse(data),bindings=[],pending=[];
  const selected=new Map(choices.map(c=>[c?.name,c?.profileId]));
  if(selected.size!==choices.length||choices.some(c=>!c||!team.some(m=>m.name===c.name)))return {error:"Check the selected Team."};
  for(const member of team){
    const matches=candidates(rows,member),chosen=selected.get(member.name);
    if(selected.has(member.name)){
      if(chosen===null)continue; // explicit distinct identity
      if(!matches.some(x=>x.id===chosen&&x.name===member.name))return {error:"Confirm the exact existing name and profile ID."};
      bindings.push({name:member.name,id:chosen});
    }else if(matches.length===1&&matches[0].name===member.name&&matches[0].manager&&standard(member)){
      bindings.push({name:member.name,id:matches[0].id});
    }else if(matches.length)pending.push({name:member.name,type:member.type,matches});
  }
  const guards=[db.prepare("INSERT INTO workspace_preconditions(valid) SELECT ("+roster+") IS ?").bind(email,data)];
  return {bindings,pending,guards};
}

export function intakeBindings(db,email,slug,revision,bindings){
  if(!bindings.length)return [];
  return [db.prepare(`UPDATE workforce_members AS w SET profile_id=(
      SELECT j.value->>'$.id' FROM json_each(?1) j WHERE j.value->>'$.name'=w.member)
    WHERE w.owner=?2 AND w.project=?3 AND w.member IN (SELECT value->>'$.name' FROM json_each(?1))
    AND EXISTS(SELECT 1 FROM projects WHERE slug=?3 AND revision=?4)`)
    .bind(JSON.stringify(bindings),email,slug,revision)];
}

export async function setupDirectory(ctx){
  const rows=await ctx.observe(roster,ctx.email);
  const managers=new Map();
  return {
    matches:member=>candidates(rows,member),
    manager(member){
      if(!standard(member))return;
      if(managers.has(member.name))return managers.get(member.name);
      const matches=candidates(rows,member);
      if(matches.length&&!(matches.length===1&&matches[0].manager&&matches[0].name===member.name))
        return {error:"Resolve the manager identity in directory_list or include the exact manager profile in members."};
      const id=matches[0]?.id??crypto.randomUUID();
      if(!matches.length)ctx.write("INSERT INTO workforce_profiles(id,owner,kind,name) VALUES(?,?,'agent',?)",id,ctx.email,member.name);
      const identity={id,name:member.name};
      managers.set(member.name,identity);
      return identity;
    }
  };
}
