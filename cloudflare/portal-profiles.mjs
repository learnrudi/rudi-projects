// A profile in a particular dashboard contains only references to assignments
// on its visible teams. Resolve sign-ins on the server. Neither the account nor
// a reusable identifier is part of the read-only view.
export function connectProfiles(plans,account){
  const byName=new Map(),profiles=new Map();
  for(const {slug,team} of plans)for(const person of team){
    if(person.type!=="human")continue;
    const name=person.name.normalize("NFC").trim();
    const key=account(slug,person);
    if(!byName.has(name))byName.set(name,[]);
    byName.get(name).push({slug,person,key});
  }
  for(const [name,rows] of byName){
    const keys=new Set(rows.map(r=>r.key).filter(key=>key!=null));
    // Keep unlinked homonyms separate when a single assignment is ambiguous.
    const unique=name&&keys.size<2&&new Set(rows.map(r=>r.slug)).size===rows.length;
    const fallback=unique?(keys.values().next().value??{}):null;
    for(const row of rows){
      const key=row.key??fallback;
      if(key==null)continue;
      if(!profiles.has(key))profiles.set(key,[]);
      profiles.get(key).push(row);
    }
  }
  let index=0;
  for(const rows of profiles.values()){
    if(rows.length<2)continue;
    // A name shared with an alias in the same project cannot prove a link.
    const candidates=new Set(rows.map(r=>r.slug)).size===rows.length?rows:rows.filter(r=>r.key!=null);
    if(candidates.length<2||new Set(candidates.map(r=>r.slug)).size!==candidates.length)continue;
    index++;
    for(const {person} of candidates)person.teamProfile=index;
  }
}

export async function viewerProfiles(db,plans,primary){
  const teams=plans.filter(p=>p.teamVisible&&p.team.length);
  if(teams.length<2)return;
  // Look up only names that survived the reviewed Team and tab filters.
  // An additional initiative always comes from an explicit initiative grant.
  const visible=teams.flatMap(p=>p.team.map(({name})=>[p.slug,name]));
  const {results}=await db.prepare(`WITH roster AS (
    SELECT json_extract(value,'$[0]') AS project,json_extract(value,'$[1]') AS member FROM json_each(?)
  )
  SELECT r.project,r.member,l.email FROM roster r
    JOIN project_signin_links l ON l.project=r.project AND l.member=r.member
  UNION
  SELECT r.project,r.member,v.email FROM roster r
    JOIN portal_initiative_access g ON g.project=r.project AND g.member=r.member
    JOIN viewer_access v ON v.id=g.viewer_id AND v.email=g.email AND v.project=?`)
    .bind(JSON.stringify(visible),primary).all();
  const keys=new Map();
  for(const {project,member,email} of results){
    const id=JSON.stringify([project,member]);
    keys.set(id,keys.has(id)?{}:email);
  }
  connectProfiles(teams,(slug,p)=>keys.get(JSON.stringify([slug,p.name])));
}
