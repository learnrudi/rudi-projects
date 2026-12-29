import {readFileSync} from "node:fs";
import {primaryCheckout} from "../portal-home.mjs";
import {activeClient,folderTarget,verifyHosted} from "../client-folders.mjs";
import {signature} from "../client-access.mjs";
import {registeredTarget} from "../request.mjs";
import {query} from "../provision.mjs";
import {verifyBindings} from "../deploy.mjs";
import {validId} from "../workspace-clients.mjs";
import {campaignSchema} from "./outreach-schema.mjs";
import {releaseOwner,reviewedBuild} from "./owner-release.mjs";

const previous="6ef8211c21f5cbfef95883aaa5cc77f2fdc132e4aa4da1579b5b46453fc37dde";
const plain=(name,text)=>({type:"plain_text",name,text});
const field=(bindings,key)=>bindings.find(b=>b.name===key)?.text;
export function enrollment(input,scope,bindings){
  const allowed=["client","owner","slug","type","access","from","previousBuild","proof"];
  if(!input||Object.keys(input).some(k=>!allowed.includes(k))||!validId(input.from)||
     !["read","write"].includes(input.access)||input.type!=="campaign"||
     ![previous,reviewedBuild].includes(input.previousBuild)||input.access==="write"&&input.previousBuild!==reviewedBuild)
    throw Error("Use the verified retained version and reviewed build. Enroll the reader before the writer.");
  const selection=folderTarget(input,scope);
  if(![field(bindings,"MCP_OWNER"),field(bindings,"MCP_ALTERNATE")].includes(selection.owner))
    throw Error("The exact campaign owner must have an approved Owner MCP sign-in.");
  return selection;
}

export function campaignBindings(bindings,selection,state,identity){
  const {slug,client,clientName:name,owner}=selection;
  const {organization,id}=identity;
  const {host,bucket}=registeredTarget(client,slug,state);
  if(!validId(organization)||!validId(id)||organization===id||!state.db||!bucket||
    bindings.some(b=>b.id===state.db||b.bucket_name===bucket)||
    bindings.some(b=>b.name==="MCP_PORTAL"&&JSON.parse(b.text).id===organization))
    throw Error("Verify separate owner, storage and campaign identities.");
  const route={organization,id,client,slug,name,host,owner,issuer:field(bindings,"ACCESS_ISSUER"),
    audience:field(bindings,"MCP_AUD"),generation:field(bindings,"MCP_GENERATION")};
  return [{type:"d1",name:"OUTREACH_DB",id:state.db},{type:"r2_bucket",name:"OUTREACH_FILES",bucket_name:bucket},
    plain("MCP_OUTREACH",JSON.stringify(route))];
}

export function transition(input,bindings,reader,identity){
  const writer=input.access==="write";
  return {baseline:{id:input.from,digest:input.previousBuild},
    bindings:writer?[...bindings,...reader]:bindings,
    additions:writer?[plain("MCP_OUTREACH_WRITER",identity.organization+"/"+identity.id)]:reader};
}

export function inspectEnrollment(live,bindings,selection,state,identity){
  const previousBuild=field(live.bindings,"MCP_BUILD");
  const reader=field(live.bindings,"MCP_OUTREACH");
  const writer=field(live.bindings,"MCP_OUTREACH_WRITER");
  if(!validId(live.id)||![previous,reviewedBuild].includes(previousBuild)||reader&&previousBuild!==reviewedBuild)
    throw Error("Reconcile the deployed Owner release first.");
  const expected=[...bindings,plain("MCP_BUILD",previousBuild)];
  if(reader)expected.push(...campaignBindings(bindings,selection,state,identity));
  if(writer&&reader)expected.push(plain("MCP_OUTREACH_WRITER",identity.organization+"/"+identity.id));
  verifyBindings(live.bindings,expected);
  return {...identity,from:live.id,previousBuild,access:writer?"write":reader?"read":"none"};
}

export async function configureOutreach({operator,target,bindings,mode,recheck,live}){
  const input=JSON.parse(readFileSync(0,"utf8"));
  const checking=mode==="--inspect-outreach-owner";
  if(checking&&Object.keys(input).sort().join()!=="client,owner,slug,type")throw Error("Check the original folder fields.");
  const selection=enrollment(checking?{...input,access:"read",from:live.id,previousBuild:field(live.bindings,"MCP_BUILD")}:input,
    activeClient(),bindings);
  const {journal}=await import(new URL("cloudflare/journal.mjs",primaryCheckout()));
  const store=journal(selection.client);
  const inspect=async()=>{
    await recheck();
    const record=store.read(),state=record.resources;
    const {bucket}=registeredTarget(selection.client,selection.slug,state);
    if(!state?.db||!bucket||bindings.some(b=>b.id===state.db||b.bucket_name===bucket))
      throw Error("Verify isolated campaign storage.");
    const link=await verifyHosted(operator,record,selection,field(bindings,"ACCESS_ISSUER"));
    if(signature(store.read())!==signature(record))throw Error("Campaign registration changed.");
    const run=(sql,params)=>query(operator.api,state.db,sql,params);
    const identity=await campaignSchema(run,selection);
    const proof=signature([selection,link,identity,input.from,input.previousBuild,reviewedBuild,input.access,bindings]);
    return {run,identity,proof,state};
  };
  const {identity,proof,state,run}=await inspect();
  if(checking)return console.log(JSON.stringify(inspectEnrollment(live,bindings,selection,state,identity)));
  if(!["--plan-outreach-owner","--verify-outreach-owner"].includes(mode)&&input.proof!==proof)
    throw Error("Review the exact current enrollment plan first.");
  const verify=async()=>{
    if((await inspect()).proof!==proof)throw Error("Enrollment changed during review.");
  };
  const result={...identity,access:input.access,proof,build:reviewedBuild};
  if(identity.pending.length){
    if(input.access!=="read"||live.id!==input.from)throw Error("Verify the approved reader baseline.");
    verifyBindings(live.bindings,[...bindings,plain("MCP_BUILD",input.previousBuild)]);
    if(mode==="--plan-outreach-owner")return console.log(JSON.stringify(result));
    if(mode!=="--prepare-outreach-owner")throw Error("Review the schema and identity plan first.");
    await verify();
    const checked=await campaignSchema(run,selection,true);
    if(checked.pending.length)throw Error("Incomplete identity and receipt schema.");
    return console.log(JSON.stringify({...checked,reviewAgain:true}));
  }
  if(mode==="--prepare-outreach-owner")throw Error("Already prepared. Request a fresh plan.");
  const reader=campaignBindings(bindings,selection,state,identity);
  const release=transition(input,bindings,reader,identity);
  await releaseOwner({operator,target,...release,mode:mode.replace("-outreach-","-mcp-"),recheck:verify});
  console.log(JSON.stringify(result));
}
