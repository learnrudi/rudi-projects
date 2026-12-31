import {readD1SchemaStatus} from "./schema-upgrades.mjs";
import {checksum} from "./storage.mjs";

// Immutable snapshots keep their original names. Only the authorized owner
// can append a display name or move the boundary of the recoverable trash.
export const versionAccess=`slug=? AND client='rudi-online' AND active=1 AND EXISTS
  (SELECT 1 FROM members m JOIN organization_accounts a ON a.email=m.email AND a.organization='rudi'
    WHERE m.project=projects.slug AND m.role='owner' AND m.enabled=1 AND a.enabled=1 AND m.email=?)
  AND NOT EXISTS (SELECT 1 FROM workspace_client_plans c WHERE c.project=projects.slug AND c.client_id IS NOT NULL)
  AND NOT EXISTS (SELECT 1 FROM sqlite_schema WHERE name='client_workspace_identity' COLLATE NOCASE)`;
export const latest="coalesce((SELECT max(number) FROM initiative_version_records WHERE project=projects.slug),0)";
export const metadata=`coalesce((SELECT max(id) FROM plan_activity
  WHERE project=projects.slug AND event_key GLOB 'version-meta:*'),0)`;
export const guarded=versionAccess+" AND revision=? AND "+latest+"=? AND "+metadata+"=?";
export const versionName=`coalesce((SELECT a.details->>'$.label' FROM plan_activity a
  WHERE a.project=v.project AND a.event_key GLOB 'version-meta:name:*'
    AND a.details->>'$.number'=v.number ORDER BY a.id DESC LIMIT 1),v.label)`;
export const trashThrough=alias=>`coalesce((SELECT a.details->>'$.number' FROM plan_activity a
  WHERE a.project=${alias}.slug AND a.event_key GLOB 'version-meta:trash:*' ORDER BY a.id DESC LIMIT 1),0)`;
export const header=`SELECT revision,edited_at,edited_by,${latest} AS head,${metadata} AS meta,${trashThrough("projects")} AS trash,
  (SELECT a.details FROM plan_activity a WHERE a.project=projects.slug AND a.revision=projects.revision
    AND a.id=${metadata} AND a.event_key GLOB 'version-meta:suggest:*') AS suggestion,
  (SELECT revision FROM initiative_version_records WHERE project=projects.slug ORDER BY number DESC LIMIT 1) AS checkpoint`;
export const versionReason=`coalesce((SELECT a.details->>'$.reason' FROM plan_activity a
  WHERE a.project=v.project AND a.event_key GLOB 'version-meta:name:*'
    AND a.details->>'$.number'=v.number AND a.details->>'$.reason' IS NOT NULL
  ORDER BY a.id DESC LIMIT 1),v.reason)`;
export const catalog=`SELECT ${versionReason} AS reason,v.number,${versionName} AS label,v.saved_at,v.revision,v.actor=? AS mine,
  EXISTS(SELECT 1 FROM plan_activity a WHERE a.project=v.project AND a.event_key GLOB 'version-meta:name:*'
    AND a.details->>'$.number'=v.number) AS renamed,
  (SELECT a.details->>'$.source' FROM plan_activity a WHERE a.project=v.project
    AND a.event_key='version:'||v.number) AS source,
  (SELECT a.details->>'$.restore' FROM plan_activity a WHERE a.project=v.project
    AND a.event_key='version:'||v.number) AS restored
  FROM initiative_version_records v WHERE v.project IN (SELECT slug FROM projects WHERE ${versionAccess})
  ORDER BY v.number DESC`;

// A historical page only receives an opaque history precondition. It cannot
// use the live editor's write token or recover the current plan from its HTML.
export async function versionTicket(slug,row){
  const key=JSON.stringify([slug,row.revision,row.head,row.meta]);
  return "versions-"+await checksum(new TextEncoder().encode(key));
}

export async function menuData(slug,actor,row,records){
  const rows=records.filter(v=>v.number>row.trash).map(({number,label,saved_at,revision,mine,renamed,restored,reason,source})=>({
    number,label,saved_at,mine:!!mine,current:revision===row.revision&&row.head===number,
    automatic:!!source||number===1&&reason==="Before the first structural change.",
    agent:source==="Workspace MCP",
    named:!!renamed||!source&&!restored&&reason!=="Before the first structural change."&&reason!=="Automatic checkpoint before a reviewed restore."
  }));
  const live={number:0,current:true,saved_at:row.edited_at,mine:row.edited_by===actor.sub};
  if(!rows[0]?.current)rows.unshift(live);
  return {rows,head:row.head,trash:row.trash,stamp:await versionTicket(slug,row)};
}

export async function editCatalog(ctx,input){
  const {db,slug,actor,revision,head,meta,trash,time,checkpoint}=ctx;
  const number=input.from,rename=input.action==="rename";
  const recover=input.action==="recover";
  if(recover?number!==0||!trash:!number||number>head||number<=trash)return {status:404};
  if(!rename&&!recover&&number===head&&checkpoint===revision)return {status:409};
  const action=rename?"name":"trash";
  const details=JSON.stringify({kind:"version",action,number,label:rename?input.label.trim():undefined});
  const event="version-meta:"+action+":"+crypto.randomUUID();
  const row=await db.prepare(`INSERT INTO plan_activity(project,event_key,revision,saved_at,details)
    SELECT slug,?,revision,?,? FROM projects WHERE ${guarded} RETURNING id`)
    .bind(event,time,details,slug,actor.email,revision,head,meta).first();
  return {status:row?200:409,data:{number}};
}

export async function versionsInstalled(db){
  const state=await readD1SchemaStatus(db,"rudi","rudi-online");
  return state.ready&&state.version>=3;
}
