import {lifecycleColumn} from "./initiative-status.mjs";
// Private to the RUDI owner. Only the current accessible roster can contribute
// a profile. Never project a sign-in, connector, capability or agent context.
const join=` FROM workforce_profiles d
  JOIN workforce_members w ON w.profile_id=d.id AND w.owner=d.owner AND w.kind=d.kind
  JOIN workforce_roster r ON r.owner=w.owner AND r.member=w.member AND r.project=w.project AND r.kind=w.kind
  JOIN plan_ids i ON i.project=r.project JOIN projects p ON p.slug=r.project
  JOIN json_each(p.document,'$.team') t ON t.value->>'$.name'=w.member AND t.value->>'$.type'=w.kind
  WHERE d.owner=?`;

// Match whole labels locally. Never return stored connector text, secrets,
// private instructions or a union of capabilities from separate placements.
const fold=s=>s.normalize("NFKC").trim().replace(/\s+/g," ").toLowerCase();
const labels=value=>typeof value==="string"?value.split(/[·,;\n]/).map(fold).filter(Boolean):[];
export async function directoryList(db,email,{offset=0,limit=25,query="",skill,connector,includeArchived=false}={}){
  const {results}=await db.prepare(`SELECT d.id,d.kind AS type,d.name,d.personal,
    i.plan_uuid AS initiativeId,p.document->>'$.name' AS initiative,w.member,
    t.value->>'$.role' AS role,t.value->>'$.supervisor' AS supervisor,
    t.value->>'$.skills' AS skills,t.value->>'$.connectors' AS connectors,${lifecycleColumn}`
    +join+" ORDER BY d.name COLLATE NOCASE,d.id,i.plan_uuid").bind(email).all();
  const search=fold(query),profiles=new Map();
  for(const row of results){
    const {id,type,name,personal,initiativeId,initiative,member,role,supervisor,lifecycle}=row;
    const archived=lifecycle==="Archived";
    if(archived&&!includeArchived)continue;
    const skills=labels(row.skills),connectors=labels(row.connectors);
    if((skill||connector)&&(type!=="agent"||skill&&!skills.includes(fold(skill))||
      connector&&!connectors.includes(fold(connector))))continue;
    if(!profiles.has(id))profiles.set(id,{id,type,name,personal:!!personal,memberships:[]});
    const capabilities=type==="agent"?{skillCount:skills.length,connectorCount:connectors.length}:{};
    profiles.get(id).memberships.push({id:initiativeId,initiative,member,role,supervisor,archived,...capabilities});
  }
  const matches=value=>fold(value||"").includes(search);
  const names=new Map();
  const group=p=>p.type+"/"+fold(p.name);
  for(const p of profiles.values())names.set(group(p),(names.get(group(p))??0)+1);
  const rows=[...profiles.values()].filter(r=>matches(r.name)||r.memberships.some(m=>matches(m.role)||matches(m.member)));
  for(const row of rows){
    row.archivedOnly=row.memberships.every(m=>m.archived);
    row.sameNameProfiles=names.get(group(row));
  }
  // Rank only among matches. Preserve deterministic alphabetical pagination
  // for browsing. A stronger match is a suggestion, never an identity link.
  if(search||skill||connector){
    const score=p=>(fold(p.name)===search?8:0)+(p.archivedOnly?0:4)+
      (p.memberships.some(m=>m.role&&fold(m.role)===search)?2:0)+
      (p.memberships.some(m=>m.supervisor&&m.skillCount&&m.connectorCount)?1:0);
    rows.sort((a,b)=>score(b)-score(a));
  }
  return {items:rows.slice(offset,offset+limit),total:rows.length,offset,nextOffset:offset+limit<rows.length?offset+limit:null};
}

// Reuse only an exact ID and display name. Skills, role, supervision and all
// other fields must come from the destination, never the source initiative.
export async function directoryTarget(db,email,slug,args){
  const {profileId,member,previous}=args;
  if(previous!==undefined||!member?.type||!member.name)return false;
  const found=await db.prepare("SELECT d.id"+join+` AND d.id=? AND d.kind=? AND d.name=?
    AND NOT EXISTS(SELECT 1 FROM workforce_members WHERE project=? AND profile_id=d.id) LIMIT 1`)
    .bind(email,profileId,member.type,member.name,slug).first();
  return !!found;
}

// The normal insert trigger allocates a new local profile. Replace that
// temporary identity inside the very same guarded D1 batch. An absent source
// after the preflight must abort the entire transaction, including the edit.
export function reuseStatements(db,{email,slug,revision,profileId,member}){
  const args=[email,profileId,member.type,member.name,slug,member.name,email,revision];
  const selected="SELECT d.id"+join+" AND d.id=? AND d.kind=? AND d.name=? LIMIT 1";
  const updated=`project=? AND member=? AND owner=? AND EXISTS
    (SELECT 1 FROM projects WHERE slug=workforce_members.project AND revision=?)`;
  return [
    db.prepare(`UPDATE workforce_members SET profile_id=(${selected}) WHERE ${updated}`).bind(...args),
    db.prepare(`INSERT INTO project_signin_links(project,email,member,link_id)
      SELECT m.project,m.owner,m.member,? FROM workforce_members m JOIN workforce_profiles d ON d.id=m.profile_id
      JOIN projects p ON p.slug=m.project WHERE d.personal=1 AND d.owner=? AND m.project=? AND
      p.revision=? AND d.id=?`).bind(crypto.randomUUID(),email,slug,revision,profileId)
  ];
}
