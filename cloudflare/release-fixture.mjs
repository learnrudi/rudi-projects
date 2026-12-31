// A simulated Cloudflare account. Each standard Worker owns a separate in-memory database.
import {DatabaseSync} from "node:sqlite";
import {readFileSync} from "node:fs";
import {pilot} from "./account.mjs";
import {clientTarget} from "./request.mjs";
import {inviteBindings,inviteFrom} from "./invite-sender.mjs";
import {metadata} from "./deploy.mjs";
import {signature} from "./client-access.mjs";
import {rollout} from "./publish.mjs";
import {createPlan} from "../src/plan.mjs";

const issuer="https://example.cloudflareaccess.com";
const email="owner@learnrudi.com";
const zone={name:pilot.zone,id:"zone",account:{id:"account"},status:"active"};
const read=name=>readFileSync(new URL("./"+name+".sql",import.meta.url),"utf8");

function deployment(t,target){
  const {client,slug,host}=target;
  const db=new DatabaseSync(":memory:");
  t.after(()=>db.close());
  db.exec(read("schema"));
  db.exec("DROP TABLE original_tab_layouts");
  if(client==="rudi"){
    db.exec(read("workspace"));
    db.exec(read("activity"));
    db.exec(read("manager"));
  }
  const plan=createPlan("Example","2026-12");
  plan.branding={name:client,header:"#116c62",foreground:"#ffffff",accent:"#116c62"};
  plan.tabs.push({id:"custom-original",name:"Original",visible:true,items:[]});
  db.prepare("INSERT INTO projects(slug,client,revision,active,document) VALUES (?,?,?,1,?)")
    .run(slug,client,"r1",JSON.stringify(plan));
  const emails=[email];
  db.prepare("INSERT INTO members VALUES (?,?,'owner',1)").run(slug,email);
  if(client!=="rudi")for(const [name,tabs] of [["default",null],["limited",'["tasks"]'],["hidden","[]"],["removed",null]]){
    const address=name+"@example.org";
    emails.push(address);
    db.prepare("INSERT INTO members VALUES (?,?,'viewer',?)").run(slug,address,Number(name!=="removed"));
    if(tabs)db.prepare("INSERT INTO project_tab_access VALUES (?,?,NULL,?,1,'owner','date')").run(slug,address,tabs);
  }
  const state={db:client,domain:client,app:client,policy:client,bucketCreated:"date",admission:signature(emails.sort()),
    schema:true,configured:true,workerTag:"before",build:"old"};
  const app={id:client,domain:host,aud:client,policies:[{id:client}],type:"self_hosted",app_launcher_visible:false,session_duration:"8h"};
  const policy={name:host+" project members",include:emails.map(email=>({email:{email}})),decision:"allow"};
  let workspace;
  if(client==="rudi"){
    Object.assign(state,{workspaceActive:true,workspaceApp:"workspace",workspacePolicy:"workspace",live:true});
    workspace={TASK_MANAGER:"1",WORKSPACE_AUD:"workspace",WORKSPACE_DOMAIN:pilot.zone,WORKSPACE_OWNER:email};
  }
  const access={issuer,audience:client};
  const config=metadata(client,access,target,workspace);
  const data={resources:state,projects:client==="rudi"?[]:[{slug,live:true,seeded:true}]};
  const store={read:()=>structuredClone(data),write:value=>Object.assign(data,structuredClone(value))};
  const versions=new Map([["before",{config,code:"previous synthetic worker"}]]);
  return {target,db,data,store,app,policy,access,versions,version:"before",staged:0,
    get config(){return versions.get(this.version)?.config},
    get code(){return versions.get(this.version)?.code}};
}

export function fleet(t,{short=false,guests=false,legacyMail=false,multipart=false,approve=async()=>{}}={}){
  const first=clientTarget("one","sample",short?"one":undefined,short?"workspace":"projects");
  const clients=[pilot,first,clientTarget("two","sample",undefined,"projects")].map(target=>deployment(t,target));
  const [base,one,two]=clients;
  if(short)Object.assign(one.data.resources,{companySubdomain:"one",resourceStyle:"workspace"});
  const lookup=id=>clients.find(c=>c.target.client===id);
  const domains=clients.map(({target})=>({id:target.client,hostname:target.host,service:target.worker}));
  const workApp={...base.app,id:"workspace",name:"RUDI Projects online workspace",domain:pilot.host+"/workspace",
    aud:"workspace",policies:[{id:"workspace"}]};
  const workPolicy={name:workApp.name,decision:"allow",include:[{email_domain:{domain:pilot.zone}}]};
  const guestApp={...workApp,id:"guest",aud:"shared",domain:pilot.host+"/shared",
    policies:[{id:"guest"}],allowed_idps:["otp"]};
  const guestRule={id:"guest",decision:"allow",include:[{login_method:{id:"otp"}}]};
  if(guests)base.data.sharedAccess={app:"guest",policy:"guest",audience:"shared"};
  if(legacyMail){
    Object.assign(base.data.resources,{inviteFrom,sharedApp:"guest"});
    base.config.bindings.splice(-2,0,{type:"plain_text",name:"SHARED_AUD",text:"shared"});
    base.config.bindings.push(...inviteBindings());
  }
  const sender={enabled:true,name:"notify.learnrudi.com",id:"sender"};
  const dns={status:"ready",errors:[]};
  const writes=[];
  async function api(path,{method="GET",body,binary}={}){
    if(path.startsWith("/zones?"))return [zone];
    if(path.endsWith("/routes"))return [];
    if(path==="/zones/zone/email/sending/subdomains")return [sender];
    if(path==="/zones/zone/email/sending/subdomains/sender/dns/status")return dns;
    const query=path.match(/^\/d1\/database\/(\w+)\/query$/);
    if(query){
      if(!body.sql.startsWith("SELECT")&&body.sql!=="PRAGMA table_info(projects)")writes.push(body.sql);
      return [{success:true,results:lookup(query[1]).db.prepare(body.sql).all(...body.params)}];
    }
    if(method!=="GET")writes.push(path);
    if(path.startsWith("/d1/database?"))return clients.map(({target})=>({uuid:target.client,name:target.database}));
    if(path==="/r2/buckets")return {buckets:clients.map(({target})=>({creation_date:"date",name:target.bucket}))};
    if(path.endsWith("/domains/managed"))return {enabled:false};
    if(path.endsWith("/domains/custom"))return {domains:[]};
    if(path==="/workers/domains")return domains;
    if(path==="/workers/scripts")return clients.map(c=>({id:c.target.worker,etag:c.latest??c.version}));
    if(path.startsWith("/access/apps?"))return [...clients.map(c=>c.app),workApp,...(guests?[guestApp]:[])];
    if(path==="/access/apps/guest"&&guests)return guestApp;
    if(path==="/access/policies/guest"&&guests)return guestRule;
    if(path==="/access/identity_providers"&&guests)return [{type:"onetimepin",id:"otp"}];
    if(path==="/access/apps/workspace")return workApp;
    if(path==="/access/policies/workspace")return workPolicy;
    if(path.startsWith("/access/apps/"))return lookup(path.split("/").pop()).app;
    if(path.startsWith("/access/policies/"))return lookup(path.split("/").pop()).policy;
    const client=clients.find(c=>path.startsWith("/workers/scripts/"+c.target.worker));
    if(!client)throw Error("Unexpected API "+path);
    if(path.endsWith("/schedules"))return {schedules:[]};
    if(path.endsWith("/subdomain"))return {enabled:false,previews_enabled:false};
    if(path.endsWith("/settings"))return client.candidate??client.config;
    if(path.endsWith("/deployments?per_page=100"))return {deployments:[{versions:[{version_id:client.version,percentage:100}]}]};
    if(path.endsWith("/versions")&&method==="POST"){
      const id="v"+(++client.staged);
      const config=JSON.parse(body.get("metadata"));
      const code=await body.get("worker.mjs").text();
      const producer=await body.get("health-web.mjs")?.text();
      client.versions.set(id,{config,code,producer});
      client.latest=id;
      client.candidate=config;
      return {id};
    }
    if(path.includes("/versions/")){
      const id=path.split("/").pop();
      const {bindings:stored=[],compatibility_date}=client.versions.get(id)?.config??{};
      const bindings=structuredClone(stored);
      if(client.extraBinding&&id!==client.version)bindings.push({name:"unexpected",type:"plain_text",text:"test"});
      return {id,resources:{script:{etag:id},bindings,script_runtime:{compatibility_date}}};
    }
    if(path.endsWith("/deployments")&&method==="POST"){
      const id=body.versions[0].version_id;
      if(!client.versions.has(id))throw Error("Unknown synthetic deployment version");
      client.version=id;
      client.switches=(client.switches??0)+1;
      client.onSwitch?.();
      return {};
    }
    if(binary&&!multipart)return Buffer.from(client.wrongCode&&client.latest===client.version?"wrong":client.code);
    if(binary){
      const {producer}=client.versions.get(client.version);
      const part=(name,data)=>'--mock\r\nContent-Disposition: form-data; name="'+name+'"\r\n\r\n'+data+'\r\n';
      const data=part("worker.mjs",client.wrongCode&&client.latest===client.version?"wrong":client.code);
      const wrapper=producer?part("health-web.mjs",client.wrongProducer?"wrong":producer):"";
      return Buffer.from(data+wrapper+"--mock--\r\n");
    }
    throw Error("Unexpected operation "+path);
  }
  const anchor={state:structuredClone(base.data.resources),save:patch=>Object.assign(anchor.state,patch)};
  const run=(apply=true,source="synthetic worker",baseOnly=false,enableInvites=false,monitorRequest)=>rollout({api,email,account:"account"},{
    apply,source,anchor,baseOnly,enableInvites,monitorRequest,approve,verify:async()=>({access:base.access}),clients:clients.map(c=>c.target.client),store:id=>lookup(id).store,
    request:async url=>{
      const {hostname,pathname}=new URL(url);
      const workspace=workApp.destinations?.some(d=>d.uri.split("/")[0]===hostname);
      const audience=pathname.startsWith("/shared/")?"?kid=shared":workspace?"?kid="+workApp.aud:"";
      return Response.redirect(issuer+"/cdn-cgi/access/login/"+hostname+audience,302);
    }
  });
  return {run,api,clients,one,two,base,anchor,writes,domains,guestApp,guestRule,sender,dns};
}
