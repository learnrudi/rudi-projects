import {flowPage,flowReport,flowChange,flowResult,operationContext,operationRoute} from "../src/workflows.mjs";
import {workflowTool} from "../src/workflow-tools.mjs";
import {requestProject} from "../src/request-project.mjs";
import {projectBatch,saveAttachment,readAttachment} from "./request-storage.mjs";
import {checksum,maxRow} from "./storage.mjs";
import {lifecycleColumn} from "./initiative-status.mjs";
import {proofGuard} from "./remote-mcp/owner-identity.mjs";

const encode=value=>new TextEncoder().encode(value);
const hash=value=>checksum(encode(JSON.stringify(value)));
const stale={error:"Operation or record changed. Read again before saving."};
const denied={error:"Operation unavailable."};
const scope=` FROM projects p JOIN members m ON m.project=p.slug AND m.enabled=1 AND m.role='owner'
  JOIN plan_ids i ON i.project=p.slug
  WHERE p.active=1 AND p.client='rudi-online' AND p.document->>'$.type'='role'
  AND NOT EXISTS (SELECT 1 FROM workspace_client_plans f WHERE f.project=p.slug AND f.client_id IS NOT NULL)
  AND m.email=?`;
const latest=` AND NOT EXISTS (SELECT 1 FROM operation_records n
 WHERE n.project=r.project AND n.record=r.record AND n.version>r.version)`;
const artifact=(slug,id,digest)=>"projects/"+slug+"/runs/"+id+"/"+digest;

async function withResults(bucket,slug,run){
  for(const step of run.steps){
    if(!step.digest)continue;
    const file=await bucket.get(artifact(slug,run.id,step.digest));
    if(!file||file.size>32000)throw Error("Missing result.");
    const bytes=await file.arrayBuffer();
    if(await checksum(bytes)!==step.digest)throw Error("Invalid result.");
    step.result=new TextDecoder().decode(bytes);
  }
  return run;
}

async function discover(db,actor,offset=0){
  const proof=proofGuard(actor);
  const {results}=await db.prepare(`WITH allowed AS (
    SELECT i.plan_uuid AS id,p.slug,p.document->>'$.name' AS name,${lifecycleColumn}
    ${scope}${proof.sql}
  )
  SELECT a.id,a.name,r.document,count(*) OVER() AS total FROM allowed a
  JOIN operation_records r ON r.project=a.slug
  WHERE coalesce(a.lifecycle,'Automatic') NOT IN ('Paused','Archived')
    AND r.kind='workflow'${latest}
  ORDER BY a.id,r.record LIMIT 20 OFFSET ?`).bind(actor.email,...proof.values,offset).all();
  const items=results.map(r=>operationRoute(r.id,r.name,JSON.parse(r.document)));
  return {offset,total:results[0]?.total??0,items};
}

async function page(db,plan,slug,name,kind,args){
  const offset=args.offset??0;
  const values=[slug,kind];
  let filter="";
  if(args.runId){
    filter+=" AND record=?";
    values.push(args.runId);
  }
  if(args.workflowId){
    filter+=kind==="workflow"?" AND record=?":" AND document->>'$.workflowId'=?";
    values.push(args.workflowId);
  }
  if(args.query){
    filter+=" AND instr(lower(document->>'$.input'),lower(?))>0";
    values.push(args.query);
  }
  const {results}=await db.prepare(`SELECT document,count(*) OVER() AS total FROM operation_records r
    WHERE project=? AND kind=?`+latest+filter+" ORDER BY rowid DESC LIMIT ? OFFSET ?")
    .bind(...values,name==="operations_work"?5:20,offset).all();
  return {offset,total:results[0]?.total??0,items:flowPage(plan,name,results.map(r=>JSON.parse(r.document)))};
}

async function lookup(db,project,kind,id){
  if(!id)return;
  const row=await db.prepare("SELECT document FROM operation_records WHERE project=? AND kind=? AND record=? ORDER BY version DESC LIMIT 1")
    .bind(project,kind,id).first();
  return row&&JSON.parse(row.document);
}

async function insertRecord(db,row,actor,proof,record,receipt,source){
  const {slug,revision}=row;
  const document=JSON.stringify(record);
  if(encode(document).length>maxRow)return {error:"Run history too large."};
  const linked=source? " AND EXISTS (SELECT 1 FROM operation_records r WHERE r.project=p.slug AND r.record=? AND r.version=?"+latest+")":"";
  const reviewer=receipt.reviewer?" AND EXISTS (SELECT 1 FROM project_signin_links l WHERE l.project=p.slug AND l.email=m.email AND l.member=?)":"";
  const sql=`INSERT INTO operation_records(project,record,kind,version,document,actor,request_key,fingerprint,action)
    SELECT p.slug,?,?,?,?,?,?,?,? `+scope+` AND p.slug=? AND p.revision=? `+proof.sql+linked+reviewer+
    " ON CONFLICT DO NOTHING RETURNING record";
  const stmt=db.prepare(sql).bind(record.id,receipt.kind,record.version,document,actor.sub,
    receipt.key,receipt.fingerprint,receipt.name,actor.email,slug,revision,...proof.values,...(source??[]),...(receipt.reviewer?[receipt.reviewer]:[]));
  if(receipt.create)return projectBatch(db,actor,stmt,record,receipt);
  const saved=await stmt.first();
  return saved?null:stale;
}

function validBrowserRequest(spec,args){
  const fields=spec.inputSchema.properties;
  if(!args||typeof args!=="object"||Array.isArray(args))return false;
  if(!spec.inputSchema.required.every(key=>key==="id"||Object.hasOwn(args,key)))return false;
  return Object.entries(args).every(([key,value])=>{
    if(!Object.hasOwn(fields,key)||key==="id")return false;
    if(fields[key].type==="integer")return Number.isSafeInteger(value)&&value>=fields[key].minimum;
    if(fields[key].type==="object")return value&&typeof value==="object"&&!Array.isArray(value);
    return typeof value==="string";
  });
}

// Owner edits are scoped to the active operation. Each record advances independently.
// Never project run inputs, artifacts or detailed member instructions to shared views.
export async function operationRequest(env,actor,name,args,browserSlug){
  const spec=workflowTool(name);
  if(!spec)return denied;
  if(browserSlug&&!validBrowserRequest(spec,args))return {error:"Check the workflow request."};
  const db=env.DB.withSession("first-primary"),proof=proofGuard(actor);
  if(name==="operations_discover")return browserSlug?denied:discover(db,actor,args.offset);
  const by=browserSlug?" AND p.slug=?":" AND i.plan_uuid=?";
  const find=()=>db.prepare(`SELECT p.slug,p.revision,i.plan_uuid AS id,p.document,${lifecycleColumn},
    (SELECT member FROM project_signin_links l WHERE l.project=p.slug AND l.email=m.email) AS person`+scope+by+proof.sql)
    .bind(actor.email,browserSlug??args.id,...proof.values).first();
  const row=await find();
  if(!row)return denied;
  const {slug,revision,id}=row,plan=JSON.parse(row.document);
  const kind=name.startsWith("workflows_")?"workflow":"run";
  const held=row.lifecycle==="Paused"||row.lifecycle==="Archived";
  const review=browserSlug&&["review","decline"].includes(args.action);
  const answer=async data=>{
    const current=await find();
    if(current?.revision!==revision||review&&current.person!==row.person)return stale;
    return {id,revision,operationStatus:held?row.lifecycle:"Active",...data};
  };
  if(name==="operations_context")return answer(operationContext(plan));
  if(name==="workflows_list"||name==="runs_list"||name==="operations_work")return answer(await page(db,plan,slug,name,kind,args));
  const start=name==="runs_start";
  const prior=await lookup(db,slug,start?"workflow":kind,args.runId??args.workflowId);
  if(name==="runs_read"){
    if(!prior)return denied;
    if(args.fileStep){
      const file=prior.steps.find(step=>step.key===args.fileStep)?.file;
      if(!file)return denied;
      return answer({file:await readAttachment(env.FILES,slug,prior.id,file)});
    }
    return answer({run:flowReport(plan,await withResults(env.FILES,slug,prior))});
  }
  if(held)return {error:"This Operation is paused or archived."};
  if(!/^[a-zA-Z0-9_-]{8,80}$/.test(args.requestId??""))return {error:"Supply a unique request ID."};
  const key=await hash([actor.email,args.requestId]);
  const fingerprint=await hash([name,args]);
  if(review&&(!row.person||row.person!==prior?.steps.find(s=>s.key===args.stepKey)?.assignee))
    return {error:"Link your sign-in to the assigned reviewer in Workspace Settings."};
  // In a separately enrolled store a receipt must still describe the current
  // output and, for starts, the selected definition. Never repeat an old write.
  const enrolled=!!env.ORGANIZATION;
  if(enrolled&&(args.revision!==revision||start&&prior?.version!==args.version))return stale;
  const replay=await db.prepare("SELECT fingerprint,record,version,(1"+(enrolled?latest:"")+
    ") AS current_record FROM operation_records r WHERE project=? AND request_key=?").bind(slug,key).first();
  if(replay){
    if(!replay.current_record||replay.fingerprint!==fingerprint)return stale;
    return answer({duplicate:true,recordId:replay.record,appliedVersion:replay.version});
  }
  if(args.revision!==revision)return stale;
  let record;
  try{record=flowChange(plan,name,args,prior,!!review)}
  catch(error){return {error:error instanceof TypeError?"Check workflow fields.":error.message}}
  // A routine edit from the workflow builder has no schedule fields. Retain
  // the owner's reviewed timing requirement without activating a schedule.
  if(name==="workflows_save"&&prior?.timing)record.timing={...prior.timing,enabled:false};
  let create;
  if(name==="runs_update"&&args.action==="promote"){
    if(env.sample)return denied;
    record.project.slug="w-"+await hash(["request",slug,record.id]);
    const copy=await withResults(env.FILES,slug,structuredClone(record));
    create=requestProject(plan,copy,slug,true);
  }
  if(args.preview)return answer({preview:true,...flowResult(plan,name,record)});
  const step=record.steps.find(s=>s.key===args.stepKey);
  if(step?.result){
    if(step.file)step.file=await saveAttachment(env.FILES,slug,record.id,step.file);
    const bytes=encode(step.result);
    step.digest=await checksum(bytes);
    await env.FILES.put(artifact(slug,record.id,step.digest),bytes);
    delete step.result;
  }
  const conflict=await insertRecord(db,row,actor,proof,record,{kind,key,fingerprint,name,create,sourceSlug:slug,files:env.FILES,reviewer:review?row.person:null},
    prior?[prior.id,prior.version]:null);
  if(conflict)return conflict;
  if(create){
    const made=await db.prepare("SELECT i.plan_uuid AS id FROM plan_ids i JOIN members m ON m.project=i.project WHERE m.enabled=1 AND m.role='owner' AND m.email=? AND i.project=?")
      .bind(actor.email,record.project.slug).first();
    if(!made)return stale;
    record.project.id=made.id;
  }
  return answer({recordId:record.id,appliedVersion:record.version,...flowResult(plan,name,record)});
}
