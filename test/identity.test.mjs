import test from "node:test";
import assert from "node:assert/strict";
import {createPlan,encodePlan,decodePlan} from "../src/plan.mjs";
import {build} from "../scripts/package.mjs";

const base=()=>createPlan("Studio","2027-01");
const restore=p=>decodePlan(encodePlan(p,"sample")).plan;
const png="data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";
const branding={name:"Test studio",logo:png,header:"#142035",foreground:"#ffffff",accent:"#23528a"};

test("branding is scoped to the workspace and survives portable and shared edits",async t=>{
  const plan={...base(),branding};
  assert.deepEqual(restore(plan).branding,branding);
  assert.ok(!restore(base()).branding);
  for(const change of [{name:""},{logo:"https://example.org/a.png"},{logo:"data:image/svg+xml;base64,AAAA"},
    {logo:"data:image/png;base64,AAAA"},{foreground:"#142035"},{header:"red;display:none"},{accent:"#abc"}])
    assert.throws(()=>restore({...plan,branding:{...branding,...change}}));
  const {workspace}=await import("../src/workspace.mjs");
  const {mkdtempSync,rmSync}=await import("node:fs");
  const {join}=await import("node:path");
  const {tmpdir}=await import("node:os");
  const dir=mkdtempSync(join(tmpdir(),"workspace-brand-"));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const run=workspace(dir,{});
  const {revision}=run("initialize",{id:"one",plan});
  run("brief",{id:"one",revision,objective:"First"});
  assert.deepEqual(run("read",{id:"one"}).plan.branding,branding);
  assert.throws(()=>run("replace",{id:"one",revision,plan:base()}),/changed/);
  assert.equal(run("initialize",{id:"two",plan:base()}).plan.branding,undefined);
});

test("library folders, uploads and HTTPS documents survive saves and never enter a viewer implicitly",()=>{
  const folders=["Reviews"];
  const file={id:"one",title:"Private file",folder:"Reviews",filename:"notes.txt",data:btoa("confidential body")};
  const doc={id:"two",folder:"",title:"Project deck",url:"https://docs.example.org/deck"};
  const library={folders,items:[file,doc]};
  const plan={...base(),library};
  assert.deepEqual(restore(plan).library,library);
  for(const change of [{filename:"../notes.txt"},{filename:"notes.html"},{folder:"other"},{data:"!=="},{url:"https://example.org"},{data:"x".repeat(1500000)}]){
    assert.throws(()=>restore({...plan,library:{folders,items:[{...file,...change}]}}));
  }
  for(const url of ["javascript:alert(1)","file:///tmp","https://me:pw@example.org","http://example.org"])
    assert.throws(()=>restore({...plan,library:{folders,items:[{...doc,url}]}}));
  assert.throws(()=>restore({...plan,library:{folders,items:[file,file]}}));
  assert.throws(()=>restore({...plan,library:{folders:["Reviews","reviews"],items:[]}}));
  const {snapshot,profile}=fixture({...plan,branding});
  const out=build({snapshot,profile});
  for(const value of ["Private file",file.data,doc.url,branding.logo,"Test studio"])assert.ok(!out.includes(value));
});

function fixture(p=base()){
  const task={id:"a",kind:"work",group:"Work",name:"Internal name",assignee:"",lead:"",notes:"",needs:[],
    start:"2027-01-05",end:"2027-01-05",status:"Planned"};
  const snapshot=encodePlan({...p,tasks:[task]},"demo");
  const profile={title:"Example",client:"Example org",period:"Q1",updated:"2026-12-21",
    activities:[{id:"a",kind:"work",team:"Planning",title:"Review",group:"Start"}]};
  return {snapshot,profile};
}
