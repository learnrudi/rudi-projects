// Synthetic adapters for checks/relationships-drill.mjs. The release fleet's
// SQLite database is also the database behind both operator interfaces.
import assert from "node:assert/strict";
import {checksum} from "./storage.mjs";

const deniedObject=()=>Object.assign(Error("Synthetic object missing"),{status:404});

export function sqliteAdapter(db){
  function prepare(sql,args=[]){
    return {
      bind:(...values)=>prepare(sql,values),
      all:async()=>({results:db.prepare(sql).all(...args)}),
      async first(column){
        const row=db.prepare(sql).get(...args);
        return column?row?.[column]??null:row??null;
      }
    };
  }
  const session={prepare,async batch(statements){
    db.exec("SAVEPOINT drill_batch");
    try{
      const results=[];
      for(const statement of statements)results.push(await statement.all());
      db.exec("RELEASE drill_batch");
      return results;
    }catch(error){
      db.exec("ROLLBACK TO drill_batch; RELEASE drill_batch");
      throw error;
    }
  }};
  return {...session,withSession(mode){assert.equal(mode,"first-primary");return session}};
}

export function rehearsalStore(deployment,organization){
  const {target,db}=deployment;
  const {client,worker,database,bucket}=target;
  const alias=deployment.data.resources.db;
  const created=deployment.data.resources.bucketCreated;
  const uuid=crypto.randomUUID();
  // The release fixture intentionally predates the original tab layout pair.
  const registration={account:"account",client,worker,organization,uuid,database,bucket,created,preLayout:true};
  const objects=new Map(),DB=sqliteAdapter(db);
  const FILES={async get(key){
    const bytes=objects.get(key);
    if(!bytes)return null;
    return {size:bytes.byteLength,text:async()=>new TextDecoder().decode(bytes),
      arrayBuffer:async()=>bytes.slice().buffer,body:bytes.slice()};
  }};
  const store={name:bucket,creation_date:created,managed:false,domains:[]};
  const registeredDb={name:database,uuid};

  function bindings(config=deployment.config){
    const values=Object.fromEntries(config.bindings.filter(b=>b.type==="plain_text").map(b=>[b.name,b.text]));
    assert.equal(values.CLIENT,client);
    assert.ok(config.bindings.some(b=>b.name==="DB"&&b.type==="d1"&&b.id===alias));
    return {...values,DB,FILES:config.bindings.some(b=>b.name==="FILES"&&b.type==="r2_bucket"&&b.bucket_name===bucket)?FILES:undefined};
  }
  function resolve(workerName){
    assert.equal(workerName,worker);
    assert.equal(bindings().FILES,FILES);
    return {account:registration.account,worker,database:registeredDb,store,DB,FILES,drain:async()=>true,
      bindings:deployment.config.bindings.map(b=>b.name==="DB"?{...b,id:uuid}:b)};
  }

  const query=(sql,params=[])=>db.prepare(sql).all(...params);
  const dbRoute="/d1/database/"+uuid,bucketRoute="/r2/buckets/"+bucket;
  const bookmarks=new Map();
  const recovery={beforeRestore:async()=>{},afterRestore:async()=>{},restores:0};
  async function api(path,options){
    if(!options&&path===dbRoute)return registeredDb;
    if(!options&&path===bucketRoute)return store;
    if(!options&&path===bucketRoute+"/domains/managed")return {enabled:false};
    if(!options&&path===bucketRoute+"/domains/custom")return {domains:[]};
    if(path===dbRoute+"/query"&&options?.method==="POST"){
      const {sql,params}=options.body;
      return [{success:true,results:query(sql,params)}];
    }
    if(!options&&path===dbRoute+"/time_travel/bookmark"){
      const bookmark=crypto.randomUUID();
      const savepoint="drill_"+bookmark.replaceAll("-","");
      db.exec("SAVEPOINT "+savepoint);
      bookmarks.set(dbRoute+"/time_travel/restore?bookmark="+bookmark,{bookmark,savepoint});
      return {bookmark};
    }
    const restore=bookmarks.get(path);
    if(restore&&options?.method==="POST"){
      assert.equal(recovery.restores,0);
      await recovery.beforeRestore();
      const {bookmark,savepoint}=restore;
      db.exec("ROLLBACK TO "+savepoint+"; RELEASE "+savepoint);
      recovery.restores++;
      await recovery.afterRestore();
      return {bookmark,previous_bookmark:crypto.randomUUID()};
    }
    if(path.startsWith(bucketRoute+"/objects/")&&options?.binary){
      const key=path.slice((bucketRoute+"/objects/").length);
      if(options.method==="PUT"){
        objects.set(key,new Uint8Array(options.body));
        return {};
      }
      if(!objects.has(key))throw deniedObject();
      return objects.get(key).slice();
    }
    throw Error("Unexpected synthetic recovery operation");
  }
  async function inventory(){
    const rows=query("SELECT name,sql FROM sqlite_schema WHERE sql IS NOT NULL ORDER BY type,name");
    const tables=query("SELECT name FROM sqlite_schema WHERE type='table' AND name NOT GLOB 'sqlite_*' ORDER BY name");
    const contents=tables.map(({name})=>{
      assert.match(name,/^[a-z_]+$/);
      return [name,query("SELECT * FROM "+name)];
    });
    const files=await Promise.all([...objects].sort(([a],[b])=>a.localeCompare(b))
      .map(async ([key,bytes])=>[key,await checksum(bytes)]));
    return {rows,contents,files,version:deployment.version,staged:deployment.staged,receipt:deployment.store.read()};
  }

  return {registration,alias,bindings,resolve,objects,FILES,db,DB,query,api,recovery,inventory};
}
