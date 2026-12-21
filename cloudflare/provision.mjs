import {readFileSync} from "node:fs";
import {pilot} from "./account.mjs";
import {decompose,checksum} from "./storage.mjs";
import {projectsExample} from "../scripts/projects-example.mjs";

export async function inspect({api,account},{state}){
  const [zones,db,buckets,workers,domains]=await Promise.all([
    api("/zones?account.id="+account+"&name="+pilot.zone),
    api("/d1/database?per_page=100"),api("/r2/buckets"),api("/workers/scripts"),api("/workers/domains")
  ]);
  const zone=zones.find(z=>z.name===pilot.zone&&z.status==="active"&&z.account.id===account);
  if(!zone)throw Error("RUDI must own the active zone");
  const database=db.find(item=>item.name===pilot.database);
  const bucket=buckets.buckets.find(item=>item.name===pilot.bucket);
  const worker=workers.find(item=>item.id===pilot.worker);
  const domain=domains.find(item=>item.hostname===pilot.host);
  if(database?.uuid!==state.db||bucket?.creation_date!==state.bucketCreated||Boolean(bucket)!==Boolean(state.bucketCreated))
    throw Error("D1 or R2 ownership mismatch. No existing resources will be adopted.");
  if(worker?.etag!==state.workerTag||Boolean(worker)!==Boolean(state.workerTag))
    throw Error("Worker ownership or version changed");
  if(domain&&(domain.service!==pilot.worker||domain.id!==state.domain))throw Error("Hostname already in use");
  if(state.domain&&!domain)throw Error("Approved domain binding is missing");
  const routes=await api("/zones/"+zone.id+"/workers/routes");
  for(const {pattern} of routes){
    const host=pattern.replace(/^https?:\/\//,"").split("/")[0];
    if(host===pilot.host||host.startsWith("*")&&pilot.host.endsWith(host.slice(1)))throw Error("Another Worker route covers this hostname");
  }
  const existing=await api("/access/apps?per_page=100");
  if(existing.some(app=>app.id!==state.app&&(app.domain?.split("/")[0]===pilot.host||app.domain?.startsWith("*."+pilot.zone))))
    throw Error("An Access policy already covers this host");
  console.log("Verified RUDI account, zone and resource ownership.");
  return zone;
}

export async function query(api,id,sql,params=[]){
  const [result]=await api("/d1/database/"+id+"/query",{method:"POST",body:{sql,params}});
  if(!result?.success)throw Error("D1 query failed");
  return result.results;
}

async function ensureStorage({api},{state,save}){
  if(!state.db){
    const db=await api("/d1/database",{method:"POST",body:{name:pilot.database}});
    if(db.name!==pilot.database||!db.uuid)throw Error("Unexpected D1 response");
    save({db:db.uuid});
  }
  console.log("D1 verified",pilot.database);
  const root="/r2/buckets/"+pilot.bucket;
  if(!state.bucketCreated){
    const bucket=await api("/r2/buckets",{method:"POST",body:{name:pilot.bucket}});
    if(bucket.name!==pilot.bucket||!bucket.creation_date)throw Error("Unexpected R2 response");
    save({bucketCreated:bucket.creation_date});
  }
  const [managed,custom]=await Promise.all([api(root+"/domains/managed"),api(root+"/domains/custom")]);
  if(managed.enabled!==false||custom.domains.length)throw Error("R2 must be private");
  console.log("Private R2 verified",pilot.bucket);
  return root;
}

export async function provision(connection,receipt){
  const {api,email}=connection;
  const {state,save}=receipt;
  const root=await ensureStorage(connection,receipt);
  const run=(sql,params)=>query(api,state.db,sql,params);
  const schema=readFileSync(new URL("schema.sql",import.meta.url),"utf8");
  for(const sql of schema.trim().split(/;\n\n/))await run(sql);
  const {slug,client}=pilot;
  const plan=projectsExample();
  const {document,files}=await decompose(plan,slug);
  const [row]=await run("SELECT client,revision,active,document FROM projects WHERE slug=?",[slug]);
  if(row&&(row.client!==client||!state.initial))throw Error("Project ownership mismatch");
  if(!state.initial)save({initial:crypto.randomUUID()});
  if(!row&&state.seeded)throw Error("Pilot data is missing");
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
    const [seed]=await run("SELECT revision,document FROM projects WHERE slug=?",[slug]);
    if(seed?.revision!==state.initial||seed.document!==document)throw Error("Seed verification failed");
    await run("INSERT OR IGNORE INTO members(project,email,role) VALUES(?,?,'owner')",[slug,email]);
  }
  const members=await run("SELECT email,role,enabled FROM members WHERE project=?",[slug]);
  if(members.length!==1||members[0].email!==email||members[0].role!=="owner"||members[0].enabled!==1)
    throw Error("Expected exactly one approved pilot owner");
  save({seeded:true});
  console.log("Owner membership verified. Project state",row?.active?"active":"disabled");
}
