import {connect,checkpoint,pilot} from "./account.mjs";
import {setupAccess} from "./access.mjs";
import {inspect,query} from "./provision.mjs";
import {release} from "./deploy.mjs";

export async function verifyPilot(connection){
  const {api,email}=connection;
  const receipt=await checkpoint(connection,false);
  const {state}=receipt;
  if(!state.live||!state.policy||!state.app)throw Error("Missing original pilot receipt");
  const read=async(path,options)=>{
    if(options?.method)throw Error("Unexpected Access write");
    return api(path);
  };
  const access=await setupAccess({api:read,email},receipt);
  const apps=await read("/access/apps?per_page=100");
  const policies=await read("/access/policies?per_page=100");
  if(!apps.some(a=>a.id===state.app)||!policies.some(p=>p.id===state.policy))
    throw Error("The known Access app and policy must be visible");
  return {receipt,access};
}

export async function verify(){
  if(!process.env.PROJECTS_ACCESS_TOKEN)throw Error("Missing Access credential");
  const connection=connect();
  const {receipt,access}=await verifyPilot(connection);
  await inspect(connection,receipt);
  const {state}=receipt;
  await release(connection,{state,save(){}},access);
  const [row]=await query(connection.api,state.db,
    "SELECT active,revision,json_array_length(document,'$.tasks') AS tasks FROM projects WHERE slug=?",[pilot.slug]);
  if(!row?.active)throw Error("RUDI pilot unavailable");
  console.log("Verified live pilot and Access inventory. Original project tasks",row.tasks);
}
