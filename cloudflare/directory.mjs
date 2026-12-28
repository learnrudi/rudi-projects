// Private to the RUDI owner. Only the current accessible roster can contribute
// a profile. Never project a sign-in, connector, capability or agent context.
const join=` FROM workforce_profiles d
  JOIN workforce_members w ON w.profile_id=d.id AND w.owner=d.owner AND w.kind=d.kind
  JOIN workforce_roster r ON r.owner=w.owner AND r.member=w.member AND r.project=w.project AND r.kind=w.kind
  JOIN plan_ids i ON i.project=r.project JOIN projects p ON p.slug=r.project
  JOIN json_each(p.document,'$.team') t ON t.value->>'$.name'=w.member AND t.value->>'$.type'=w.kind
  WHERE d.owner=?`;

export async function directoryList(db,email,{offset=0,limit=25,query=""}={}){
  const {results}=await db.prepare(`SELECT d.id,d.kind AS type,d.name,d.personal,
    json_group_array(json_object('id',i.plan_uuid,'initiative',p.document->>'$.name',
      'member',w.member,'role',t.value->>'$.role','supervisor',t.value->>'$.supervisor')) AS placements`
    +join+" GROUP BY d.id ORDER BY d.name COLLATE NOCASE,d.id").bind(email).all();
  const search=query.trim().toLowerCase();
  const matches=value=>(value||"").toLowerCase().includes(search);
  const rows=results.filter(r=>matches(r.name)||JSON.parse(r.placements).some(m=>matches(m.role)||matches(m.member)));
  const items=rows.slice(offset,offset+limit).map(({id,type,name,personal,placements})=>
    ({id,type,name,personal:!!personal,memberships:JSON.parse(placements)}));
  return {items,total:rows.length,offset,nextOffset:offset+limit<rows.length?offset+limit:null};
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
