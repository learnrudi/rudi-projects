import {readFileSync} from "node:fs";
import {fixture,issuer,owner} from "./mcp-fixture.mjs";
import {checksum} from "./storage.mjs";
import {portalTabs,profileKey} from "./portal-profile.mjs";

export const alternate="second@example.org",host="https://workspace-mcp.learnrudi.com";
export async function identityFixture(t,writer=false){
  const portal={host:"demo.learnrudi.com",client:"example",slug:"demo-plan"};
  const document={version:1,...portal,meetings:[],pdf:{},review:{workspace:{documents:[]},
    tabs:Object.fromEntries(portalTabs.map(tab=>[tab,"view"]))}};
  const bytes=new TextEncoder().encode(JSON.stringify(document));
  const digest=await checksum(bytes);
  const route={...portal,id:crypto.randomUUID(),digest,owner,issuer,name:"Example Studio"};
  const extra={MCP_ALTERNATE:alternate,MCP_GENERATION:crypto.randomUUID(),MCP_PORTAL:JSON.stringify(route)};
  if(writer){
    const {writerPin}=await import("./remote-mcp/portal-writer.mjs");
    extra.MCP_PORTAL_WRITER=await writerPin({...extra,MCP_AUD:"remote"});
  }
  const setup=await fixture(t,"owner",extra);
  const db=await setup.mf.getD1Database("DB"),peer=await setup.mf.getD1Database("PORTAL_DB");
  for(const [store,files] of [[db,["schema","workspace","manager","activity","agent-activity","remote-mcp/identity"]],[peer,["schema"]]]){
    for(const file of files){
      const sql=readFileSync(new URL(file+".sql",import.meta.url),"utf8");
      for(const statement of sql.trim().split(/;\n\n/))await store.prepare(statement).run();
    }
  }
  const bucket=await setup.mf.getR2Bucket("PORTAL_FILES");
  await bucket.put(profileKey(digest),bytes);
  await db.prepare("INSERT INTO workspace_memberships(id,issuer,email,role,name,host,slug,project,portfolio) VALUES(?,?,?,'owner',?,?,?,'',1)")
    .bind(route.id,issuer,owner,route.name,portal.host,portal.slug).run();
  async function visit(email,body,headers={Origin:host,"Sec-Fetch-Site":"same-origin","Content-Type":"application/x-www-form-urlencoded"},claims={}){
    return setup.mf.dispatchFetch(host+"/identity",{redirect:"manual",method:body===undefined?"GET":"POST",
      headers:{
        "Cf-Access-Jwt-Assertion":await setup.token(email,claims),...headers},body});
  }
  return {...setup,db,peer,bucket,route,visit};
}
