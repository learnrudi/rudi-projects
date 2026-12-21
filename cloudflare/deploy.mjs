import {pilot} from "./account.mjs";
import {workerBundle} from "./bundle.mjs";
import {checksum} from "./storage.mjs";
import {query} from "./provision.mjs";

const root="/workers/scripts/"+pilot.worker;
export const address="https://"+pilot.host+"/projects/"+pilot.slug;

function metadata(db,access){
  const vars={CLIENT:pilot.client,HOST:pilot.host};
  if(access)Object.assign(vars,{ACCESS_ISSUER:access.issuer,ACCESS_AUD:access.audience});
  return {
    main_module:"worker.mjs",compatibility_date:"2026-08-01",
    bindings:[
      {type:"d1",name:"DB",id:db},{type:"r2_bucket",name:"FILES",bucket_name:pilot.bucket},
      ...Object.entries(vars).map(([name,text])=>({name,type:"plain_text",text}))
    ]
  };
}

export async function upload({api},{state,save},access){
  if(!state.seeded||!state.db||!state.bucketCreated)throw Error("Storage verification required");
  if(!access&&(state.domain||state.live||state.configured))throw Error("Cannot stage over an activated Worker");
  const source=await workerBundle();
  const config=metadata(state.db,access);
  const build=await checksum(new TextEncoder().encode(JSON.stringify(config)+source));
  if(state.build!==build){
    if(state.domain)throw Error("An attached Worker requires separate update approval");
    const current=(await api("/workers/scripts")).find(w=>w.id===pilot.worker);
    if(current?.etag!==state.workerTag||Boolean(current)!==Boolean(state.workerTag))throw Error("Worker changed during activation");
    const body=new FormData();
    body.set("metadata",JSON.stringify(config));
    body.set("worker.mjs",new Blob([source],{type:"application/javascript+module"}),"worker.mjs");
    const deployed=await api(root,{method:"PUT",body});
    if(!deployed.etag||deployed.id!==pilot.worker)throw Error("Unexpected Worker receipt");
    save({workerTag:deployed.etag,build,configured:Boolean(access)});
    await api(root+"/subdomain",{method:"POST",body:{enabled:false,previews_enabled:false}});
  }
  const flags=await api(root+"/subdomain");
  if(flags.enabled!==false||flags.previews_enabled!==false)throw Error("Alternate Worker routes must be disabled");
  const settings=await api(root+"/settings");
  for(const expect of config.bindings){
    const item=settings.bindings.find(row=>row.name===expect.name);
    if(!item||Object.keys(expect).some(key=>item[key]!==expect[key]))throw Error("Binding mismatch for "+expect.name);
  }
  console.log("Worker verified with D1 and R2. Public development and version URLs disabled.");
}

export async function attach({api},{state,save},zone){
  if(!state.configured||!state.app||!state.policy)throw Error("Access verification required");
  if(state.domain)return;
  const origins=[{hostname:pilot.host,zone_id:zone.id,enabled:true,previews_enabled:false}];
  const change=await api(root+"/domains/changeset?replace_state=true",{method:"POST",body:origins});
  if(change.conflicting.length||change.removed.length||change.updated.length||
     change.added.length!==1||change.added[0].hostname!==pilot.host)
    throw Error("Unsafe hostname change. Check DNS, existing routes and domain ownership.");
  await api(root+"/domains/records",{method:"PUT",body:{origins,override_scope:false,
    override_existing_origin:false,override_existing_dns_record:false}});
  const bound=(await api("/workers/domains")).find(d=>d.hostname===pilot.host);
  if(!bound?.id||bound.service!==pilot.worker||bound.zone_id!==zone.id)throw Error("Could not confirm the hostname");
  save({domain:bound.id});
}

export async function release({api,email},{state,save},access,probe=fetch){
  if(!state.configured||!state.domain||!state.policy||!state.app)throw Error("Private route verification required");
  const result=await probe(address,{redirect:"manual",signal:AbortSignal.timeout(12000)});
  const to=result.headers.get("location");
  if(![302,303,307].includes(result.status)||!to||new URL(to).origin!==access.issuer||
     !new URL(to).pathname.startsWith("/cdn-cgi/access/login/"+pilot.host))
    throw Error("Owner sign-in redirect has not been verified");
  const sql=(statement,params)=>query(api,state.db,statement,params);
  if(!state.live){
    await sql(`UPDATE projects SET active=1 WHERE slug=? AND client=? AND active=0 AND revision=?
      AND EXISTS (SELECT 1 FROM members WHERE project=projects.slug AND email=? AND role='owner' AND enabled=1)`,
      [pilot.slug,pilot.client,state.initial,email]);
  }
  const [row]=await sql("SELECT active FROM projects WHERE slug=? AND client=?",[pilot.slug,pilot.client]);
  if(row?.active!==1)throw Error("Project is disabled");
  save({live:true});
  console.log("Sign-in required at",address);
}
