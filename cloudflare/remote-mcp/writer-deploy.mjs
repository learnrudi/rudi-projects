import {readFileSync} from "node:fs";
import {primaryCheckout} from "../portal-home.mjs";
import {query} from "../provision.mjs";
import {signature} from "../client-access.mjs";
import {verifyBindings} from "../deploy.mjs";
import {releaseOwner,reviewedBuild} from "./owner-release.mjs";
import {writerPin} from "./portal-writer.mjs";
import {inspectReader} from "./reader-deploy.mjs";

// A writer transition retains the already-enrolled reader and identical
// storage. Adding another tenant or changing the Access app is out of scope.
const baseline={id:"1c28390b-285f-4b71-b8b9-b9cfb805635d",
  digest:"d12eac994c48c6b147baf749c9a4b7b1afe463dc56ef348647aaff46f71ac1d2"};

export function validateWriterPlan(mode,input,p,proof){
  if(!["--plan-writer-owner","--update-writer-owner","--verify-writer-owner","--rollback-writer-owner"].includes(mode)||
    !input||typeof input.organization!=="string"||input.organization!==p.id||
    Object.keys(input).some(k=>!["organization","proof"].includes(k)))throw Error("Specify the exact enrolled organization.");
  if(["--update-writer-owner","--rollback-writer-owner"].includes(mode)&&(!proof||input.proof!==proof))
    throw Error("Review a fresh writer plan for this organization and release.");
}

export async function configureWriter({operator,target,bindings,keep,mode,receipt,storage,recheck,field}){
  const input=JSON.parse(readFileSync(0,"utf8"));
  const p=JSON.parse(field("MCP_PORTAL"));
  validateWriterPlan("--plan-writer-owner",input,p);
  const env=Object.fromEntries(bindings.map(b=>[b.name,b.text]));
  const pin=await writerPin(env);
  const additions=[{name:"MCP_PORTAL_WRITER",type:"plain_text",text:pin}];
  let proof;
  const inspect=async()=>{
    await recheck();
    const {audiences}=await storage();
    const base={email:operator.email,db:receipt.db,issuer:env.ACCESS_ISSUER,mcp:env.MCP_AUD,
      audience:receipt.audience,workspace:receipt.workspaceAud,audiences};
    const linked=await query(operator.api,base.db,`SELECT 1 AS active FROM mcp_identity_links
      WHERE issuer=? AND owner=? AND alternate=? AND generation=? AND state='active' AND owner_subject<>alternate_subject`,
      [base.issuer,base.email,env.MCP_ALTERNATE,env.MCP_GENERATION]);
    if(linked.length!==1)throw Error("Check the linked owner sign-ins.");
    const registration=await import(new URL("cloudflare/journal.mjs",primaryCheckout()));
    const {bindings:expected,entry}=await inspectReader(operator,base,p,registration);
    verifyBindings(keep,expected);
    const objects=["projects","members","project_signin_links","viewer_access","plan_ids","assign_plan_id","edits",
      "record_edit","plan_activity","keep_activity_updates","keep_activity_deletes"];
    const rows=await query(operator.api,entry.receipt.db,`SELECT name FROM sqlite_schema WHERE name IN (${objects.map(()=>"?").join(",")})`,objects);
    if(rows.length!==objects.length)throw Error("Incomplete portal identity or audit schema.");
    const current=signature([baseline,reviewedBuild,pin,entry.previous,entry.build,entry.before.hash,entry.before.reviewed]);
    if(proof&&proof!==current)throw Error("Portal review changed during release.");
    proof=current;
    validateWriterPlan(mode,input,p,proof);
  };
  await releaseOwner({operator,target,bindings,additions,recheck:inspect,baseline,mode:mode.replace("-writer-","-mcp-")});
  console.log("Verified portal writer scope.",{proof});
}
