import {proposeMilestone} from "../version-proposals.mjs";
import {checkpointBatch,noCheckpoint,structuralChange} from "../version-checkpoints.mjs";
import {checkSpecialist} from "./specialist-search.mjs";
import {prepareRename} from "./agent-rename.mjs";
import {reviewIntake,intakeBindings} from "../directory-intake.mjs";
import {workflowTools} from "../../src/workflow-tools.mjs";
import {directoryList,directoryTarget,reuseStatements} from "../directory.mjs";
import {businessUnits,prepareUnit} from "./owner-units.mjs";
import {accountGuard,currentVersion,guardVersion,versionScope} from "./owner-versions.mjs";
import {readPortfolio} from "./portfolio.mjs";
import {statusEvent} from "../initiative-status.mjs";
import {proofGuard} from "./owner-identity.mjs";
import {checksum,maxRow} from "../storage.mjs";
import {appendEvents,editSummary} from "../activity.mjs";
import {audit} from "../invitations.mjs";
import {capabilitiesFor} from "../../src/plan.mjs";
import {projectView,readProject} from "./reads.mjs";
import {mutations,prepareChange} from "./owner-changes.mjs";
import {taskReport} from "../../src/task-manager.mjs";
import {hostedPrerequisites,changePrerequisite,prerequisiteReport} from "./owner-prerequisites.mjs";
import {inbox} from "./owner-team.mjs";

import {outreachWrites,allowedOutreach} from "./outreach.mjs";
import {contentWrites,contentReceipt} from "./owner-content.mjs";
import {scope,portfolioOwner,metadataOnly} from "./owner-scope.mjs";
// A first membership may enroll its owner. A suspended account or a
// missing account with existing grants must never be re-enrolled here.
const canEnroll=` AND coalesce(
  (SELECT enabled FROM organization_accounts WHERE organization='rudi' AND email=?),
  NOT EXISTS(SELECT 1 FROM members m JOIN projects p ON p.slug=m.project
    WHERE m.email=? AND m.enabled=1 AND p.client IN ('rudi','rudi-online')))=1`;
const columns="SELECT i.plan_uuid AS id,p.slug,p.revision,m.role,s.member AS linkedMember,";
const encoder=new TextEncoder();
const hash=value=>checksum(encoder.encode(JSON.stringify(value)));
const conflict={error:"Revision or request conflict. Read again and reconcile before retrying."};
const unavailable={error:"Initiative or view unavailable."};
const type=value=>value==="role"?"operation":value;

// Outcome receipts require current enrollment even when an earlier claim
// already exists. Ordinary edits on an active pilot also require its account.
const enrolled=`EXISTS(SELECT 1 FROM agent_pilots l
  WHERE l.owner=m.email AND l.project=p.slug AND l.enabled=1)`;
const activeAccount=`EXISTS(SELECT 1 FROM organization_accounts a
  WHERE a.organization='rudi' AND a.email=m.email AND a.enabled=1)`;
const taskAccess=linked=>linked?" AND "+enrolled+" AND "+activeAccount:
  " AND (NOT "+enrolled+" OR "+activeAccount+")";

// Use the same eligibility check for preview and atomic save. A reviewer gap
// is a request to inspect existing evidence, never a request for new work.
const claimableOutcome=`EXISTS(SELECT 1 FROM agent_events e
  WHERE e.project=p.slug AND e.owner=m.email AND e.outcome=?
  AND (e.state='filed' OR (e.state='accepted' AND e.body->>'$.kind'='suggestion'))
  AND json_extract(e.body,'$.taskId') IS NULL)
  AND NOT EXISTS(SELECT 1 FROM agent_events b WHERE b.project=p.slug AND b.owner=m.email AND b.outcome=?
    AND b.state IN ('filed','accepted') AND b.body->>'$.taskId' IS NOT NULL)
  AND NOT EXISTS(SELECT 1 FROM plan_activity a WHERE a.project=p.slug AND a.details->>'$.createdFor'=?)`;

export function projectResult(row,name,args){
  const view=projectView(row);
  const data=name==="teams_inbox"?inbox(view,args):readProject(view,name,args);
  if(!data)return unavailable;
  if(name==="projects_read"){
    const plan=JSON.parse(row.document);
    data.type=type(data.type);
    data.capabilities=capabilitiesFor(plan);
    data.domain=plan.domain??"";
  }
  return {...data,revision:row.revision};
}

export function ownerStore(env,actor,source="Workspace MCP"){
  const proof=proofGuard(actor);
  const rudi=!env.ORGANIZATION;
  const {email,sub}=actor;
  const primary=()=>env.DB.withSession("first-primary");
  async function read(name,args){
    if(name==="workspace_context")return {workspace:"RUDI Workspace",synthetic:false,readOnly:false,
      scope:"Selected portfolio with current tab access. Content edits require writable=true. In RUDI check canChangeStatus and canAssignBusinessUnit separately.",writes:[...mutations.map(([name])=>name).filter(n=>rudi||!["initiatives_section","initiatives_propose_version","tasks_prerequisite",...contentWrites].includes(n)),...(rudi?[...outreachWrites,"documents_save"]:[]),...workflowTools.filter(t=>!t.annotations.readOnlyHint).map(t=>t.name),"workforce_apply",...(!env.ORGANIZATION?["business_units_apply","directory_merge_apply","workforce_manage_apply","log_activity"]:[])]};
    if(name==="tasks_prerequisites")return prerequisiteReport(primary(),email,args);
    if(name==="business_units_list")return businessUnits(primary(),email,args,rudi?portfolioOwner:scope);
    if(name==="directory_list")return directoryList(primary(),email,args);
    return readPortfolio(primary(),email,name,args,rudi);
  }

  // A stable request key is scoped to this owner and this initiative. The immutable
  // activity receipt also binds the normalized arguments, including the original revision.
  async function write(name,args){
    const {requestId,preview,expectedVersion,...changes}=args;
    const pinned=expectedVersion!==undefined;
    if(pinned&&(!rudi||source!=="Workspace MCP"||name==="initiatives_create"))return unavailable;
    const outreach=outreachWrites.includes(name);
    if(outreach&&(!rudi||source!=="Workspace MCP"))return unavailable;
    const create=name==="initiatives_create";
    const metadata=rudi&&metadataOnly(name,changes);
    const taskWrite=rudi&&name==="tasks_save";
    const ownerWrite=rudi&&source==="Workspace MCP";
    const access=(metadata?portfolioOwner:scope)+(ownerWrite?accountGuard:"")+
      (taskWrite?taskAccess(args.activityOutcome):"");
    // Previews and retries require the same live proof as the guarded update.
    const verify=ownerWrite||taskWrite;
    const readAccess=access+(verify?proof.sql:"");
    const readers=verify?[email,...proof.values]:[email];
    const one=columns+"p.document"+readAccess;
    const suggest=name==="initiatives_propose_version";
    if(suggest&&!pinned)return unavailable;
    const prefix=suggest?"version-meta:suggest:":source==="Workspace MCP"?"mcp:":"directory:";
    const key=prefix+await hash([email,requestId]);
    const fingerprint=await hash(pinned?[name,changes,expectedVersion]:[name,changes]);
    const slug=create?"w-"+await hash(["mcp",email,requestId]):undefined;
    const lookup=()=>primary().prepare(one+(create?" AND p.slug=?":" AND i.plan_uuid=?"))
      .bind(...readers,create?slug:args.id).first();
    const receipt=async row=>{
      if(!row)return;
      // A receipt cannot outlive the current tab and capability grants.
      if(outreach&&!allowedOutreach(JSON.parse(row.document),name))return unavailable;
      // An exact retry can outlive its version, never the owner's current access.
      const replay=readAccess+(pinned?versionScope:"");
      const event=await primary().prepare("SELECT id,details,revision AS applied FROM plan_activity WHERE project=? AND event_key=? AND project IN (SELECT p.slug"+replay+")")
        .bind(row.slug,key,...readers).first();
      if(!event)return;
      const details=JSON.parse(event.details);
      if(details.fingerprint!==fingerprint)return conflict;
      if(suggest)return {id:row.id,revision:row.revision,duplicate:true,proposed:true,proposalId:event.id,number:details.number};
      return {id:row.id,revision:row.revision,appliedRevision:event.applied,taskId:details.taskId,...contentReceipt(details),duplicate:true};
    };
    const enrollment=create&&ownerWrite?{sql:canEnroll,values:[email,email]}:{sql:"",values:[]};
    if(create&&ownerWrite&&!await primary().prepare("SELECT 1 WHERE 1"+enrollment.sql+proof.sql)
      .bind(...enrollment.values,...proof.values).first())return unavailable;
    const row=await lookup();
    if(row){
      const prior=await receipt(row);
      if(prior)return prior;
    }
    if(!create&&!row)return unavailable;
    if(create?!!row:row.revision!==args.revision)return conflict;
    if(pinned){
      const context=await currentVersion(primary(),email,row);
      if(context?.latestVersion!==expectedVersion)return conflict;
    }
    if(suggest)return proposeMilestone(primary(),actor,row,args,{key,fingerprint},proof);
    const rename=name==="teams_member_save"&&changes.profileId&&changes.previous!==undefined;
    if(rename&&(!rudi||source!=="Workspace MCP"||changes.distinctProfile!==undefined))return unavailable;
    const reuse=name==="teams_member_save"&&!rename&&changes.profileId;
    if(changes.distinctProfile&&(reuse||changes.previous!==undefined)||changes.supervisorProfileId&&!changes.supervisor||
      !rudi&&(changes.managerProfileId||changes.supervisorProfileId||changes.distinctProfile))return unavailable;
    if(reuse&&!await directoryTarget(primary(),email,row.slug,changes))
      return {error:"Profile unavailable or already assigned. Check directory_list and the destination Team."};
    const external=name==="tasks_prerequisite";
    const refs=external||name==="tasks_save"?await hostedPrerequisites(primary(),email,row,changes.prerequisite?.project):null;
    const change=rename?await prepareRename(primary(),email,row,changes):
      external?changePrerequisite(row,changes,refs):prepareChange(name,row,changes,refs?.read);
    if(change.error)return change;
    const unit=await prepareUnit(primary(),email,row,changes);
    if(unit.error)return unit;
    const {document,taskId,memberName}=change;
    let enrollmentGuard="";
    if(rudi&&name==="tasks_save"&&args.task.id){
      const t=args.task;
      const before=JSON.parse(row.document).tasks.find(entry=>entry.id===t.id);
      const completing=t.status==="Done"&&before?.status!=="Done";
      const checkEvidence=completing||t.appendNote;
      const pilot=checkEvidence&&await primary().prepare(
        "SELECT 1 FROM agent_pilots WHERE owner=? AND project=? AND enabled=1").bind(email,row.slug).first();
      // A changed enrollment invalidates the evidence decision. Retry on a fresh read.
      if(checkEvidence)enrollmentGuard=(pilot?" AND ":" AND NOT ")+enrolled;
      if(pilot){
        if(completing&&(before?.kind!=="work"||!t.appendNote||t.kind&&t.kind!=="work"))
          return {error:"An enrolled completion requires verified evidence on an existing work item. Leave decisions to the owner."};
        if(t.appendNote&&(before?.notes?.split("\n").includes(t.appendNote)||before?.comments?.some(c=>c.text===t.appendNote)))
          return {error:"Evidence already recorded. Read the task before making further changes."};
      }
    }
    const newTask=rudi&&name==="tasks_save"&&!args.task.id;
    if(newTask&&!args.activityOutcome&&await primary().prepare(
      "SELECT 1 FROM agent_pilots WHERE owner=? AND project=? AND enabled=1").bind(email,row.slug).first())
      return {error:"Enrolled initiative. Reuse an existing task or have the supervised manager supply the explicit request outcome."};
    if(args.activityOutcome){
      const t=args.task;
      if(!rudi||name!=="tasks_save"||t.id||t.assignee||t.lead||t.kind&&t.kind!=="work"||t.status==="Done")
        return {error:"Only new unassigned work can be linked to an activity outcome."};
      const prior=await primary().prepare("SELECT details->>'$.taskId' taskId FROM plan_activity history WHERE project=? "+
        "AND details->>'$.createdFor'=? AND EXISTS(SELECT 1 "+readAccess+" AND p.slug=history.project)")
        .bind(row.slug,args.activityOutcome,...readers).first();
      if(prior)return {error:"Outcome already has a task. Read it before updating.",taskId:prior.taskId};
      if(preview&&!await primary().prepare("SELECT 1 "+readAccess+" AND i.plan_uuid=? AND p.revision=? AND "+claimableOutcome)
        .bind(...readers,args.id,args.revision,...Array(3).fill(args.activityOutcome)).first())return unavailable;
    }
    if(external||changes.task?.restore||changes.task?.needs!==undefined||changes.task?.parentId!==undefined){
      const blocked=await refs.check(JSON.parse(document));
      if(blocked)return blocked;
    }
    let intake;
    if(rudi&&(create||name==="teams_member_save"&&!reuse&&changes.previous===undefined)){
      const team=JSON.parse(document).team.filter(m=>create||m.name===memberName);
      const choices=team.flatMap(m=>{
        const id=m.type==="human"?changes.supervisorProfileId:changes.managerProfileId;
        return id||changes.distinctProfile?[{name:m.name,profileId:id??null}]:[];
      });
      intake=await reviewIntake(primary(),email,team,choices);
      if(intake.error)return {error:intake.error};
      if(!create&&!intake.pending.length&&team[0]?.type==="agent"&&source==="Workspace MCP"){
        const matches=await checkSpecialist(primary(),email,team[0],intake.guards);
        if(matches.length&&!changes.distinctProfile)
          return {error:"Review existing specialists in teams_recommend. Reuse a verified profileId or confirm a distinct profile.",matches};
      }
      if(intake.pending.length)return {error:"Check directory_list for matching Team profiles. Reuse the verified ID or resolve the identity before saving.",matches:intake.pending};
    }
    if(encoder.encode(document).length>maxRow)return {error:"Initiative too large."};
    const details=change.lifecycle?statusEvent(change.lifecycle):create?{kind:"create"}:
      metadata?{kind:"edit",role:"owner"}:editSummary(row.document,document,"owner");
    if(args.activityOutcome)details.createdFor=args.activityOutcome;
    if(unit.statement){
      details.fields=[...(details.fields??[]),"Business unit"];
      details.changes=[...(details.changes??[]),changes.businessUnitId?"Assigned business unit":"Cleared business unit"];
    }
    let dependencies;
    if(preview&&refs){
      const report=taskReport(JSON.parse(document),new Date(),refs.read);
      const target=report.tasks.find(item=>item.id===taskId);
      if(target){
        const {needs,waitingFor,ready,prerequisites}=target;
        dependencies={needs,waitingFor,ready,...(prerequisites?{prerequisites:prerequisites.map(refs.publicRef)}:{})};
      }else dependencies={retired:true,ready:false};
    }
    if(preview&&outreach)return {preview:true,id:row.id,revision:row.revision,action:name,fields:change.fields,
      recordId:changes.prospectId??changes.prospect?.id??changes.sequence?.id};
    if(preview&&rudi&&!create&&!metadata){
      const checkpoint=structuralChange(JSON.parse(row.document),JSON.parse(document));
      if(checkpoint&&await currentVersion(primary(),email,row))details.checkpoint=checkpoint;
    }
    if(preview)return {preview:true,checkpoint:details.checkpoint,rename:change.rename,reusedProfiles:intake?.bindings,dependencies,...unit.preview,id:row?.id,revision:row?.revision,action:name,fields:details.fields,
      ...(name==="initiatives_section"||changes.sectionEdits?{sections:JSON.parse(document).sections}:{}),
      parentId:changes.task?.parentId,appendsComment:changes.task?.comment?true:undefined,
      changes:details.changes,name:JSON.parse(document).name,memberName,assignee:changes.task?.assignee};
    if((external||name==="tasks_document")&&row.document===document)
      return {id:row.id,revision:row.revision,taskId,...contentReceipt(change),unchanged:true};
    const db=primary(),revision=crypto.randomUUID(),stamp=new Date().toISOString();
    const statements=change.before??refs?.guards??intake?.guards??[];
    if(create){
      statements.push(db.prepare(`INSERT INTO projects(slug,client,revision,document,active,edited_by,edited_at)
        SELECT ?,'rudi-online',?,?,1,?,? WHERE 1${enrollment.sql}${proof.sql}${unit.sql} ON CONFLICT(slug) DO NOTHING`)
          .bind(slug,revision,document,sub,stamp,...enrollment.values,...proof.values,...unit.values),
        db.prepare(`INSERT INTO members(project,email,role,enabled)
          SELECT slug,?,'owner',1 FROM projects WHERE slug=? AND revision=? AND client='rudi-online'`)
          .bind(email,slug,revision),audit(db,slug,actor,"create",null));
    }else{
      // A Team write must never activate or invalidate a dangling sign-in
      // link, even if the link changed after the primary read.
      const guard=memberName?` AND NOT EXISTS (SELECT 1 FROM project_signin_links l
        WHERE l.project=p.slug AND NOT EXISTS (SELECT 1 FROM json_each(p.document,'$.team') t
          WHERE t.value->>'$.type'='human' AND t.value->>'$.name'=l.member))`:"";
      // Metadata actions must never replace the plan, even with a reserialized copy.
      const outcomeGuard=args.activityOutcome?" AND "+claimableOutcome
        :newTask?" AND NOT "+enrolled:"";
      const outcomeKeys=args.activityOutcome?Array(3).fill(args.activityOutcome):[];
      const content=metadata?"":"document=?,";
      const versions=!metadata&&rudi&&source==="Workspace MCP"?
        await checkpointBatch(db,email,row,document,revision,"Workspace MCP"):noCheckpoint;
      statements.push(db.prepare(`UPDATE projects SET ${content}revision=?,edited_by=?,edited_at=?
        WHERE revision=? AND slug=(SELECT p.slug `+access+guard+outcomeGuard+enrollmentGuard+(pinned?guardVersion:"")+" AND i.plan_uuid=?)"+proof.sql+unit.sql+versions.sql)
        .bind(...(metadata?[]:[document]),revision,sub,stamp,args.revision,email,...outcomeKeys,...(pinned?[expectedVersion]:[]),args.id,...proof.values,...unit.values,...versions.values));
      statements.push(...versions.statements);
    }
    if(rename)statements.push(change.after(revision));
    if(intake)statements.push(...intakeBindings(db,email,slug??row.slug,revision,intake.bindings));
    if(unit.statement)statements.push(unit.statement(db,slug??row.slug,revision));
    if(reuse)statements.push(...reuseStatements(db,{email,slug:row.slug,revision,
      profileId:reuse,member:changes.member}));
    const event=appendEvents(slug??row.slug,revision,[{key,details:{...details,source,action:name,taskId,...contentReceipt(change),fingerprint}}]);
    statements.push(db.prepare(event.sql).bind(...event.params));
    await db.batch(statements);
    const saved=await lookup();
    if(!saved)return unavailable;
    const confirmed=await receipt(saved);
    if(!confirmed||confirmed.error)return conflict;
    return {...confirmed,duplicate:confirmed.appliedRevision!==revision};
  }
  return {read,write};
}
