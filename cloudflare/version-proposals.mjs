import {guarded,header,versionAccess,versionsInstalled,latest,metadata} from "./version-index.mjs";
import {versionSnapshot} from "../src/initiative-versions.mjs";

// Only the latest unresolved suggestion for this exact revision and version
// can be accepted. Edits supersede it without rewriting the activity record.
export function suggestion(row){
  if(!row.suggestion)return;
  const {label,reason,head}=JSON.parse(row.suggestion);
  if(head!==row.head)return;
  return {id:row.meta,label,reason,number:row.head+(row.checkpoint===row.revision?0:1),
    rename:row.checkpoint===row.revision};
}

const conflict={error:"Version changed or a suggestion is pending. Reopen version history before proposing again."};

// An MCP client may suggest a milestone, never approve it. Reuse the normal
// scoped request fingerprint and verify identity again in the write itself.
export async function proposeMilestone(db,actor,row,args,receipt,proof){
  if(!await versionsInstalled(db))return {error:"Version history unavailable."};
  const {slug}=row;
  const current=await db.prepare(header+" FROM projects WHERE "+versionAccess+proof.sql)
    .bind(slug,actor.email,...proof.values).first();
  if(!current||current.revision!==args.revision||
    (current.head===current.trash?0:current.head)!==args.expectedVersion||suggestion(current))return conflict;
  const {label,reason,preview}=args;
  const number=current.head+(current.checkpoint===current.revision?0:1);
  const info={number,label,reason,rename:number===current.head};
  if(preview)return {preview:true,...info};
  const details=JSON.stringify({kind:"version",action:"suggest",head:current.head,
    ...info,fingerprint:receipt.fingerprint});
  const saved=await db.prepare(`INSERT INTO plan_activity(project,event_key,revision,saved_at,details)
    SELECT slug,?,revision,?,? FROM projects WHERE ${guarded}${proof.sql} RETURNING id`)
    .bind(receipt.key,new Date().toISOString(),details,slug,actor.email,current.revision,
      current.head,current.meta,...proof.values).first();
  if(!saved)return conflict;
  return {id:row.id,revision:current.revision,proposed:true,proposalId:saved.id,...info};
}

// Approval names the existing checkpoint when the plan is unchanged. If
// Current has moved since its last version, approval captures it exactly once.
export async function decideMilestone(ctx,input,row){
  const item=suggestion(row);
  if(!item||item.id!==input.proposalId)return {status:409};
  const {db,slug,actor,revision,head,meta,time}=ctx;
  const approve=input.action==="approve";
  const action=approve?(item.rename?"name":"approve"):"decline";
  const key="version-meta:"+action+":"+crypto.randomUUID();
  const details=JSON.stringify({kind:"version",action,proposalId:item.id,number:item.number,
    ...(approve?{label:input.label,reason:input.reason}:{})});
  const decision=db.prepare(`INSERT INTO plan_activity(project,event_key,revision,saved_at,details)
    SELECT slug,?,revision,?,? FROM projects WHERE ${guarded} RETURNING id`)
    .bind(key,time,details,slug,actor.email,revision,head,meta);
  const statements=[decision];
  if(approve&&!item.rename){
    const snapshot=versionSnapshot(JSON.parse(row.document));
    statements.push(db.prepare(`INSERT INTO initiative_version_records
      (project,number,revision,label,reason,actor,saved_at,snapshot)
      SELECT slug,?,revision,?,?,?,?,? FROM projects WHERE ${versionAccess}
        AND revision=? AND ${latest}=? AND ${metadata}=(SELECT id FROM plan_activity
          WHERE project=projects.slug AND event_key=?)`)
      .bind(item.number,input.label,input.reason,actor.sub,time,JSON.stringify(snapshot),
        slug,actor.email,revision,head,key));
  }
  const [result]=await db.batch(statements);
  return result.results.length?{status:200,data:approve?{version:item.number}:{declined:true}}:{status:409};
}
