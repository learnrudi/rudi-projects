import test from "node:test";
import assert from "node:assert/strict";
import {page} from "../src/shell.mjs";
import {parseRequest,mutation} from "../src/managed-request.mjs";

const id="10000000-0000-4000-8000-000000000001";
const toId="10000000-0000-4000-8000-000000000002";
const base={id,via:"gantt",policyRevision:1,taskRevision:5};
const update={...base,action:"task.update",changes:{description:"Checked"}};
const reassign={...update,action:"task.reassign",assignment:{fromId:null,toId}};
test("only the connected document posts to its own origin",()=>{
  const html=page({connected:true});
  assert.match(html,/connect-src 'self'/);
  assert.match(html,/credentials:\s*"same-origin"/);
  assert.doesNotMatch(html,/localStorage|schedule-data|id="baseline"/);
  assert.doesNotMatch(page({reviewed:{}}),/connect-src|rudiTaskHost|Post comment/);
  assert.throws(()=>page({connected:true,reviewed:{}}));
  assert.match(html,/Timeline range/);
  assert.match(html,/function saveSchedule/);
  for(const other of [page(),page({reviewed:{}})])
    assert.doesNotMatch(other,/Timeline range|function saveSchedule|INTERNAL_PROJECT_EDITOR_PATH/);
});
test("accept only exact, revisioned task patches and never client authority",()=>{
  for(const extra of [{actorId:id},{policyRevision:null},{ownerId:toId},{scope:{}},{via:"team"},
      {previewAs:id},{changes:{}},{changes:[]},{action:"task.reassign"},{taskRevision:0},
      {changes:{ownerId:toId}},{changes:{clientVisible:true}},{changes:{result:"x"}},
      {changes:{state:"test"}},{changes:{start:"2027-02-30"}},{changes:{title:2}}]){
    assert.throws(()=>parseRequest({...update,...extra}),JSON.stringify(extra));
  }
  assert.throws(()=>parseRequest({...reassign,assignment:{fromId:null,toId,supervised:true}}));
  assert.throws(()=>parseRequest({action:"workspace",actorId:id}));
  assert.throws(()=>parseRequest({...base,action:"task.comment.post",text:" \n "}));
  assert.throws(()=>parseRequest({...base,action:"task.comment.post",text:"OK",authorId:id}));
  assert.throws(()=>parseRequest({...base,action:"task.comment.post",text:"OK",changes:{title:"x"}}));
});
test("translate field changes and exact handoffs without replacing hidden data",()=>{
  const task={id,title:"Keep",state:"planned",ownerId:null,customFields:{x:1},result:"Keep",recordLinks:[],start:null,due:null};
  const input=parseRequest({...reassign,changes:{state:"In progress",description:"Updated",start:""}});
  const {operation,revision}=mutation(input,task);
  assert.equal(revision,5);
  assert.deepEqual(operation.task,{...task,state:"in_progress",description:"Updated",ownerId:toId});
  assert.equal(task.ownerId,null);
  assert.throws(()=>mutation(input,{...task,ownerId:id}));
  assert.equal(mutation(parseRequest(update),task).operation.task.ownerId,null);
  const post=mutation(parseRequest({...base,action:"task.comment.post",text:"OK"}),task);
  assert.equal(post.operation.clientVisible,false);
  assert.equal(post.operation.taskId,id);
  assert.equal(post.operation.authorId,undefined);
});
