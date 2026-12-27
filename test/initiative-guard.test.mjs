import test from "node:test";
import assert from "node:assert/strict";
import {existsSync,mkdirSync,mkdtempSync,readFileSync,renameSync,rmSync,writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {guardText} from "../src/initiative-tree.mjs";
import {initiativeWorkspace,workspace} from "../src/workspace.mjs";

function guarded(t){
  const root=mkdtempSync(join(tmpdir(),"reserved-"));
  t.after(()=>rmSync(root,{recursive:true,force:true}));
  const id="example",legacy=workspace(root,{});
  const flat=join(root,id+".rudi.json"),guard=flat+".lock",active=flat+".tree.lock";
  const marker=join(guard,"README.md"),file=join(root,id,"initiative.rudi.json");
  const {revision}=legacy("create",{id,name:"First",type:"project",month:"2027-01"});
  mkdirSync(join(root,id));
  mkdirSync(guard);
  writeFileSync(marker,guardText);
  renameSync(flat,file);
  return {root,id,legacy,revision,flat,file,guard,active,marker,run:initiativeWorkspace(root)};
}

test("the old lock stays reserved during and after guarded tree saves",t=>{
  const {root,id,legacy,revision,flat,guard,active,marker,run}=guarded(t);
  const args={id,revision,name:"Updated"};
  assert.throws(()=>writeFileSync(guard,"saving",{flag:"wx"}));
  assert.throws(()=>legacy("create",{id,name:"Duplicate",month:"2027-01"}));
  assert.throws(()=>legacy("brief",args));
  const saved=run("brief",args);
  assert.notEqual(saved.revision,revision);
  assert.equal(initiativeWorkspace(root)("read",{id}).plan.name,"Updated");
  assert.throws(()=>run("brief",args),/changed/);
  assert.equal(existsSync(active),false);
  assert.equal(existsSync(flat),false);
  assert.equal(readFileSync(marker,"utf8"),guardText);
  writeFileSync(active,"saving");
  assert.throws(()=>run("brief",{...args,revision:saved.revision}),{code:"EEXIST"});
  assert.equal(readFileSync(active,"utf8"),"saving");
  writeFileSync(active,JSON.stringify({saving:"dependencies",host:"other",pid:10}));
  assert.throws(()=>run("source",{id,settled:true}),/being saved/);
});

test("missing, damaged and displaced reservations cannot authorize writes",t=>{
  const {root,id,revision,flat,file,guard,marker,run}=guarded(t);
  const before=readFileSync(file);
  run("read",{id});
  renameSync(guard,guard+".moved");
  assert.throws(()=>run("brief",{id,revision,name:"Wrong"}),/location changed/);
  mkdirSync(guard);
  assert.throws(()=>initiativeWorkspace(root)("read",{id}),/reservation/);
  writeFileSync(marker,"saving");
  assert.throws(()=>initiativeWorkspace(root)("brief",{id,revision,name:"Wrong"}),/reservation/);
  assert.deepEqual(readFileSync(file),before);
  writeFileSync(marker,guardText);
  renameSync(file,flat);
  assert.throws(()=>initiativeWorkspace(root)("brief",{id,revision,name:"Wrong"}),/not nested/);
  assert.deepEqual(readFileSync(flat),before);
});
