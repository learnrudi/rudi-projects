import {lifecycleColumn} from "../initiative-status.mjs";
import {normalized} from "./workforce-review.mjs";

const labels=value=>(value??"").split(/[·,;\n]/).map(normalized).filter(Boolean);
export const hasManagerSkill=value=>labels(value).includes("rudi-initiative-manager");

// Read one placement per row. Only return IDs, names and match counts.
// Guard the same view at commit so a concurrent candidate cannot go unnoticed.
const sql=`SELECT json_group_array(json_array(id,name,role,skills,connectors,sharedSkills,sharedConnectors)) AS value FROM (
  SELECT d.id,d.name,t.value->>'$.role' AS role,t.value->>'$.skills' AS skills,
    t.value->>'$.connectors' AS connectors,c.skills AS sharedSkills,c.connectors AS sharedConnectors
  FROM workforce_profiles d JOIN workforce_members w ON d.id=w.profile_id AND d.owner=w.owner AND d.kind=w.kind
  JOIN workforce_roster r ON r.owner=w.owner AND r.project=w.project AND r.kind=w.kind AND r.member=w.member
  JOIN projects p ON p.slug=w.project JOIN json_each(p.document,'$.team') t ON t.value->>'$.name'=w.member
  LEFT JOIN workforce_capabilities c ON c.owner=d.owner AND c.profile_id=d.id
  WHERE d.owner=? AND d.kind='agent' AND t.value->>'$.type'='agent'
    AND coalesce((${lifecycleColumn.replace(" AS lifecycle","")}), 'Active')<>'Archived'
    AND NOT EXISTS(SELECT 1 FROM workspace_client_plans f WHERE f.project=p.slug AND f.client_id IS NOT NULL)
  ORDER BY d.id,w.project,w.member)`;

const enabled=db=>db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='workforce_capabilities'").first();
function matches(rows,member){
  const skills=labels(member.skills),tools=labels(member.connectors),role=normalized(member.role??"");
  const found=new Map();
  for(const [id,name,duty,localSkills,localTools,sharedSkills,sharedTools] of rows){
    const has=(need,local,shared)=>{
      const available=new Set([...labels(local),...JSON.parse(shared??"[]").map(normalized)]);
      return need.filter(entry=>available.has(entry)).length;
    };
    const matched=has(skills,localSkills,sharedSkills)+has(tools,localTools,sharedTools);
    if(!matched&&(!role||normalized(duty??"")!==role))continue;
    if(!found.has(id)||matched>found.get(id).matched)found.set(id,{id,name,matched});
  }
  return [...found.values()].sort((a,b)=>b.matched-a.matched).slice(0,10);
}

export async function checkSpecialist(db,email,member,guards){
  if(!await enabled(db))return [];
  const data=await db.prepare(sql).bind(email).first("value");
  guards.push(db.prepare("INSERT INTO workspace_preconditions(valid) SELECT ("+sql+") IS ?").bind(email,data));
  return matches(JSON.parse(data),member);
}

export async function reviewSpecialists(ctx,items,requested){
  let rows;
  for(const item of items)for(const member of item.spec.members??[]){
    const profile=requested.get(member.profile);
    if(profile?.type!=="agent"||profile.profileId)continue;
    if(!rows){
      if(!await enabled(ctx.db))return;
      rows=await ctx.observe(sql,ctx.email);
    }
    const candidates=matches(rows,member);
    if(candidates.length)item.gaps.add("Review specialist reuse for "+profile.name+" before approval. Check directory IDs "+
      candidates.map(c=>c.id).join(", ")+". Reuse a verified ID or confirm a distinct specialist.");
  }
}
