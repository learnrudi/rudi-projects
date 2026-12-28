import {deployedWorker} from "../provision.mjs";
import {inventory,codeCallback,checkApp} from "./staging.mjs";
import {readFileSync} from "node:fs";
import {isDeepStrictEqual as same} from "node:util";
import {primaryCheckout} from "../portal-home.mjs";
import {baseStorage} from "./owner-deploy.mjs";
import {identityBindings,identitySchema,checkPair,checkDedicated} from "./identity-policy.mjs";
import {releaseOwner} from "./owner-release.mjs";

const baseline={id:"ff4b533a-9fd5-43cc-8c96-482620577a30",
  digest:"d8af23746f7fc7a5e8509aec4a6835b374649570bd1edb0f1ca1716b609080f3"};

const target={host:"workspace-mcp.learnrudi.com",worker:"rudi-workspace-mcp-owner"};
const label="RUDI Workspace MCP owner";

export async function maintain(operator,policy,mode){
  const {api,email}=operator;
  const live=await deployedWorker(api,target);
  const field=name=>live.bindings.find(b=>b.type==="plain_text"&&b.name===name)?.text;
  const pair=checkPair({owner:field("MCP_OWNER"),alternate:field("MCP_ALTERNATE")},email);
  const authorizePair=(api,id,app)=>checkDedicated(api,id,app,pair);
  const inspect=()=>inventory(operator,policy,{target,label,authorizePair});
  const state=await inspect();
  if(!state.worker||!state.domain?.id||!state.app?.aud||state.app.policies[0].id===policy||
     state.app.aud!==field("MCP_AUD")||state.issuer!==field("ACCESS_ISSUER")||
     field("MCP_SCOPE")!=="rudi-online-owner")throw Error("Expected the paired owner release.");
  if(mode==="--inspect-maintenance-owner"){
    console.log("Paired owner MCP version.",{id:live.id,digest:field("MCP_BUILD"),bindings:live.bindings.map(b=>b.name)});
    return;
  }
  const receipt=JSON.parse(readFileSync(new URL("private/cloudflare-rudi.local.json",primaryCheckout()),"utf8"));
  const storage=async()=>{
    const base=await baseStorage(operator,state.issuer,receipt);
    if(base.audiences.includes(state.app.aud)||!await identitySchema(api,receipt.db))
      throw Error("Verify dedicated owner and identity migration.");
    return base.storage;
  };
  const bindings=[...await storage(),...await identityBindings(state.app,pair)];
  for(const name of ["MCP_OWNER","MCP_AUD","ACCESS_ISSUER","MCP_SCOPE"])
    bindings.push({name,type:"plain_text",text:field(name)});
  const recheck=async()=>{
    const end=await inspect();
    if(!same(end.app,state.app)||end.domain?.id!==state.domain.id||end.issuer!==state.issuer||
       end.zone!==state.zone||!end.worker)throw Error("Owner configuration changed.");
    await storage();
  };
  const release=mode=>releaseOwner({operator,target,bindings,mode,recheck,baseline});
  if(!mode.endsWith("-callback-owner"))return release(mode.replace("-maintenance-","-mcp-"));
  await release("--plan-mcp-owner");
  return callback({api,app:state.app,inspect,apply:mode==="--apply-callback-owner"});
}

function comparable(app){
  const copy=structuredClone(app);
  delete copy.updated_at;
  copy.oauth_configuration.dynamic_client_registration.allowed_uris.sort();
  return copy;
}

// Separate operator action. Never enable unrestricted loopback redirects.
export async function callback({api,app,inspect,apply}){
  const policy=app.policies[0].id;
  checkApp(app,policy,{target,label});
  const expected=structuredClone(app);
  const dcr=expected.oauth_configuration.dynamic_client_registration;
  if(dcr.allowed_uris.includes(codeCallback)){
    console.log("Verified Claude Code owner callback.");
    return;
  }
  if(!apply){
    console.log("Pending single owner callback.",codeCallback);
    return;
  }
  dcr.allowed_uris.push(codeCallback);
  if(!same((await inspect()).app,app))throw Error("Owner application changed.");
  const body={...expected,policies:[{id:policy,precedence:1}]};
  for(const key of ["id","aud","created_at","updated_at","uid","account_id"])delete body[key];
  await api("/access/apps/"+app.id,{method:"PUT",body});
  const next=(await inspect()).app;
  if(!same(comparable(next),comparable(expected)))throw Error("Recheck owner application before continuing.");
  console.log("Verified one added Claude Code callback and unchanged owner settings.");
}
