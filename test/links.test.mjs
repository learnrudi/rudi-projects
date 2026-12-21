import test from "node:test";
import assert from "node:assert/strict";
import {mkdtempSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {createPlan,validatePlan,encodePlan,decodePlan,editLink,linkSource} from "../src/plan.mjs";
import {workspace} from "../src/workspace.mjs";
import {execute} from "../src/mcp.mjs";
import {build} from "../scripts/package.mjs";

const url="https://docs.google.com/spreadsheets/d/sample?a=1&b=2#sheet";
const sheet={title:"Private tracker",url,description:"Only for the team"};
for(const type of ["project","campaign"])test(type+" links use the same revision stream as other edits",t=>{
  const dir=mkdtempSync(join(tmpdir(),"links-"));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const ws=workspace(dir);
  const id="sample";
  let state=execute(ws,"create",{id,name:"Demo",month:"2027-01",type});
  const old=state.revision;
  assert.equal(state.plan.links,undefined);
  function change(link,options={}){
    state=execute(ws,"link",{id,revision:state.revision,link,...options});
    return state.plan.links;
  }
  const [a]=change(sheet);
  const [,b]=change({title:"Web",url:"http://example.org"});
  assert.throws(()=>execute(ws,"link",{id,revision:old,link:{id:a.id},operation:"remove"}),/changed/);
  assert.throws(()=>change({id:"no-such-link"},{operation:"remove"}));
  assert.throws(()=>change({id:a.id},{operation:"move",position:2}));
  assert.throws(()=>change({id:a.id},{operation:"move"}));
  assert.throws(()=>change({},{operation:"remove"}));
  assert.throws(()=>change({id:a.id,url:"https://user:secret@example.org"}));
  assert.deepEqual(change({id:b.id},{operation:"move",position:0}),[b,a]);
  change({id:a.id,title:"New title"});
  state=execute(ws,"brief",{id,revision:state.revision,objective:"Next"});
  const read=execute(ws,"read",{id});
  assert.deepEqual(read.plan.links,[b,{...a,title:"New title"}]);
  assert.equal(read.plan.links[1].url,url);
  assert.deepEqual(change({id:b.id},{operation:"remove"}),[{...a,title:"New title"}]);
  assert.equal(change({id:a.id},{operation:"remove"}),undefined);
});

test("validate links on import and reject unsafe URLs, duplicate IDs and malformed input",()=>{
  const p=createPlan("Demo","2027-01");
  for (const url of ["javascript:alert(1)","data:text/plain,x","//a.org","mailto:a@b.c","https:///bad","http://","https://bad host/","https://u@host","http://p:q@a","https://@a","https://a\\@b","https://a\nb","https://a:100000/"]){
    assert.throws(()=>validatePlan({...p,links:[{...sheet,id:"a",url}]}),/link|URL|address/i);
  }
  const a={...sheet,id:"a"};
  for(const links of [{},[null],[a,a],[{...a,id:""}],[{...a,title:"   "}]])assert.throws(()=>validatePlan({...p,links}));
  const p2=editLink(p,{...sheet,title:"</script> & notes"});
  const snapshot=encodePlan(p2,"test");
  assert.ok(!snapshot.includes("</script>"));
  assert.deepEqual(decodePlan(snapshot).plan.links,p2.links);
  assert.ok(build({mode:"editor",snapshot}).includes(url));
  assert.equal(p.links,undefined);
});

test("identify local source icons only by the parsed host and path",()=>{
  const examples=[
    [url,"Google Sheets"],["https://docs.google.com/document/d/1","Google Docs"],
    ["https://drive.google.com/","Google Drive"],["https://outlook.office.com/mail","Outlook"],
    ["https://otter.ai/u/1","Otter"],["https://tenant.sharepoint.com/x","SharePoint"],
    ["https://1drv.ms/a","OneDrive"],["https://workspace.slack.com/y","Slack"],
    ["https://app.asana.com/1","Asana"],["https://github.com/org/repo","GitHub"],
    ["https://github.com.invalid/x","Website"],["https://fakeotter.ai/?q=slack.com","Website"]
  ];
  for(const [address,label] of examples)assert.equal(linkSource(address),label);
});
