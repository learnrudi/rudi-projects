import {inviteBindings,registeredSender} from "./invite-sender.mjs";
import {operatorRequest} from "./operator-request.mjs";
import {pilot} from "./account.mjs";
import {checksum} from "./storage.mjs";
import {query} from "./provision.mjs";

const projectURL=target=>"https://"+target.host+"/projects/"+target.slug;
export const address=projectURL(pilot);

// The default response covers just ten deployments. Ask for the complete
// retained history and keep the account client's partial-list rejection.
export {deployedVersion as livePilotVersion} from "./provision.mjs";

export function metadata(db,access,target,workspace){
  const vars={CLIENT:target.client,HOST:target.host};
  if(workspace){
    if(target.host!==pilot.host||!workspace.WORKSPACE_AUD||workspace.WORKSPACE_AUD===access?.audience||
      workspace.WORKSPACE_DOMAIN!==pilot.zone||!workspace.WORKSPACE_OWNER)throw Error("Expected dedicated workspace settings");
    const {WORKSPACE_OWNER,WORKSPACE_AUD,WORKSPACE_DOMAIN}=workspace;
    Object.assign(vars,{WORKSPACE_OWNER,WORKSPACE_AUD,WORKSPACE_DOMAIN});
    if(workspace.WEB_OWNER_ALTERNATE)vars.WEB_OWNER_ALTERNATE=workspace.WEB_OWNER_ALTERNATE;
    if(workspace.TASK_MANAGER==="1")vars.TASK_MANAGER="1";
    if(workspace.INVITE_FROM!==undefined&&(!workspace.SHARED_AUD||!registeredSender(workspace.INVITE_FROM)))
      throw Error("Unexpected workspace invitation sender");
    if(workspace.SHARED_AUD){
      if(target.client!==pilot.client||[access?.audience,WORKSPACE_AUD].includes(workspace.SHARED_AUD))
        throw Error("Guest audience must be separate");
      vars.SHARED_AUD=workspace.SHARED_AUD;
    }
  }
  if(target.client!==pilot.client)vars.PROJECT_ROLES="v1";
  if(access)Object.assign(vars,{ACCESS_ISSUER:access.issuer,ACCESS_AUD:access.audience});
  return {
    main_module:"worker.mjs",compatibility_date:"2026-08-01",
    bindings:[
      {type:"d1",name:"DB",id:db},{type:"r2_bucket",name:"FILES",bucket_name:target.bucket},
      ...Object.entries(vars).map(([name,text])=>({name,type:"plain_text",text})),
      ...(workspace?.INVITE_FROM?inviteBindings(workspace.INVITE_FROM):[])
    ]
  };
}

export function workerBody(config,source){
  const body=new FormData();
  body.set("metadata",JSON.stringify(config));
  body.set("worker.mjs",new Blob([source],{type:"application/javascript+module"}),"worker.mjs");
  return body;
}

export function upload(connection,receipt,access){
  return publishWorker(connection,receipt,access,false);
}

// The original pilot has its own explicit operator action. Launch never redeploys a live Worker.
export async function updatePilotEditor(connection,receipt,access,workspace){
  const {state}=receipt;
  if(connection.target||!state.live||!state.configured||!state.domain||!state.workerTag||!access?.audience)
    throw Error("Expected the attached RUDI pilot");
  await checkWorker(connection,state,access);
  if(state.workspaceActive&&!workspace)throw Error("Use the workspace release command for this pilot");
  await publishWorker(connection,receipt,access,true,workspace);
}

async function publishWorker(operator,{state,save},access,approvedPilotUpdate,workspace){
  const {api,target=pilot}=operator;
  const root="/workers/scripts/"+target.worker;
  if(!state.seeded||!state.db||!state.bucketCreated)throw Error("Storage verification required");
  if(!access&&(state.domain||state.live||state.configured))throw Error("Cannot stage over an activated Worker");
  const {workerBundle}=await import("./bundle.mjs");
  const source=await workerBundle();
  const config=metadata(state.db,access,target,workspace);
  const build=await checksum(new TextEncoder().encode(JSON.stringify(config)+source));
  if(state.build!==build){
    if(state.domain&&!approvedPilotUpdate)throw Error("An attached Worker requires separate update approval");
    const current=(await api("/workers/scripts")).find(w=>w.id===target.worker);
    if(current?.etag!==state.workerTag||Boolean(current)!==Boolean(state.workerTag))throw Error("Worker changed during activation");
    if(approvedPilotUpdate){
      const {requireProduction}=await import("./production-approval.mjs");
      await requireProduction(operator,source);
    }
    const body=workerBody(config,source);
    const deployed=await api(root,{method:"PUT",body});
    if(!deployed.etag||deployed.id!==target.worker)throw Error("Unexpected Worker receipt");
    save({workerTag:deployed.etag,build,configured:Boolean(access)});
    if(!approvedPilotUpdate)await api(root+"/subdomain",{method:"POST",body:{enabled:false,previews_enabled:false}});
  }
  await checkWorker({api,target},state,access,workspace);
}

export async function checkWorker({api,target=pilot},state,access,workspace,live){
  const root="/workers/scripts/"+target.worker;
  const config=metadata(state.db,access,target,workspace);
  const flags=await api(root+"/subdomain");
  if(flags.enabled!==false||flags.previews_enabled!==false)throw Error("Alternate Worker routes must be disabled");
  // /settings can describe the latest upload even at zero traffic. A release
  // supplies the active version. Provisioning also runs before traffic exists.
  const settings=live??await api(root+"/settings");
  verifyBindings(settings.bindings,config.bindings,!!workspace||target.client!==pilot.client);
  console.log("Worker verified with D1 and R2. Public development and version URLs disabled.");
}

export function verifyBindings(actual,expected,exact=true){
  if(!Array.isArray(actual)||exact&&actual.length!==expected.length)throw Error("Unrecognized Worker bindings");
  for(const expect of expected){
    const item=actual.find(row=>row.name===expect.name);
    if(!item||Object.keys(expect).some(key=>Array.isArray(expect[key])
      ?JSON.stringify(item[key])!==JSON.stringify(expect[key]):item[key]!==expect[key]))
      throw Error("Binding mismatch for "+expect.name);
    if(expect.type==="send_email"&&(item.destination_address||item.allowed_destination_addresses?.length))
      throw Error("Unexpected invitation recipient restriction");
  }
}

export async function previewDomain({api,target=pilot},zone){
  const root="/workers/scripts/"+target.worker;
  const origins=[{hostname:target.host,zone_id:zone.id,enabled:true,previews_enabled:false}];
  const change=await api(root+"/domains/changeset?replace_state=true",{method:"POST",body:origins});
  if(change.conflicting.length||change.removed.length||change.updated.length||
     change.added.length!==1||change.added[0].hostname!==target.host)
    throw Error("Unsafe hostname change. Check DNS, existing routes and domain ownership.");
  return origins;
}

export async function attach({api,target=pilot},{state,save},zone){
  const root="/workers/scripts/"+target.worker;
  if(!state.configured||!state.app||!state.policy)throw Error("Access verification required");
  if(state.domain)return;
  const origins=await previewDomain({api,target},zone);
  await api(root+"/domains/records",{method:"PUT",body:{origins,override_scope:false,
    override_existing_origin:false,override_existing_dns_record:false}});
  const bound=(await api("/workers/domains")).find(d=>d.hostname===target.host);
  if(!bound?.id||bound.service!==target.worker||bound.zone_id!==zone.id)throw Error("Could not confirm the hostname");
  save({domain:bound.id});
}

export async function verifyGate(target,access,probe=fetch){
  await checkLogin(projectURL(target),target,access,probe);
  if(target.host===target.client+"."+pilot.zone)await checkLogin("https://"+target.host+"/",target,access,probe);
}

async function checkLogin(address,target,access,probe){
  const result=await operatorRequest(address,{redirect:"manual"},probe);
  const to=result.headers.get("location");
  if(![302,303,307].includes(result.status)||!to||new URL(to).origin!==access.issuer||
     new URL(to).pathname!=="/cdn-cgi/access/login/"+target.host)
    throw Error("Owner sign-in redirect has not been verified");
}

export async function release({api,email,target=pilot},{state,save},access,probe=fetch){
  const address=projectURL(target);
  if(!state.configured||!state.domain||!state.policy||!state.app)throw Error("Private route verification required");
  await verifyGate(target,access,probe);
  const sql=(statement,params)=>query(api,state.db,statement,params);
  if(!state.live){
    await sql(`UPDATE projects SET active=1 WHERE slug=? AND client=? AND active=0 AND revision=?
      AND EXISTS (SELECT 1 FROM members WHERE project=projects.slug AND email=? AND role='owner' AND enabled=1)`,
      [target.slug,target.client,state.initial,email]);
  }
  const [row]=await sql("SELECT active FROM projects WHERE slug=? AND client=?",[target.slug,target.client]);
  if(row?.active!==1)throw Error("Project is disabled");
  save({live:true});
  console.log("Sign-in required at",address);
}
