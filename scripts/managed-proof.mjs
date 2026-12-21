// Only the isolated PG17 proof harness creates this data. Administrative test
// steps use stdin, never a browser route. Session cookies go to the test pipe.
import {join} from "node:path";
import {pathToFileURL} from "node:url";
import {readFileSync} from "node:fs";
import {createInterface} from "node:readline";
import {cloudApi,managedTasks} from "../src/managed-host.mjs";

const root=process.argv[2];
const internal=process.argv[3]==="--internal";
const gateway=process.argv[3]==="--gateway";
const teamPermissions=gateway||internal||process.argv[3]==="--team";
const packaged=internal?await import(pathToFileURL(join(process.argv[4],"index.mjs")).href):null;
const compiled=internal?await cloudApi(root,true):null;
const api=join(root,"apps/api");
const load=file=>import(pathToFileURL(join(api,file)).href);
const {runReadDatabase}=await load("scripts/revops-read-proof-database.mjs");
const {uiContext}=await load("postgres/approval-ui/context.mjs");
const {actors,workspace,tenant,id}=await load("postgres/permission-pilot/fixtures.mjs");
const {projectRoutes}=await load(internal?"dist/project-work/routes.js":"src/project-work/routes.ts");
const {clientProject}=await load("src/project-work/model.ts");
const scope={tenantId:tenant,workspaceId:workspace,projectId:id(880)};
const names={owner:"Robin Bell",editor:"Alex Hill",viewer:"Maya Park",partner:"External reviewer"};
const ids={owner:actors.hoff,editor:actors.john,viewer:actors.mike,partner:actors.morgan};
const members=Object.entries(ids).map(([key,value])=>({id:value,name:names[key],role:key==="partner"?"viewer":key}));
const task={id:id(881),title:"Launch checklist",state:"planned",description:"Keep this description",
  ownerId:ids.owner,start:"2027-02-08",due:"2027-02-17",parentId:null,clientVisible:true};
const child={...task,id:id(882),title:"Review the brief",parentId:task.id,result:"Keep this result",description:"Check the draft."};
const project={id:scope.projectId,name:"Spring launch",summary:"",instructions:"",revision:1,
  start:null,due:null,updatedAt:new Date().toISOString(),members,tasks:[task,child,
    {...task,id:id(883),ownerId:null,start:null,due:null,title:"Unscheduled review"},
    {...task,id:id(884),title:"Restricted item",clientVisible:false}],
  messages:[{id:id(885),taskId:child.id,authorId:ids.owner,authorName:names.owner,
    body:"Internal draft only",at:"2026-12-01T00:00:00.000Z",clientVisible:false}],files:[]};
const keys=["title","description","state","start","due"];
const actions=["resource.read","task.update","task.comment.read","task.comment.post","task.reassign"];
const tabs={overview:"view",team:"edit",gantt:"edit",tasks:"edit",deliverables:"hidden",library:"hidden",analytics:"hidden"};
const output=data=>process.stdout.write(JSON.stringify(data)+"\n");

// Fictional provisioning for the explicit Team store. No test-only policy
// table participates in Team reads, Cloud decisions or project writes.
async function seedTeam(pool){
  const audience={},grants={};
  for(const m of members){
    const internal=m.id!==ids.partner;
    const editor=m.role!=="viewer";
    const limits={overview:"view",team:!internal?"hidden":m.role==="owner"?"edit":"view",
      tasks:editor?"edit":"view",gantt:!internal?"hidden":editor?"edit":"view",
      deliverables:internal?"view":"hidden",analytics:internal?"view":"hidden",library:internal?"view":"hidden"};
    const tasks=project.tasks.filter(t=>t.clientVisible||m.id===ids.owner).map(t=>t.id);
    audience[m.id]={role:m.role,internal,limits,tasks,deliverable:[id(891)],report:[id(892)],file:[id(895)]};
    grants[m.id]={tabs:limits,edit:editor,comments:!internal?"none":editor?"post":"read",until:null};
  }
  await pool.query(`insert into workspace_work.project_team_access
    (tenant_id,workspace_id,project_id,owner_id,revision,audience,grants) values($1,$2,$3,$4,3,$5,$6)`,
    [tenant,workspace,project.id,ids.owner,audience,grants]);
}
async function rows(db,context){
  if(context.kind==="report")return [{...context,id:id(892),settings:"Weekly progress"}];
  if(context.kind==="deliverable")return [{...context,id:id(891),title:"Launch brief",body:"Review on Friday"},
    {...context,id:id(893),title:"Hidden draft",body:"Not approved"}];
  return [];
}

async function seed(pool){
  const schema=gateway?join(process.argv[5]??root,"apps/api/migrations/0047_project_team_storage.sql"):
    new URL("./team-permissions.sql",import.meta.url);
  await pool.query(`begin;set local role rudi_managed_ai_owner;
    ${readFileSync(join(api,"postgres/project-work/schema.sql"),"utf8")};
    ${teamPermissions?readFileSync(schema,"utf8"):`create table workspace_work.proof_policy(tenant_id uuid,workspace_id uuid,project_id uuid,
      actor_id uuid,task_id uuid,policy jsonb,primary key(tenant_id,workspace_id,project_id,actor_id,task_id));`}
    commit`);
  if(teamPermissions){
    project.sections=[{id:id(899),name:"Launch preparation"}];
    project.tasks[0].sectionId=project.tasks[1].sectionId=project.sections[0].id;
    project.tasks.push({...child,id:id(894),title:"Child of restricted item",parentId:id(884)});
    const file={at:"2027-02-01T00:00:00.000Z",addedBy:ids.owner,clientVisible:false,
      url:"https://example.org/private",taskId:child.id};
    project.files=[{...file,id:id(895),name:"Brief.pdf"},{...file,id:id(896),name:"Restricted.pdf"}];
  }
  await pool.query("insert into workspace_work.projects(tenant_id,workspace_id,id,owner_id,document) values ($1,$2,$3,$4,$5)",
    [tenant,workspace,project.id,ids.owner,project]);
  if(teamPermissions)return seedTeam(pool);
  for(const member of members)for(const t of project.tasks){
    const partner=member.id===ids.partner;
    const policy={scope,actorId:member.id,taskId:t.id,internal:!partner,revision:3,
      visible:t.id!==id(884)||member.id===ids.owner,
      limits:partner?{...tabs,team:"hidden",gantt:"hidden"}:tabs,actions,
      readable:partner?["title","state"]:keys,writable:keys,
      targets:members.map(m=>({scope,taskId:t.id,kind:"human",id:m.id,active:true,taskVisible:t.id!==id(884)}))};
    await pool.query("insert into workspace_work.proof_policy values($1,$2,$3,$4,$5,$6)",
      [tenant,workspace,project.id,member.id,t.id,policy]);
  }
}
async function loadCollaboration(db,{scope:s,actorId,taskId}){
  const result=await db.query(`select policy from workspace_work.proof_policy
    where tenant_id=$1 and workspace_id=$2 and project_id=$3 and actor_id=$4 and task_id=$5 for share`,
    [s.tenantId,s.workspaceId,s.projectId,actorId,taskId]);
  return result.rows[0]?.policy??null;
}
async function control(pool,q){
  if(q.op==="failTeamHistory"&&teamPermissions){
    // Fail only the next attempted revision at the final insert. This temporary
    // database is discarded at the end of the suite.
    await pool.query("alter table workspace_work.project_team_history add constraint proof_failure check(revision<=10)");
    return true;
  }
  if(q.op==="teamAudit"&&teamPermissions){
    return (await pool.query("select revision,project_revision,actor_id,member_id,action,decision_id from workspace_work.project_team_history order by revision")).rows;
  }
  if(q.op==="inspect"){
    const {document,receipts}=(await pool.query("select document,receipts from workspace_work.projects where id=$1",[project.id])).rows[0];
    const audit=(await pool.query("select principal_id,metadata from managed_ai.audit_events where object_id=$1 and action='project.updated'",[project.id])).rows;
    return {document,receiptCount:receipts.length,audit,reviewed:clientProject(document,["tasks","messages"])};
  }
  if(q.op==="revoke"){
    await pool.query("update managed_ai.workspace_memberships set active=false,revoked_at=clock_timestamp() where workspace_id=$1 and principal_id=$2",[workspace,ids.editor]);
    return true;
  }
  if(q.op==="limitGantt"){
    const result=await pool.query("update workspace_work.proof_policy set policy=jsonb_set(policy,'{limits,gantt}',$1::jsonb) where actor_id=$2 and task_id=$3",
      [JSON.stringify(q.level),ids.editor,child.id]);
    return result.rowCount===1;
  }
  if(q.op==="restoreScope")return control(pool,{op:"policy",patch:{scope}});
  if(q.op==="policy"){
    const patch={...q.patch};
    if(q.grant!==undefined)patch.delegation={scope,ownerId:ids.owner,editorId:ids.editor,
      active:q.grant===true,expiresAt:Date.now()+(q.expired?-1000:600000)};
    const result=await pool.query("update workspace_work.proof_policy set policy=policy||$1::jsonb where actor_id=$2 and task_id=$3",
      [patch,ids[q.actor??"editor"],child.id]);
    return result.rowCount===1;
  }
  throw Error("Unknown proof step");
}

await runReadDatabase(async runtime=>{
  const pilot=gateway?await (await load("postgres/project-work/internal-browser.mjs")).gatewayProof(runtime,scope,process.argv[4]):null;
  let host;
  const c=await uiContext(runtime,options=>{
    if(pilot){
      const app=pilot.build(options);
      host=Promise.resolve(app);
      return app;
    }
    const recordDecision=async (event,context)=>{
      if(!Object.values(ids).includes(context.requestedBy)||context.scope.projectId!==project.id||
        !event.correlationId||!event.actor.id)throw Error("Missing decision evidence");
    };
    host=internal?Promise.resolve(packaged.createInternalProjects(compiled,options,{...scope,recordDecision,rows})):
      managedTasks(root,options,{...scope,...(teamPermissions?{teamPermissions,rows}:{loadCollaboration}),recordDecision});
    const routes=teamPermissions&&host.then(editor=>projectRoutes(options,internal?editor.projectWork:{
      workspaces:[{workspaceId:workspace,creators:[]}],
      loadCollaboration:editor.collaboration(async event=>{
        if(!event.correlationId||!event.actor.id)throw Error("Missing Cloud decision evidence");
      })
    }));
    return {fetch:async request=>{
      const editor=await host;
      if(routes&&new URL(request.url).pathname===editor.path.replace("/task-editor",""))
        return (await routes).fetch(request);
      return editor.fetch(request);
    }};
  });
  try{
    await seed(c.authority);
    if(pilot)await pilot.seed();
    const {path}=await host;
    if(process.stdout.isTTY)throw Error("Use the browser test driver.");
    const sessions=Object.fromEntries(Object.entries(ids).map(([key,value])=>[key,
      c.cookies[Object.keys(actors).find(k=>actors[k]===value)].slice("rudi_session=".length)]));
    output({url:c.origin+path,sessions,ids,project:project.id,task:task.id,child:child.id,empty:id(883),hidden:id(884),gateway});
    for await(const line of createInterface({input:process.stdin})){
      const q=JSON.parse(line);
      output(pilot&&q.op==="decisions"?await pilot.evidence():await control(c.authority,q));
    }
  }finally{await c.close()}
});
