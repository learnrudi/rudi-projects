import {appendEvents,editSummary} from "../activity.mjs";
import {statusEvent} from "../initiative-status.mjs";
import {checksum,maxRow} from "../storage.mjs";
import {projectView} from "./reads.mjs";
import {prepareChange} from "./owner-changes.mjs";
import {prepareDocument} from "./portal-documents.mjs";

const encoder=new TextEncoder();
const hash=value=>checksum(encoder.encode(JSON.stringify(value)));
export const writerPin=env=>hash(["portal-writer-v1",env.MCP_PORTAL,env.MCP_GENERATION,env.MCP_AUD]);
export const portalWrites=["initiatives_create","initiatives_update","tasks_save","teams_member_save","documents_save"];
export const root="SELECT 1 FROM projects a JOIN members g ON g.project=a.slug WHERE a.slug=? AND a.client=? AND a.active=1 AND g.email=? AND g.enabled=1 AND g.role='owner'";
const conflict={error:"Revision or request conflict. Check the current owner revision and request ID."};
const unavailable={error:"Portal change unavailable. Verify selection, permissions and fields."};

// Both grants are part of the mutation itself, not just a preceding lookup.
const scope=` FROM projects p JOIN plan_ids i ON i.project=p.slug JOIN members m ON m.project=p.slug
  WHERE p.active=1 AND p.client=? AND m.email=? AND m.enabled=1 AND m.role='owner'
    AND EXISTS (${root})`;
const ownerLink=` AND NOT EXISTS (SELECT 1 FROM project_signin_links l WHERE l.project=p.slug AND NOT EXISTS
  (SELECT 1 FROM json_each(p.document,'$.team') t WHERE t.value->>'$.type'='human' AND t.value->>'$.name'=l.member))
  AND NOT EXISTS (SELECT 1 FROM viewer_access v WHERE v.project=p.slug AND v.member IS NOT NULL AND NOT EXISTS
  (SELECT 1 FROM json_each(p.document,'$.team') t WHERE t.value->>'$.type'='human' AND t.value->>'$.name'=v.member))`;

function queries(db,p,create,ref){
  const anchor=[p.slug,p.client,p.owner];
  const params=[p.client,p.owner,...anchor];
  const where=scope+(create?" AND p.slug=?":" AND i.plan_uuid=?");
  const lookup=()=>db.prepare("SELECT p.slug,i.plan_uuid AS id,p.revision,p.document,m.role"+where).bind(...params,ref).first();
  const save=(row,document,revision,stamp,subject,team)=>{
    if(create)return [
      db.prepare(`INSERT INTO projects(slug,client,revision,document,active,edited_by,edited_at)
        SELECT ?,?,?,?,1,?,? WHERE EXISTS (${root}) ON CONFLICT(slug) DO NOTHING`)
        .bind(ref,p.client,revision,document,subject,stamp,...anchor),
      db.prepare(`INSERT INTO members(project,email,role,enabled)
        SELECT slug,?,'owner',1 FROM projects WHERE slug=? AND client=? AND revision=?`)
        .bind(p.owner,ref,p.client,revision),
      db.prepare(`INSERT INTO edits(project,revision,actor,saved_at)
        SELECT slug,revision,edited_by,edited_at FROM projects WHERE slug=? AND client=? AND revision=?`)
        .bind(ref,p.client,revision)];
    return [db.prepare(`UPDATE projects SET document=?,revision=?,edited_by=?,edited_at=?
      WHERE revision=? AND slug=(SELECT p.slug ${where}${team?ownerLink:""})`)
      .bind(document,revision,subject,stamp,row.revision,...params,ref)];
  };
  const receipt=async(row,key,fingerprint)=>{
    if(!row)return;
    const prior=await db.prepare(`SELECT details,revision AS applied FROM plan_activity
      WHERE event_key=? AND project=? AND project IN (SELECT p.slug ${where})`).bind(key,row.slug,...params,ref).first();
    if(!prior)return;
    const event=JSON.parse(prior.details);
    if(event.fingerprint!==fingerprint)return conflict;
    return {id:row.id,revision:row.revision,appliedRevision:prior.applied,duplicate:true,
      taskId:event.taskId,documentId:event.documentId,digest:event.digest,bytes:event.bytes};
  };
  return {lookup,save,receipt};
}

async function prepare(ctx,row,name,args){
  if(args.profileId||Object.keys(args).some(k=>k.startsWith("businessUnit"))||!portalWrites.includes(name))return unavailable;
  if(name==="initiatives_create"&&args.type!=="project")return {error:"This portal supports private projects only."};
  if(name==="documents_save"){
    const view=projectView(row);
    if(!view?.library||args.taskId&&!view.schedule)return unavailable;
    try{return await prepareDocument(ctx.files,row,args)}
    catch{return {error:"Check file type, digest, task, document and Library limits. No change saved."}}
  }
  if(args.task?.assignee){
    const team=JSON.parse(row.document).team??[];
    if(args.task.assignee.split(",").some(n=>!team.some(m=>m.name===n.trim())))return unavailable;
  }
  const change=prepareChange(name,row,args);
  if(!row&&!change.error&&ctx.profile.review.workspace.branding){
    change.document=JSON.stringify({...JSON.parse(change.document),branding:ctx.profile.review.workspace.branding});
  }
  return change;
}

export async function writePortal(ctx,name,args){
  const {p,db,subject,authorize}=ctx;
  const {requestId,preview,...input}=args;
  const create=name==="initiatives_create";
  const key="portal:"+await hash([p.id,p.owner,requestId]);
  const fingerprint=await hash([name,input]);
  const ref=create?"mcp-"+key.slice(7,67):args.id;
  const {lookup,receipt,save}=queries(db,p,create,ref);
  const row=await lookup();
  const prior=await receipt(row,key,fingerprint);
  if(prior)return prior;
  if(!create&&!row)return unavailable;
  if(create?!!row:row.revision!==args.revision)return conflict;
  const change=await prepare(ctx,row,name,input);
  if(change.error)return change;
  const {document,taskId,documentId,digest,bytes,previousDigest,memberName,stage}=change;
  if(encoder.encode(document).length>maxRow)return {error:"Initiative too large."};
  const details=create?{kind:"create"}:change.lifecycle?statusEvent(change.lifecycle):editSummary(row.document,document,"owner");
  if(preview)return {preview:true,action:name,id:row?.id,revision:row?.revision,fields:details.fields,
    changes:details.changes,taskId,memberName,documentId:input.documentId,digest,bytes,previousDigest};
  const revision=crypto.randomUUID(),stamp=new Date().toISOString();
  const statements=save(row,document,revision,stamp,subject,!!memberName);
  const event=appendEvents(row?.slug??ref,revision,[{key,details:{...details,source:"Portal owner MCP",
    action:name,fingerprint,taskId,documentId,digest,bytes,previousDigest}}]);
  statements.push(db.prepare(event.sql).bind(...event.params));
  if(stage){
    if(!await authorize()||(await lookup())?.revision!==row.revision)return unavailable;
    await stage();
  }
  if(!await authorize())return unavailable;
  await db.batch(statements);
  const saved=await lookup();
  const confirmed=await receipt(saved,key,fingerprint);
  if(!confirmed||confirmed.error)return conflict;
  return {...confirmed,duplicate:confirmed.appliedRevision!==revision};
}
