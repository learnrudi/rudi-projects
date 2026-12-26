import test from "node:test";
import assert from "node:assert/strict";
import {portfolioSchedules} from "../src/portfolio-data.mjs";

const workspace="22222222-2222-4222-8222-222222222222";
const ref={workspace,project:"permits",task:"permit"};
const task=(id,extra={})=>({id,name:"Item",kind:"work",group:"Build",start:"2027-01-05",
  end:"2027-01-06",status:"Planned",needs:[],assignee:"Private person",notes:"Private note",...extra});
const permits={workspace,project:"permits",name:"Office",slug:"office",tasks:[task("permit")]};
const dock={slug:"dock",name:"Dock",tasks:[
  task("build",{prerequisites:[ref]}),task("piles",{parentId:"build"}),
  task("rail",{parentId:"build",prerequisites:[ref]}),task("finish",{needs:["rail"]})]};

test("a schedule inherits holds, deduplicates repeated references and keeps local links",()=>{
  const before=structuredClone(dock);
  const [first,second]=portfolioSchedules([permits,dock]);
  assert.equal(first.rows[0].anchor,"permit");
  for(const row of second.rows.slice(0,3))assert.deepEqual(row.requires,[[0,"permit"]]);
  assert.deepEqual(second.rows[3].requires,[[1,"rail"]]);
  assert.doesNotMatch(JSON.stringify([first,second]),/22222222|Private|assignee|notes|workspace/);
  assert.deepEqual(dock,before);
});

test("missing, ambiguous and inaccessible IDs reduce to one generic hold without guessing",()=>{
  const dependent={...dock,tasks:[task("build",{prerequisites:[ref,{...ref,task:"undisclosed"}]})]};
  const duplicate={...permits,slug:"duplicate"};
  for(const records of [[],[permits,duplicate],[{...permits,workspace:null}],
      [{...permits,tasks:[task("wrong")]}],[{...permits,workspace:"33333333-3333-4333-8333-333333333333"}]]){
    const projects=portfolioSchedules([dependent,...records]);
    const [row]=projects[0].rows;
    assert.equal(row.unavailable,true);
    assert.doesNotMatch(JSON.stringify(projects),/undisclosed|22222222|permit|requires|anchor/);
  }
});

test("an unavailable link never obscures a separate authorized handoff",()=>{
  const mixed={...dock,tasks:[task("a",{prerequisites:[ref,{...ref,project:"hidden"}]})]};
  const [plan]=portfolioSchedules([mixed,permits]);
  assert.equal(plan.rows[0].unavailable,true);
  assert.deepEqual(plan.rows[0].requires,[[1,"permit"]]);
  assert.doesNotMatch(JSON.stringify(plan),/hidden/);
});
