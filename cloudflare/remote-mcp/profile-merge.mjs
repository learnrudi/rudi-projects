import {z} from "zod";
import {bounded,Conflict,digest,normalized,requireSetup,reviewContext,unique} from "./workforce-review.mjs";
import {portfolioOwner} from "./owner-scope.mjs";
import {lifecycleColumn} from "../initiative-status.mjs";

export function registerProfileMerge(register,route){
  const proposal=z.strictObject({
    keepProfileId:z.uuid().describe("Exact retained directory ID. Keep the personal profile when present."),
    sourceProfileIds:z.array(z.uuid()).min(1).max(25).describe("Exact other IDs for the same verified identity.")
  });
  const input={organization:z.literal("rudi"),proposal};
  register("directory_merge_preview","Review all placements for one identity across RUDI. Compare roles, supervisors and archived work. Names alone never prove a match. Show the exact IDs and effects before requesting approval.",
    input,true,args=>route("directory_merge_preview",args));
  register("directory_merge_apply","Only after the owner approves this exact directory_merge_preview. Consolidate directory IDs only. Preserve plans, sign-ins, agent configuration and grants. Retry unchanged.",
    {...input,reviewVersion:z.string().regex(/^[a-f0-9]{64}$/),requestId:z.string().regex(/^[a-zA-Z0-9_-]{8,80}$/)},
    false,args=>route("directory_merge_apply",args,true));
}

const inaccessible="One or more profiles or placements are unavailable. Refresh the RUDI directory.";
// Start from every placement, including archived work. An inaccessible row
// invalidates the entire review, even if the profile has other visible roles.
const snapshot=`SELECT json_group_array(json_object('profileId',profile_id,'name',name,'kind',kind,
  'personal',personal,'title',title,'titleRevision',titleRevision,'member',member,'id',id,
  'initiative',initiative,'revision',revision,'role',role,'supervisor',supervisor,'lifecycle',lifecycle,
  'otherSignIn',otherSignIn,'linked',linked)) AS value FROM (
  SELECT d.id AS profile_id,d.name,d.kind,d.personal,h.title,h.revision AS titleRevision,w.member,
    v.id,v.initiative,v.revision,v.lifecycle,t.value->>'$.role' AS role,t.value->>'$.supervisor' AS supervisor,
    EXISTS(SELECT 1 FROM project_signin_links b WHERE b.project=w.project AND b.member=w.member AND b.email<>d.owner) AS otherSignIn,
    EXISTS(SELECT 1 FROM project_signin_links b WHERE b.project=w.project AND b.member=w.member AND b.email=d.owner) AS linked
  FROM workforce_profiles d JOIN workforce_members w ON w.profile_id=d.id AND w.owner=d.owner AND w.kind=d.kind
  LEFT JOIN workspace_team_titles h ON h.owner=d.owner AND h.profile_id=d.id
  LEFT JOIN (SELECT p.slug,i.plan_uuid AS id,p.document->>'$.name' AS initiative,p.document,p.revision,${lifecycleColumn}
    ${portfolioOwner}) v ON v.slug=w.project
  LEFT JOIN json_each(v.document,'$.team') t ON t.value->>'$.name'=w.member AND t.value->>'$.type'=d.kind
  WHERE d.owner=? AND d.id IN (SELECT value FROM json_each(?)) AND (v.id IS NULL OR t.value IS NOT NULL)
  ORDER BY d.id,w.project,w.member)`;

async function review(ctx){
  const {keepProfileId:keep,sourceProfileIds:sources}=ctx.args.proposal;
  const ids=[keep,...sources],encoded=JSON.stringify(ids);
  unique(ids,id=>id);
  const rows=await ctx.observe(snapshot,ctx.email,ctx.email,encoded);
  const total=await ctx.observe("SELECT json(count(*)) AS value FROM workforce_members WHERE owner=? AND profile_id IN (SELECT value FROM json_each(?))",ctx.email,encoded);
  requireSetup(rows.length===total&&rows.length<=150&&rows.every(r=>r.id)&&new Set(rows.map(r=>r.profileId)).size===ids.length,inaccessible);
  const target=rows.find(r=>r.profileId===keep);
  requireSetup(rows.every(r=>r.kind===target.kind&&normalized(r.name)===normalized(target.name)),
    "Choose profiles of the same type and display name. Verify identity separately.");
  requireSetup(!rows.some(r=>r.otherSignIn||r.personal&&r.profileId!==keep||r.linked&&!target.personal&&!target.linked),
    "Keep the verified personal profile. Resolve conflicting sign-ins separately.");
  requireSetup(new Set(rows.map(r=>r.id)).size===rows.length,"Two profiles are on the same Team. Review their assignments separately.");
  const titles=[...new Set(rows.map(r=>r.title).filter(Boolean))];
  requireSetup(titles.length<=1,"Resolve different directory titles before merging.");
  const shared=await ctx.observe(`SELECT json_group_array(json_object('id',profile_id,'skills',json(skills),
    'connectors',json(connectors),'revision',revision)) AS value FROM workforce_capabilities
    WHERE owner=? AND profile_id IN (SELECT value FROM json_each(?))`,ctx.email,encoded);
  const retained=shared.find(r=>r.id===keep);
  requireSetup(shared.every(r=>retained&&JSON.stringify([r.skills,r.connectors])===JSON.stringify([retained.skills,retained.connectors])),
    "Review shared capabilities before merging. Preserve them on the retained profile and resolve conflicts separately.");
  const policies=await ctx.observe(`SELECT json_group_array(json_array(i.plan_uuid,a.source_id,a.actions,a.expires,
    a.task_id,a.run_id,a.revision)) AS value FROM workforce_policies a
    JOIN workforce_members w ON w.owner=a.owner AND w.project=a.project AND w.member=a.member
    JOIN plan_ids i ON i.project=w.project WHERE w.owner=? AND w.profile_id IN (SELECT value FROM json_each(?))`,
    ctx.email,encoded);
  const moves=rows.filter(r=>r.profileId!==keep);
  return {sharedCapabilities:shared,keepProfileId:keep,sourceProfileIds:sources,name:target.name,type:target.kind,title:titles[0],
    keepTitle:!!target.title,moveCount:moves.length,
    placements:rows.map(({profileId,id,initiative,role,supervisor,member,lifecycle,personal})=>({
      profileId,id,initiative,member,role,supervisor,policyCount:policies.filter(p=>p[0]===id).length,archived:lifecycle==="Archived",personal:!!personal
    }))};
}

// The reserved colon keeps these immutable receipts separate from the
// alphanumeric workforce setup request IDs in the same owner-scoped ledger.
async function replay(ctx,key,fingerprint){
  const row=await ctx.db.prepare("SELECT actor,fingerprint,receipt FROM workspace_setups WHERE organization='rudi' AND owner=? AND request_key=?")
    .bind(ctx.email,key).first();
  if(!row)return;
  requireSetup(row.actor===ctx.actor.sub&&row.fingerprint===fingerprint,"Request ID already used for a different review.");
  const saved=JSON.parse(row.receipt);
  const visible=await ctx.db.prepare("SELECT count(*) AS n"+portfolioOwner+" AND i.plan_uuid IN (SELECT value FROM json_each(?))")
    .bind(ctx.email,JSON.stringify(saved.initiativeIds)).first("n");
  requireSetup(visible===saved.initiativeIds.length,inaccessible);
  return {...saved,duplicate:true};
}

export async function mergeProfiles(env,actor,key,args){
  const ctx=reviewContext(env,actor,args);
  const apply=key==="directory_merge_apply",requestKey="profile-merge:"+args.requestId;
  const fingerprint=await digest([args.reviewVersion,args.proposal]);
  try{
    const prior=apply&&await replay(ctx,requestKey,fingerprint);
    if(prior)return prior;
    const change=await review(ctx),reviewVersion=await digest(ctx.observed);
    if(!apply)return {...change,preview:true,reviewVersion};
    requireSetup(reviewVersion===args.reviewVersion,"The directory or Team changed. Preview again.");
    const {keepProfileId:keep,sourceProfileIds:sources,moveCount,title,keepTitle,placements}=change;
    const ids=JSON.stringify(sources);
    if(title&&!keepTitle)ctx.write("INSERT INTO workspace_team_titles(owner,profile_id,title) VALUES(?,?,?)",ctx.email,keep,title);
    ctx.write("DELETE FROM workforce_capabilities WHERE owner=? AND profile_id IN (SELECT value FROM json_each(?))",ctx.email,ids);
    ctx.write("DELETE FROM workspace_team_titles WHERE owner=? AND profile_id IN (SELECT value FROM json_each(?))",ctx.email,ids);
    // workforce_temporary retires empty non-personal IDs. No project or
    // sign-in is written. A failed receipt rolls the whole batch back.
    ctx.write("UPDATE workforce_members SET profile_id=? WHERE owner=? AND profile_id IN (SELECT value FROM json_each(?))",keep,ctx.email,ids);
    ctx.write("INSERT INTO workspace_preconditions(valid) SELECT changes()=?",moveCount);
    const saved={state:"saved",requestId:args.requestId,reviewVersion,keepProfileId:keep,sourceProfileIds:sources,moveCount,
      initiativeIds:placements.map(p=>p.id),previousProfiles:placements.map(p=>p.profileId)};
    ctx.write("INSERT INTO workspace_setups(organization,owner,actor,request_key,fingerprint,receipt) VALUES('rudi',?,?,?,?,?)",
      ctx.email,actor.sub,requestKey,fingerprint,bounded(saved));
    await ctx.commit();
    return saved;
  }catch(error){
    if(error instanceof Conflict)return {error:error.message};
    if(apply){
      try{
        const prior=await replay(ctx,requestKey,fingerprint);
        if(prior)return prior;
      }catch(retry){if(retry instanceof Conflict)return {error:retry.message}}
    }
    return {error:"Could not confirm this review. Check directory_list and retry only the same request."};
  }
}
