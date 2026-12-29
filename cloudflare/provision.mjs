import {readFileSync} from "node:fs";
import {pilot} from "./account.mjs";
import {decompose,checksum} from "./storage.mjs";
import {projectsExample} from "../scripts/projects-example.mjs";

export function coversHost(app,host){
  const names=[app.domain,...(app.self_hosted_domains??[]),...(app.destinations??[]).map(d=>d.uri)];
  return names.some(value=>{
    if(!value)return false;
    const domain=value.toLowerCase().replace(/^https?:\/\//,"").split(/[/:]/)[0];
    return domain===host||domain.startsWith("*")&&host.endsWith(domain.slice(1));
  });
}

// The scripts catalog reports the latest upload, even when that version has
// zero traffic. Only the deployment and its exact version identify live code.
export async function deployedVersion(api,target=pilot){
  const root="/workers/scripts/"+target.worker;
  const versions=(await api(root+"/deployments?per_page=100")).deployments?.[0]?.versions;
  if(versions?.length!==1||!versions[0].version_id||(versions[0].percentage??100)!==100)
    throw Error("Expected one live Worker version");
  return versions[0].version_id;
}

export async function deployedWorker(api,target){
  const id=await deployedVersion(api,target);
  const version=await api("/workers/scripts/"+target.worker+"/versions/"+id);
  if(version.id!==id||!version.resources?.script?.etag)throw Error("Missing live Worker metadata");
  return {id,tag:version.resources.script.etag,bindings:version.resources.bindings};
}

export async function inspect({api,account,target=pilot},{state},editorApp,portalGuestApp){
  const [zones,db,buckets,workers,domains]=await Promise.all([
    api("/zones?account.id="+account+"&name="+target.zone),
    api("/d1/database?per_page=100"),api("/r2/buckets"),api("/workers/scripts"),api("/workers/domains")
  ]);
  const zone=zones.find(z=>z.name===target.zone&&z.status==="active"&&z.account.id===account);
  if(!zone)throw Error("RUDI must own the active zone");
  // A missing journal must not turn an older organization into a second deployment.
  const legacy=target.client+"-projects";
  if(target.worker===target.client+"-workspace"&&!state.db&&
    (workers.some(w=>w.id===legacy)||db.some(d=>d.name===legacy+"-db")||
      buckets.buckets.some(b=>b.name===legacy+"-files")||domains.some(d=>d.service===legacy)))
    throw Error("Existing Projects resources found. Check the original launch receipt.");
  const database=db.find(item=>item.name===target.database);
  const bucket=buckets.buckets.find(item=>item.name===target.bucket);
  const worker=workers.find(item=>item.id===target.worker);
  const domain=domains.find(item=>item.hostname===target.host);
  if(database?.uuid!==state.db||bucket?.creation_date!==state.bucketCreated||Boolean(bucket)!==Boolean(state.bucketCreated))
    throw Error("D1 or R2 ownership mismatch. No existing resources will be adopted.");
  if(Boolean(worker)!==Boolean(state.workerTag))throw Error("Worker ownership or version changed");
  if(worker&&worker.etag!==state.workerTag){
    if(!state.domain)throw Error("Worker ownership or version changed");
    const live=await deployedWorker(api,target).catch(()=>null);
    if(live?.tag!==state.workerTag||state.releaseVersion&&live.id!==state.releaseVersion)
      throw Error("Worker ownership or version changed");
  }
  if(domain&&(domain.service!==target.worker||domain.id!==state.domain))throw Error("Hostname already in use");
  if(state.domain&&!domain)throw Error("Approved domain binding is missing");
  const routes=await api("/zones/"+zone.id+"/workers/routes");
  for(const {pattern} of routes){
    const host=pattern.replace(/^https?:\/\//,"").split("/")[0];
    if(host===target.host||host.startsWith("*")&&target.host.endsWith(host.slice(1)))throw Error("Another Worker route covers this hostname");
  }
  const existing=await api("/access/apps?per_page=100");
  if(state.app&&!existing.some(app=>app.id===state.app))throw Error("The recorded Access app is missing");
  const approvedWorkspace=app=>target.host===pilot.host&&state.workspaceApp&&app.id===state.workspaceApp&&
    app.domain===pilot.host+"/workspace"&&app.id!==state.app;
  const approvedGuest=app=>target.host===pilot.host&&state.sharedApp&&app.id===state.sharedApp&&
    app.domain===pilot.host+"/shared"&&app.id!==state.workspaceApp&&app.id!==state.app;
  const approvedEditor=app=>editorApp&&app.id===editorApp&&app.domain===target.host+"/projects";
  const portalGuest=app=>editorApp&&portalGuestApp&&target.host!==pilot.host&&app.id===portalGuestApp&&
    app.domain===target.host+"/shared"&&app.id!==editorApp&&app.id!==state.app;
  if(existing.some(app=>app.id!==state.app&&!approvedWorkspace(app)&&!approvedGuest(app)&&
    !approvedEditor(app)&&!portalGuest(app)&&coversHost(app,target.host)))
    throw Error("An Access policy already covers this host");
  console.log("Verified RUDI account, zone and resource ownership.");
  return zone;
}

export async function query(api,id,sql,params=[]){
  const [result]=await api("/d1/database/"+id+"/query",{method:"POST",body:{sql,params}});
  if(!result?.success)throw Error("D1 query failed");
  return result.results;
}

export async function ensureStorage({api,target=pilot},{state,save}){
  if(!state.db){
    const db=await api("/d1/database",{method:"POST",body:{name:target.database}});
    if(db.name!==target.database||!db.uuid)throw Error("Unexpected D1 response");
    save({db:db.uuid});
  }
  console.log("D1 verified",target.database);
  const root="/r2/buckets/"+target.bucket;
  if(!state.bucketCreated){
    const bucket=await api("/r2/buckets",{method:"POST",body:{name:target.bucket}});
    if(bucket.name!==target.bucket||!bucket.creation_date)throw Error("Unexpected R2 response");
    save({bucketCreated:bucket.creation_date});
  }
  const [managed,custom]=await Promise.all([api(root+"/domains/managed"),api(root+"/domains/custom")]);
  if(managed.enabled!==false||custom.domains.length)throw Error("R2 must be private");
  console.log("Private R2 verified",target.bucket);
  return root;
}

export async function initialize(run){
  const schema=readFileSync(new URL("schema.sql",import.meta.url),"utf8");
  for(const sql of schema.trim().split(/;\n\n/))await run(sql);
}

export async function provision(connection,receipt){
  const root=await ensureStorage(connection,receipt);
  await initialize((sql,params)=>query(connection.api,receipt.state.db,sql,params));
  const members=[{email:connection.email,role:"owner"}];
  await seedProject(connection,receipt,root,projectsExample(),members);
}

export async function seedProject({api,target=pilot},{state,save},root,plan,grants){
  const run=(sql,params)=>query(api,state.db,sql,params);
  const {slug,client}=target;
  const {document,files}=await decompose(plan,slug,plan.type==="campaign"&&client!==pilot.client?"campaign":"project");
  const [row]=await run("SELECT client,revision,active,document FROM projects WHERE slug=?",[slug]);
  if(row&&(row.client!==client||!state.initial))throw Error("Project ownership mismatch");
  if(!state.initial)save({initial:crypto.randomUUID()});
  if(!row&&state.seeded)throw Error("Project data is missing");
  if(!row){
    for(const [key,bytes] of files){
      const path=root+"/objects/"+key;
      await api(path,{method:"PUT",body:bytes,binary:true});
      const copy=await api(path,{binary:true});
      if(await checksum(copy)!==await checksum(bytes))throw Error("R2 readback failed");
    }
    await run("INSERT INTO projects(slug,client,revision,document) VALUES(?,?,?,?)",[slug,client,state.initial,document]);
  }
  if(!state.seeded){
    const [seed]=await run("SELECT active,revision,document FROM projects WHERE slug=?",[slug]);
    if(seed?.revision!==state.initial||seed.document!==document)throw Error("Seed verification failed");
    if(seed.active)throw Error("Unexpected active project");
    const placeholders=grants.map(()=>"(?,?,?)").join(",");
    await run("INSERT OR IGNORE INTO members(project,email,role) VALUES "+placeholders,
      grants.flatMap(m=>[slug,m.email,m.role]));
  }
  const members=await run("SELECT email,role,enabled FROM members WHERE project=?",[slug]);
  if(members.length!==grants.length||members.some(m=>m.enabled!==1||
    !grants.some(g=>g.email===m.email&&g.role===m.role)))throw Error("Project membership differs from approval");
  save({seeded:true});
  console.log("Project membership verified. Project state",row?.active?"active":"disabled");
}
