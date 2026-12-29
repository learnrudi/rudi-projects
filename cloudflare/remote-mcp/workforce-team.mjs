import {hasManagerSkill,reviewSpecialists} from "./specialist-search.mjs";
import {setupDirectory} from "../directory-intake.mjs";
import {newPlan,editBrief} from "../../src/initiative-actions.mjs";
import {memberFields} from "./owner-team.mjs";
import {requireSetup,unique,normalized} from "./workforce-review.mjs";

const matches=" FROM workforce_profiles d JOIN workforce_members w ON w.profile_id=d.id JOIN workforce_roster r ON r.owner=d.owner AND r.project=w.project AND r.member=w.member AND r.kind=d.kind WHERE d.owner=? AND d.kind=? AND d.name=? AND NOT EXISTS (SELECT 1 FROM workspace_client_plans c WHERE c.project=w.project AND c.client_id IS NOT NULL)";
export async function identities(ctx,items){
  const requested=unique(ctx.args.proposal.profiles,p=>p.key);
  const used=new Set(items.flatMap(({spec})=>[spec.supervisor,...(spec.members??[]).map(m=>m.profile)]).filter(Boolean));
  const people=new Map();
  if(ctx.organization==="rudi"){
    ctx.directory=await setupDirectory(ctx);
    await reviewSpecialists(ctx,items,requested);
  }
  for(const key of used){
    const person=requested.get(key);
    requireSetup(person&&!person.name.includes(","),"Choose a named profile for every selected placement and supervisor.");
    const ids=ctx.directory?ctx.directory.matches(person).map(m=>m.name===person.name?m.id:null):await ctx.observe("SELECT json_group_array(id) AS value FROM (SELECT DISTINCT d.id"+matches+" ORDER BY d.id)",ctx.email,person.type,person.name);
    requireSetup(person.profileId?ids.includes(person.profileId):!ids.length,
      "Check directory_list for "+person.name+". Reuse an exact profile ID or resolve the identity before saving.");
    const id=person.profileId??crypto.randomUUID();
    if(!person.profileId)ctx.write("INSERT INTO workforce_profiles(id,owner,kind,name) VALUES(?,?,?,?)",id,ctx.email,person.type,person.name);
    people.set(key,{...person,id});
  }
  unique([...people.values()],p=>p.type+"/"+normalized(p.name));
  return people;
}

function placement(plan,person,input,supervisor){
  const {name,type}=person;
  const current=plan.team.find(m=>m.name===name);
  requireSetup(!current||current.type===type,"Team name already in use.");
  const {profile,source,reason,supervisor:ref,...fields}=input;
  if(ref)requireSetup(type==="agent"&&supervisor?.type==="human"&&plan.team.some(m=>m.name===supervisor.name&&m.type==="human"),
    "Choose a human supervisor placed on this Team.");
  const member={...current,...fields,name,type,...(ref?{supervisor:supervisor.name}:{})};
  requireSetup(type==="human"?!["skills","connectors","permissions","context"].some(k=>k in fields):!!member.supervisor,
    "Add a human supervisor before placing an agent. Leave vacant positions under gaps.");
  memberFields.member.parse({name,type,role:member.role,teamGroup:member.teamGroup,responsibilities:member.responsibilities});
  if(current)Object.assign(current,member);
  else plan.team.push(member);
}

export async function buildTeam(ctx,item,people){
  const {spec,slug,before}=item;
  const supervisor=people.get(spec.supervisor);
  requireSetup(!spec.supervisor||supervisor?.type==="human","Select a human manager supervisor.");
  const plan=before?structuredClone(before):newPlan({...spec,supervisor:supervisor?.name});
  if(before){
    const edited=editBrief(plan,spec);
    for(const key of ["objective","target","strategy","name","month"])if(key in spec)plan[key]=edited[key];
    if(supervisor){
      const managers=plan.team.filter(m=>m.type==="agent"&&hasManagerSkill(m.skills));
      requireSetup(managers.length===1,"Resolve the current manager before changing supervision.");
      managers[0].supervisor=supervisor.name;
      if(managers[0].role.endsWith(" · Setup required"))managers[0].role=managers[0].role.replace(/Setup required$/,"Adaptive team review");
      if(!plan.team.some(m=>m.name===supervisor.name))plan.team.push({type:"human",name:supervisor.name,role:"Accountable owner"});
    }
  }
  const placements=unique(spec.members??[],m=>m.profile);
  if(supervisor&&!placements.has(supervisor.key))placements.set(supervisor.key,null);
  const profiles=[];
  for(const type of ["human","agent"])for(const [key,details] of placements){
    const person=people.get(key);
    if(person.type!==type)continue;
    if(before?.team.some(m=>m.name===person.name)){
      const prior=await ctx.observe("SELECT json_quote(profile_id) AS value FROM workforce_members WHERE owner=? AND project=? AND member=?",ctx.email,slug,person.name);
      requireSetup(prior===person.id,"Existing Team identity differs. Confirm the correct profile.");
    }
    if(details)placement(plan,person,details,people.get(details.supervisor));
    profiles.push({key,id:person.id,name:person.name});
  }
  const managers=plan.team.filter(m=>hasManagerSkill(m.skills));
  const manager=managers[0];
  requireSetup(managers.length===1&&manager.supervisor&&plan.team.some(m=>m.type==="human"&&m.name===manager.supervisor),
    "Confirm one manager with a human supervisor. Leave unfilled positions as gaps.");
  if(!before&&ctx.directory&&!profiles.some(p=>p.name===manager.name)){
    const shared=ctx.directory.manager(manager);
    requireSetup(!shared?.error,shared?.error);
    if(shared)profiles.push(shared);
  }
  item.profiles=profiles;
  item.plan=plan;
  item.manager={name:manager.name,supervisor:manager.supervisor};
  item.supervisionChanges=plan.team.filter(m=>m.type==="agent").flatMap(m=>{
    const old=before?.team.find(old=>old.name===m.name);
    return old&&old.supervisor!==m.supervisor?[{name:m.name,from:old.supervisor,to:m.supervisor}]:[];
  });
}

export function bindProfiles(ctx,item){
  for(const {name,id} of item.profiles)
    ctx.write("UPDATE workforce_members SET profile_id=? WHERE owner=? AND project=? AND member=?",id,ctx.email,item.slug,name);
  if(item.profiles.length)ctx.write("INSERT INTO workspace_preconditions(valid) SELECT count(*)=? FROM workforce_members w JOIN json_each(?) j ON w.member=j.value->>'$.name' AND w.profile_id=j.value->>'$.id' WHERE w.project=? AND w.owner=?",
    item.profiles.length,JSON.stringify(item.profiles),item.slug,ctx.email);
}
