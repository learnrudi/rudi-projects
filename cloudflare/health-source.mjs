// This optional entry point wraps the exact, independently reviewed web module.
// The public request cannot choose the sink, signed identity or operation.
import {workspaceAction} from "./workspace.mjs";
import {whileAvailable} from "./recovery-gate.mjs";
import {digest} from "./health-delivery.mjs";
import {category,rejection} from "./diagnostics.mjs";
import {failure,opaqueHex,probe} from "./monitor-events.mjs";



const reference=()=>crypto.randomUUID().replaceAll("-","");

function scope(env){
  return env.CLIENT==="rudi"&&env.HOST==="rudi-projects.learnrudi.com"&&
    env.WORKSPACE_DOMAIN==="learnrudi.com"&&env.WORKSPACE_AUD&&env.ACCESS_AUD!==env.WORKSPACE_AUD&&
    !Object.keys(env).some(name=>name.startsWith("STAGE_"));
}

function strip(env){
  const {HEALTH_SINK,HEALTH_VERSION,...app}=env;
  return app;
}

function diagnostic(request,response,started,release){
  const status=response.status,id=response.headers.get("X-Workspace-Reference");
  if(!opaqueHex(id,32)||status<400||status>599)return;
  return {event:failure,service:"workspace",route:category(request),status,reference:id,release,
    time:started,durationMs:Math.max(0,Date.now()-started),kind:status>=500?"unavailable":rejection(status)};
}

export function webProducer(app,release){
  return {
    scheduled(event,env,ctx){return app.scheduled(event,strip(env),ctx)},
    async fetch(request,env,ctx){
      const started=Date.now();
      const response=await app.fetch(request,strip(env),ctx);
      try{
        const row=scope(env)&&diagnostic(request,response,started,release);
        if(row)ctx.waitUntil(Promise.resolve(env.HEALTH_SINK.record(env.HEALTH_VERSION.id,row)).catch(()=>{}));
      }catch{ /* A failed capture must never change the application response. */ }
      return response;
    }
  };
}

// Fixed, private RPC only. No assertion, credentials, user session or grant.
// Every table in the reviewed non-dashboard viewer query is shadowed by
// statement-local fixture rows. No other statement can reach the D1 binding.
const viewer="synthetic@example.invalid",sample="w-"+"1".repeat(64);
const reviewedList="b5a3397624de435c94cf8acb28babdbc49dba50ea72192abe5196b6034d038cd";
const fixture=`WITH projects(slug,client,edited_at,document,active) AS
  (VALUES(?, 'rudi-online','2026-01-01',?,1)),
  members(project,email,role,enabled) AS (VALUES(?,?,'viewer',1)),
  organization_accounts(organization,email,enabled) AS (VALUES('rudi',?,1)),
  project_tab_access(project,email,tabs) AS (SELECT NULL,NULL,NULL WHERE 0),
  original_tab_layouts(project,layout) AS (SELECT NULL,NULL WHERE 0)
`;
const document=JSON.stringify({type:"project",name:"Synthetic health check",month:"2026-01",
  team:[],tasks:[{name:"Read fixture",status:"Done"},
    {name:"Withdrawn fixture",status:"Planned",retired:{by:"Test",reason:"Out of scope",at:"2026-01-01T00:00:00.000Z"}}]});

function syntheticDB(db){
  return {prepare(sql){
    return {bind(email,originals){
      return {async all(){
        if(email!==viewer||originals!==0||await digest(sql)!==reviewedList)
          throw Error("Review synthetic query");
        return db.prepare(fixture+sql).bind(sample,document,sample,viewer,viewer,viewer,0).all();
      }};
    }};
  }};
}

export function healthyList({status,data}){
  const plan=data?.plans?.[0];
  return status===200&&data?.email===viewer&&data.creator===false&&data.workspaces===undefined&&
    Array.isArray(data.plans)&&data.plans.length===1&&plan?.slug===sample&&plan.role==="viewer"&&
    plan.name==="Synthetic health check"&&plan.total===1&&plan.done===1;
}

export async function syntheticRead(env,release){
  if(!scope(env)||!env.DB||!env.FILES||!env.HEALTH_VERSION?.id)return null;
  const version=env.HEALTH_VERSION.id;
  const result={version,release};
  const observation={release,service:"workspace",route:"workspace-api",reference:reference()};
  try{
    const value=await whileAvailable(env,async()=>{
      const schema=await env.DB.prepare(`SELECT COUNT(*) AS n FROM sqlite_schema
        WHERE type='table' AND name IN ('projects','members','organization_accounts')`).first();
      if(schema?.n!==3)throw Error("Incomplete schema");
      return workspaceAction({CLIENT:"rudi",DB:syntheticDB(env.DB),WORKSPACE_DOMAIN:"example.invalid",
        WORKSPACE_OWNER:"owner@example.invalid"},{email:viewer},{action:"list"});
    });
    if(!healthyList(value))return null;
    return {...result,row:{...observation,event:probe,time:Date.now(),status:200}};
  }catch{
    return {...result,row:{...observation,event:failure,time:Date.now(),status:503,kind:"unavailable"}};
  }
}
