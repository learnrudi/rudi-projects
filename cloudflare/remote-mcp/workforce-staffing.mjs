import {hasManagerSkill} from "./specialist-search.mjs";
import {directoryList} from "../directory.mjs";
import {lifecycleColumn} from "../initiative-status.mjs";
import {scope,portfolioOwner} from "./owner-scope.mjs";
import {normalized,requireSetup} from "./workforce-review.mjs";

const unavailable="Select a current, accessible RUDI initiative or profile.";
export const page=(items,{offset=0,limit=25})=>({items:items.slice(offset,offset+limit),offset,
  total:items.length,nextOffset:offset+limit<items.length?offset+limit:null});

export async function teamAt(ctx,id){
  const row=await ctx.observe(`SELECT json_object('slug',p.slug,'revision',p.revision,
    'stage',(${lifecycleColumn.replace(" AS lifecycle","")}),
    'people',(SELECT json_group_array(json_object('name',t.value->>'$.name','type',t.value->>'$.type',
      'role',t.value->>'$.role','supervisor',t.value->>'$.supervisor','skills',t.value->>'$.skills',
      'profileId',w.profile_id)) FROM json_each(p.document,'$.team') t LEFT JOIN workforce_members w
      ON w.project=p.slug AND w.owner=m.email AND w.member=t.value->>'$.name' AND w.kind=t.value->>'$.type'))
    AS value `+scope+" AND i.plan_uuid=?",ctx.email,id);
  requireSetup(row,unavailable);
  return row;
}

export async function verifyIds(ctx,ids){
  if(!ids.length)return;
  const count=await ctx.observe("SELECT json(count(*)) AS value"+portfolioOwner+
    " AND i.plan_uuid IN (SELECT value FROM json_each(?))",ctx.email,JSON.stringify(ids));
  requireSetup(count===ids.length,unavailable);
}

export async function profileAt(ctx,profileId,agentOnly){
  // Only agent capability labels may be managed on an owner-only original.
  // The content, title, policy and staffing scopes remain unchanged.
  const original=agentOnly?" OR (p.client='rudi' AND length(p.slug) BETWEEN 2 AND 80 AND p.slug GLOB '[a-z0-9]*[a-z0-9]'"+
    " AND p.slug NOT GLOB '*[^a-z0-9-]*' AND EXISTS(SELECT 1 FROM plan_ids i WHERE i.project=p.slug))":"";
  const row=await ctx.observe(`SELECT json_object('name',d.name,'id',d.id,'type',d.kind) AS value FROM workforce_profiles d
    WHERE d.owner=? AND d.id=? AND EXISTS (SELECT 1 FROM workforce_members w
    JOIN workforce_roster r ON r.owner=w.owner AND r.project=w.project AND r.member=w.member AND r.kind=w.kind
    JOIN projects p ON p.slug=w.project AND (p.client='rudi-online'${original})
    WHERE w.owner=d.owner AND w.profile_id=d.id AND w.kind=d.kind AND NOT EXISTS
      (SELECT 1 FROM workspace_client_plans c WHERE c.project=w.project AND c.client_id IS NOT NULL))`,ctx.email,profileId);
  requireSetup(!agentOnly||row?.type==="agent",unavailable);
  requireSetup(row,unavailable);
  return row;
}

export async function profiles(ctx,profileId){
  const list=await directoryList(ctx.db,ctx.email,{limit:Number.MAX_SAFE_INTEGER,includeArchived:true});
  const {results}=await ctx.db.prepare(`SELECT d.id,h.title,c.skills,c.connectors,c.revision
    FROM workforce_profiles d LEFT JOIN workforce_capabilities c ON c.owner=d.owner AND c.profile_id=d.id
    LEFT JOIN workspace_team_titles h ON h.owner=d.owner AND h.profile_id=d.id WHERE d.owner=?`).bind(ctx.email).all();
  const byId=new Map(results.map(r=>[r.id,r]));
  return list.items.filter(p=>byId.has(p.id)&&(!profileId||p.id===profileId)).map(p=>{
    const row=byId.get(p.id);
    return {...p,title:row.title,skills:JSON.parse(row.skills??"[]"),connectors:JSON.parse(row.connectors??"[]"),
      capabilityRevision:row.revision??0};
  });
}

const missing=(requested,actual)=>requested.filter(x=>!actual.some(y=>normalized(x)===normalized(y)));
export function supervised(team,member){
  return member?.type==="agent"&&team.people.some(h=>h.type==="human"&&h.name===member.supervisor);
}
export async function recommend(ctx,args){
  const team=await teamAt(ctx,args.id);
  const managers=team.people.filter(m=>m.type==="agent"&&hasManagerSkill(m.skills));
  requireSetup(managers.length===1&&supervised(team,managers[0]),"Confirm one initiative manager and human supervisor first.");
  requireSetup(!["Paused","Archived"].includes(team.stage),"Resume this initiative before staffing.");
  const manager=managers[0],role=normalized(args.role);
  const evidence=await priorUse(ctx,args);
  const candidates=[];
  for(const p of await profiles(ctx)){
    if(p.type!=="agent"||p.archivedOnly||p.memberships.some(m=>m.id===args.id&&m.member===manager.name))continue;
    const skills=missing(args.skills,p.skills),connectors=missing(args.connectors,p.connectors);
    const hits=args.skills.length+args.connectors.length-skills.length-connectors.length;
    const roleMatch=[p.title,p.name,...p.memberships.filter(m=>!m.archived).map(m=>m.role)]
      .some(s=>s&&normalized(s).includes(role));
    const previous=p.memberships.filter(m=>!m.archived).map(m=>({id:m.id,...evidence.get(p.id+"/"+m.id)}))
      .filter(m=>m.skills?.length||m.connectors?.length);
    if(!hits&&!roleMatch&&!previous.length)continue;
    const current=team.people.find(m=>m.profileId===p.id);
    candidates.push({profileId:p.id,name:p.name,title:p.title,roleMatch,matched:hits,priorUse:previous,
      action:current?"review existing assignment":"review reuse",currentRole:current?.role,
      verifyIdentity:p.sameNameProfiles>1,missingSkills:skills,missingConnectors:connectors,
      placements:p.memberships.filter(m=>!m.archived).length});
  }
  candidates.sort((a,b)=>b.matched-a.matched||Number(b.roleMatch)-Number(a.roleMatch)||b.priorUse.length-a.priorUse.length||a.profileId.localeCompare(b.profileId));
  requireSetup(await ctx.unchanged(),"The destination changed. Refresh its Team.");
  return {id:args.id,revision:team.revision,manager:manager.name,supervisor:manager.supervisor,
    needsReview:!candidates.some(c=>c.roleMatch&&!c.missingSkills.length&&!c.missingConnectors.length),
    ...page(candidates,args),providerAccessVerified:false};
}

// Match legacy labels within one assignment only. They are evidence of
// prior use, never shared skills, provider grants or private instructions.
async function priorUse(ctx,args){
  const {results}=await ctx.db.prepare(`SELECT w.profile_id AS profileId,i.plan_uuid AS id,
    t.value->>'$.skills' AS skills,t.value->>'$.connectors' AS connectors
    FROM workforce_members w JOIN workforce_roster r ON r.project=w.project AND r.owner=w.owner
    AND r.member=w.member AND r.kind=w.kind JOIN projects p ON p.slug=w.project
    JOIN plan_ids i ON i.project=w.project JOIN json_each(p.document,'$.team') t ON t.value->>'$.name'=w.member
    WHERE w.owner=? AND w.kind='agent' AND t.value->>'$.type'='agent'`).bind(ctx.email).all();
  const matches=(labels,wanted)=>{
    const values=(labels??"").split(/[·,;\n]/).map(normalized);
    return wanted.filter(x=>values.includes(normalized(x)));
  };
  const prior=new Map();
  for(const row of results){
    const record={skills:matches(row.skills,args.skills),connectors:matches(row.connectors,args.connectors)};
    prior.set(row.profileId+"/"+row.id,record);
  }
  return prior;
}
