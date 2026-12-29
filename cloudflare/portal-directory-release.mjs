import {readFileSync} from "node:fs";
import {randomUUID} from "node:crypto";
import {signature} from "./client-access.mjs";
import {query} from "./provision.mjs";
import {requireVersion} from "./release-version.mjs";

export function portalSchema(file){
  return readFileSync(new URL(file,import.meta.url),"utf8").trim().split(/;\n\n/).map(sql=>{
    const [,kind,name]=sql.match(/^CREATE (TABLE|TRIGGER) (\w+)/);
    return {name,type:kind.toLowerCase(),sql:sql.replace(/;$/,"")};
  });
}
const schema=portalSchema("portal-people.sql");
const runFor=entry=>(sql,params=[])=>query(entry.operator.api,entry.receipt.db,sql,params);
const normalize=sql=>sql.trim().replace(/\s+/g," ").replace(/;$/,"");
export async function missingSchema(run,schema){
  const found=await run("SELECT name,type,sql FROM sqlite_master WHERE name COLLATE NOCASE IN ("+
    schema.map(()=>"?").join(",")+")",schema.map(item=>item.name));
  for(const row of found){
    const expected=schema.find(s=>s.name===row.name);
    if(expected?.type!==row.type||normalize(expected.sql)!==normalize(row.sql))
      throw Error("Unexpected portal directory schema");
  }
  return schema.filter(s=>!found.some(r=>r.name===s.name));
}

// Compare this same ordered roster inside the single seeding statement.
// Never persist credentials, link addresses or the transient import payload.
const roster=`SELECT json_group_array(json_array(slug,member,role,team_group,login,grant_email,revision,owner)) AS snapshot
  FROM (SELECT p.slug,t.value->>'$.name' AS member,coalesce(t.value->>'$.role','') AS role,
    coalesce(t.value->>'$.teamGroup','') AS team_group,l.email AS login,v.email AS grant_email,
    p.revision,m.email AS owner
    FROM projects p JOIN members m ON m.project=p.slug AND m.enabled=1 AND m.role='owner'
    JOIN json_each(p.document,'$.team') t
    LEFT JOIN project_signin_links l ON l.project=p.slug AND l.member=t.value->>'$.name'
    LEFT JOIN portal_initiative_access g ON g.project=p.slug AND g.member=t.value->>'$.name'
    LEFT JOIN viewer_access v ON v.id=g.viewer_id AND v.email=g.email AND v.project=?
    WHERE p.client=? AND p.active=1 AND t.value->>'$.type'='human'
    ORDER BY p.slug,member)`;

function seedRows(rows,matches){
  const accounts=new Map(),keys=rows.map(([, , , ,login,grant],i)=>{
    if(login&&grant&&login!==grant)throw Error("Conflicting profile identities");
    const email=login||grant;
    if(!email)return i;
    if(!accounts.has(email))accounts.set(email,i);
    return accounts.get(email);
  });
  // An operator-confirmed pair is a pair of exact placements, never a rule
  // for future matches. No pair may combine two different linked accounts.
  for(const pair of matches){
    if(!Array.isArray(pair)||pair.length!==2)throw Error("Expected two reviewed placements");
    const [a,b]=pair.map(([slug,member])=>rows.findIndex(r=>r[0]===slug&&r[1]===member));
    if(a<0||b<0||rows[a][0]===rows[b][0])throw Error("Missing reviewed placement");
    const linked=[...accounts.values()];
    if(keys[a]!==keys[b]&&linked.includes(keys[a])&&linked.includes(keys[b]))
      throw Error("Conflicting profile identities");
    const [keep,other]=linked.includes(keys[b])?[keys[b],keys[a]]:[keys[a],keys[b]];
    for(const [i,key] of keys.entries())if(key===other)keys[i]=keep;
  }
  const seen=new Set();
  return rows.map(([project,member,role,group],i)=>{
    const key=JSON.stringify([project,keys[i]]);
    if(seen.has(key))throw Error("Duplicate profile within one initiative");
    seen.add(key);
    return [project,member,keys[i],role,group];
  });
}

const canonical=rows=>{
  const keys=new Map();
  return rows.map(([project,member,id,role,group])=>{
    if(!keys.has(id))keys.set(id,keys.size);
    return [project,member,keys.get(id),role,group];
  });
};
async function savedRows(run,client){
  const active=await run("SELECT client,seed FROM portal_directory");
  if(!active.length)return;
  if(active.length!==1||active[0].client!==client||active[0].seed!==null)throw Error("Wrong portal directory");
  const rows=await run(`SELECT a.project,a.member,a.person_id,a.role,a.team_group
    FROM portal_assignments a JOIN portal_people d ON d.client=a.client AND d.id=a.person_id
    JOIN projects p ON p.client=d.client AND p.slug=a.project WHERE p.active=1 AND d.client=?
    ORDER BY a.project,a.member`,[client]);
  return rows.map(r=>[r.project,r.member,r.person_id,r.role,r.team_group]);
}

export async function directoryPlan(entry,{matches=[]}){
  const run=runFor(entry),{slug,client}=entry.target;
  const missing=await missingSchema(run,schema);
  const params=[slug,client];
  const [{snapshot}]=await run(roster,params);
  const rows=JSON.parse(snapshot);
  if(!rows.length||rows.some(r=>r[7]!==entry.operator.email))throw Error("Review portal ownership and roster");
  const saved=missing.some(s=>s.type==="table")?null:await savedRows(run,client);
  if(saved&&missing.length)throw Error("Incomplete portal directory schema");
  // Once enrolled, stable IDs survive later grant changes, name edits and
  // new assignments. Never reconstruct identity from a subsequent roster.
  const expected=saved??seedRows(rows,matches);
  const placements=expected.map(([project,member,,role,group])=>[project,member,role,group]);
  if(signature(placements)!==signature(rows.map(row=>row.slice(0,4))))
    throw Error("Directory placements differ from reviewed assignments");
  const seed=expected;
  const people=new Set(seed.map(r=>r[2])).size;
  const report={status:saved?"current":"planned",people,assignments:seed.length,grouping:signature(canonical(seed))};
  const proof=signature([schema,missing,snapshot,matches,seed]);
  return {report,proof,async migrate(){
    if(saved)return;
    await requireVersion(entry,entry.previous);
    for(const {sql} of missing)await run(sql);
    if((await missingSchema(run,schema)).length)throw Error("Directory schema verification failed");
    const ids=rows.map(()=>randomUUID());
    const values=expected.map(([project,member,n,role,group])=>[project,member,ids[n],role,group]);
    await run(`INSERT INTO portal_directory(client,seed)
      SELECT ?,? WHERE (${roster})=? AND NOT EXISTS(SELECT 1 FROM portal_directory)
      AND NOT EXISTS(SELECT 1 FROM portal_assignments) AND NOT EXISTS(SELECT 1 FROM portal_people)`,
      [client,JSON.stringify(values),...params,snapshot]);
    if(signature(await savedRows(run,client)??[])!==signature(values))throw Error("Directory changed during migration");
  }};
}
