import assert from "node:assert/strict";
import {mkdtempSync,readFileSync,realpathSync,rmSync,writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {DatabaseSync} from "node:sqlite";
import test from "node:test";
import {pathToFileURL} from "node:url";
import {exportJWK,generateKeyPair,SignJWT} from "jose";
import {workerBundle} from "../bundle.mjs";
import {probe,reorderMs} from "../monitor-events.mjs";
import {openMonitor} from "../monitor-store.mjs";
import {portalBundle} from "../portal-bundle.mjs";
import {portalTabs,profileKey} from "../portal-profile.mjs";
import {sqliteAdapter} from "../relationships-drill.mjs";
import {stampBuild} from "../release-fingerprint.mjs";
import {bundleMcp} from "../remote-mcp/bundle.mjs";
import {checksum} from "../storage.mjs";

const owner="monitor-fixture@learnrudi.com",issuer="https://monitor-fixture.cloudflareaccess.com";
const subject="private-synthetic-subject";
const secret="private-synthetic-fault";
const injectedReference="a".repeat(32);
const deployment="d".repeat(32);
const webHost="rudi-projects.learnrudi.com",portalHost="monitor-fixture.learnrudi.com";
const portalClient="monitor-fixture",portalSlug="synthetic-portal";
const baseBindings={ACCESS_ISSUER:issuer,WORKSPACE_OWNER:owner,WORKSPACE_AUD:"workspace",ACCESS_AUD:"editor",
  CLIENT:"rudi",WORKSPACE_DOMAIN:"learnrudi.com"};

function sampleDatabase(t,portal=false){
  const db=new DatabaseSync(":memory:");
  t.after(()=>db.close());
  for(const file of ["schema","workspace","profile","manager"]){
    db.exec(readFileSync(new URL("../"+file+".sql",import.meta.url),"utf8"));
  }
  if(portal){
    db.prepare("INSERT INTO projects(slug,client,revision,document,active) VALUES(?,?,?,?,1)")
      .run(portalSlug,portalClient,"sample-revision","{}");
    db.prepare("INSERT INTO members VALUES(?,?,'owner',1)").run(portalSlug,owner);
  }
  db.prepare("INSERT INTO workspace_profiles(issuer,email,name,title,photo,version) VALUES(?,?,?,?,?,?)")
    .run(portal?issuer+"/"+portalClient:issuer,owner,portal?"Synthetic portal":"Synthetic Workspace","Fixture","",1);
  return sqliteAdapter(db);
}

async function samplePortal(){
  const profile={version:1,host:portalHost,client:portalClient,slug:portalSlug,
    review:{workspace:{documents:[]},tabs:Object.fromEntries(portalTabs.map(tab=>[tab,"view"]))},
    pdf:{},meetings:[],colors:{}};
  const bytes=new TextEncoder().encode(JSON.stringify(profile));
  const digest=await checksum(bytes);
  return {bytes,digest};
}

function bundleRelease(source){
  const possible=new Set([...source.matchAll(/"([a-f0-9]{20})"/g)].map(match=>match[1]));
  const fingerprints=[...possible].filter(fingerprint=>
    stampBuild(source.replace(fingerprint,"__WORKSPACE_BUILD_DIGEST__"))===source);
  assert.equal(fingerprints.length,1);
  return fingerprints[0];
}

async function target(directory,{service,compile,host,path,route,env,body,audience,expected}){
  const source=await compile();
  const bundle=join(directory,service+".mjs");
  writeFileSync(bundle,source,{mode:0o600});
  const worker=(await import(pathToFileURL(bundle).href)).default;
  return {service,route,release:bundleRelease(source),audience,expected,
    send(token){
      const url="https://"+host+path;
      const headers={Accept:"application/json, text/event-stream",
        "Cf-Access-Jwt-Assertion":token,"Content-Type":"application/json",
        "X-Workspace-Reference":injectedReference};
      if(service==="workspace")headers.Origin="https://"+host;
      const json=body?JSON.stringify(body):undefined;
      if(json)headers["Content-Length"]=String(Buffer.byteLength(json));
      return worker.fetch(new Request(url,{method:body?"POST":"GET",headers,body:json}),env);
    },
  };
}

function rpc(name){
  return {jsonrpc:"2.0",id:1,method:"tools/call",params:{name,arguments:{}}};
}

async function result(response,mcp){
  if(!mcp)return response.json();
  const body=await response.text();
  const data=response.headers.get("Content-Type").startsWith("text/event-stream")?
    JSON.parse(/^data: (.+)$/m.exec(body)[1]):JSON.parse(body);
  assert.equal(data.error,undefined);
  assert.notEqual(data.result.isError,true);
  return data.result.structuredContent;
}

async function authority(t){
  const {privateKey,publicKey}=await generateKeyPair("RS256");
  const jwk={...await exportJWK(publicKey),kid:"monitor-fixture",alg:"RS256",use:"sig"};
  t.mock.method(globalThis,"fetch",async input=>{
    assert.equal(String(input),issuer+"/cdn-cgi/access/certs");
    return Response.json({keys:[jwk]});
  });
  return audience=>new SignJWT({type:"app",email:owner}).setSubject(subject).setIssuer(issuer)
    .setAudience(audience).setIssuedAt().setExpirationTime("5m")
    .setProtectedHeader({alg:"RS256",kid:"monitor-fixture"}).sign(privateKey);
}

test("real Workspace, portal and MCP diagnostics drive one local alert and recovery per route",async t=>{
  const directory=mkdtempSync(join(realpathSync(tmpdir()),"monitor-integration-"));
  let store;
  t.after(()=>{
    try{store?.close()}finally{rmSync(directory,{recursive:true,force:true})}
  });
  const token=await authority(t);
  const db=sampleDatabase(t),portalDb=sampleDatabase(t,true);
  const {bytes,digest}=await samplePortal();
  let fault=true,sends=0;
  const FILES={async get(key){
    if(fault)throw TypeError(secret);
    if(key===profileKey(digest))return {size:bytes.byteLength,arrayBuffer:async()=>bytes.slice().buffer};
    return null;
  }};
  const stopMail={async send(){sends++;throw Error("Unexpected mail send")}};
  const shared={...baseBindings,DB:db,FILES,PROJECT_INVITES:stopMail};
  const targets=await Promise.all([
    {service:"workspace",compile:workerBundle,host:webHost,path:"/workspace/api",
      route:"workspace-api",env:{...shared,HOST:webHost},body:{action:"profile"},audience:"workspace",
      expected:{name:"Synthetic Workspace",title:"Fixture",photo:"",version:1}},
    {service:"portal",compile:portalBundle,host:portalHost,path:"/projects/workspace/profile",
      route:"other",env:{...shared,DB:portalDb,ACCESS_AUD:"portal-editor",VIEW_AUD:"portal-view",PORTAL_DIGEST:digest},
      audience:"portal-editor",expected:{name:"Synthetic portal",title:"Fixture",photo:"",version:1,email:owner}},
    {service:"owner-mcp",compile:()=>bundleMcp("owner"),host:"workspace-mcp.learnrudi.com",path:"/mcp",
      route:"mcp",env:{...shared,MCP_OWNER:owner,MCP_SCOPE:"rudi-online-owner",MCP_AUD:"owner"},
      body:rpc("workspace_organizations"),audience:"owner",
      expected:{organizations:[{id:"rudi",name:"RUDI",readOnly:false}],explicitSelection:false}},
    {service:"read-mcp",compile:()=>bundleMcp("hosted"),host:"mcp.workspace.learnrudi.com",path:"/mcp",
      route:"mcp",env:{...shared,MCP_AUD:"reader"},body:rpc("workspace_context"),audience:"reader",
      expected:{workspace:"RUDI Workspace",readOnly:true,synthetic:false}},
  ].map(description=>target(directory,description)));
  const tokens=await Promise.all(targets.map(item=>token(item.audience)));

  let now=Date.now();
  t.mock.method(Date,"now",()=>now);
  const storePath=join(directory,"capture");
  store=openMonitor(storePath,deployment);
  const events=[];
  t.mock.method(console,"error",event=>events.push(event));
  const triggers=new Map();
  for(const [index,item] of targets.entries()){
    for(let pass=0;pass<4;pass++){
      now++;
      const response=await item.send(tokens[index]);
      assert.equal(response.status,503);
      const diagnostic=events.at(-1);
      assert.equal(diagnostic.service,item.service);
      assert.equal(diagnostic.route,item.route);
      assert.equal(diagnostic.release,item.release);
      assert.equal(diagnostic.reference,response.headers.get("X-Workspace-Reference"));
      assert.notEqual(diagnostic.reference,injectedReference);
      assert.equal(store.recordDiagnostic(diagnostic),"accepted");
      assert.equal(store.recordDiagnostic(diagnostic),"duplicate");
      if(pass===2)triggers.set(item.service,diagnostic.reference);
    }
  }
  assert.equal(events.length,16);
  assert.equal(new Set(events.map(item=>item.reference)).size,16);
  assert.doesNotMatch(JSON.stringify(events),new RegExp([owner,subject,secret,injectedReference].join("|")));
  assert.deepEqual([...store.readCapture()],[]);

  store.close();
  store=undefined;
  store=openMonitor(storePath,deployment);
  now+=reorderMs;
  const alerts=[...store.readCapture()];
  assert.equal(alerts.length,4);
  for(const item of alerts){
    assert.equal(item.event,"alert");
    assert.equal(item.reference,triggers.get(item.service));
  }

  assert.deepEqual(await store.rehearse(),{alerts:4,recoveries:0,duplicates:0,held:0});
  store.close();
  store=undefined;
  store=openMonitor(storePath,deployment);
  fault=false;
  for(const [index,item] of targets.entries()){
    assert.equal((await item.send("")).status,401);
    for(let count=0;count<2;count++){
      now++;
      const response=await item.send(tokens[index]);
      assert.equal(response.status,200,item.service);
      assert.equal(response.headers.has("X-Workspace-Reference"),false);
      assert.deepEqual(await result(response,item.route==="mcp"),item.expected);
      const verified={event:probe,service:item.service,route:item.route,release:item.release,
        time:now,status:response.status,reference:crypto.randomUUID().replaceAll("-","")};
      assert.equal(store.recordDiagnostic(verified),"invalid");
      assert.equal(store.recordVerifiedProbe(verified),"accepted");
      assert.equal(store.recordVerifiedProbe(verified),"duplicate");
    }
  }
  assert.equal(events.length,16);
  assert.deepEqual([...store.readCapture()],alerts);
  now+=reorderMs;
  const capture=[...store.readCapture()];
  const recovered=capture.slice(4);
  assert.equal(recovered.length,4);
  assert.deepEqual(recovered.map(item=>item.event),Array(4).fill("recovered"));
  assert.deepEqual(recovered.map(item=>item.incidentId),alerts.map(item=>item.incidentId));
  assert.deepEqual(recovered.map(item=>item.release),targets.map(item=>item.release));
  assert.deepEqual([...store.readCapture()],capture);
  assert.equal(store.recordDiagnostic(events[0]),"late");
  assert.deepEqual(await store.rehearse(),{alerts:0,recoveries:4,duplicates:4,held:0});
  store.close();
  store=undefined;
  store=openMonitor(storePath,deployment);
  assert.deepEqual(await store.rehearse(),{alerts:0,recoveries:0,duplicates:8,held:0});
  assert.equal(sends,0);
  assert.doesNotMatch(JSON.stringify(capture),new RegExp([owner,subject,secret,injectedReference].join("|")));
});
