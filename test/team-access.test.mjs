import test from "node:test";
import assert from "node:assert/strict";
import {parseRequest} from "../src/managed-request.mjs";
import {limitsFor,checkGrant,projectMembers} from "../src/team-policy.mjs";
import {managedTasks} from "../src/managed-host.mjs";
import {page} from "../src/shell.mjs";

const memberId="10000000-0000-4000-8000-000000000002";
const tabs={overview:"view",team:"view",tasks:"edit",gantt:"view",deliverables:"hidden",analytics:"hidden",library:"hidden"};
const settings={tabs,edit:true,comments:"read",handoff:"none"};
const save={action:"team.save",memberId,policyRevision:3,projectRevision:1,settings};
test("Team accepts only complete, revisioned decisions and never browser authority",()=>{
  assert.deepEqual(parseRequest(save),save);
  for(const extra of [{actorId:memberId},{memberId:"other"},{projectRevision:0},{policyRevision:0},
      {previewAs:memberId},{settings:{...settings,internal:true}},{settings:{...settings,edit:"true"}},
      {settings:{...settings,comments:"all"}},{settings:{...settings,handoff:"forever"}},
      {settings:{...settings,tabs:{...tabs,crm:"view"}}},{settings:{...settings,tabs:{...tabs,team:"edit"}}}]){
    assert.throws(()=>parseRequest({...save,...extra}));
  }
});
test("permission management stays out of reviewed and offline exports",()=>{
  assert.match(page({connected:true}),/Save permissions/);
  for(const html of [page({reviewed:{}}),page()])assert.doesNotMatch(html,/team\.save|team\.revoke|Save permissions/);
});

test("server ceilings and member status constrain each grant independently",()=>{
  const source={role:"editor",limits:tabs,internal:true};
  const member={role:source.role,internal:true,limits:limitsFor(source,true)};
  const grant={tabs,edit:false,comments:"post",until:Date.now()+10000};
  assert.ok(checkGrant(member,grant));
  assert.ok(!checkGrant(member,{...grant,tabs:{...tabs,gantt:"edit"}}));
  assert.ok(!checkGrant(member,{...grant,tabs:{...tabs,tasks:"view"}}));
  assert.ok(!checkGrant(member,{...grant,tabs:{...tabs,extra:"view"}}));
  const project={members:[{id:memberId,role:source.role}]};
  const state={audience:{[memberId]:source},grants:{[memberId]:grant}};
  assert.equal(projectMembers(project,state,new Map()).size,0);
  const external=projectMembers(project,state,new Map([[memberId,false]])).get(memberId);
  assert.equal(external.limits.team,"hidden");
  assert.equal(external.limits.tasks,"view");
  assert.equal(external.grant,null);
  const changed={members:[{id:memberId,role:"viewer"}]};
  assert.equal(projectMembers(changed,state,new Map([[memberId,true]])).size,0);
});
test("a new policy provider cannot silently replace an existing one",async()=>{
  await assert.rejects(managedTasks("/unused",{},{
    teamPermissions:true,workspaceId:memberId,projectId:memberId,
    recordDecision:async()=>{},loadCollaboration:async()=>null
  }),/one project policy source/);
});
