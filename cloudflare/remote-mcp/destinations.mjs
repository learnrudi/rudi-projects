import {z} from "zod";
import {whileAvailable} from "../recovery-gate.mjs";

// Bindings are provisioned by the deployer. A directory entry or tool argument
// cannot become a database name, bucket or host.
const destination=z.strictObject({
  id:z.uuid(),name:z.string().trim().min(1).max(120),
  binding:z.string().regex(/^ORG_[A-Z0-9_]{1,32}$/),
  origin:z.string().regex(/^https:\/\/[a-z0-9-]+\.learnrudi\.com$/)
});
const grant="organization=? AND issuer=? AND subject=? AND email=? AND enabled=1 AND can_create=1";
export async function destinations(env,user){
  if(!env.MCP_WORKSPACES)return [];
  const entries=z.array(destination).max(16).parse(JSON.parse(env.MCP_WORKSPACES));
  for(const key of ["id","binding","origin"])
    if(new Set(entries.map(d=>d[key])).size!==entries.length)throw Error("Conflicting workspace routes.");
  const result=[];
  for(const {id,name,binding,origin} of entries){
    if(env.MCP_PORTAL&&JSON.parse(env.MCP_PORTAL).id===id)throw Error("Read-only portal.");
    const DB=env[binding+"_DB"],FILES=env[binding+"_FILES"];
    if(!DB||!FILES||DB===env.DB||DB===env.PORTAL_DB||FILES===env.FILES||FILES===env.PORTAL_FILES)continue;
    const values=[id,env.ACCESS_ISSUER,user.sub,user.email];
    const check=()=>DB.withSession("first-primary").prepare(
      "SELECT revision FROM workspace_owners WHERE "+grant).bind(...values).first("revision");
    const revision=await check();
    if(!revision)continue;
    const actor={...user,grant:{sql:" AND EXISTS (SELECT 1 FROM workspace_owners WHERE "+grant+" AND revision=?)",values:[...values,revision]}};
    const target={DB,FILES,WORKSPACE_ORIGIN:origin,ORGANIZATION:id};
    result.push({info:{id,name,readOnly:false},run:fn=>whileAvailable(target,async()=>{
      if(await check()!==revision)throw Error("Owner authorization changed.");
      const response=await fn(target,actor);
      if(await check()!==revision)throw Error("Owner authorization changed.");
      return response;
    })});
  }
  return result;
}
