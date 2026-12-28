import {readFileSync} from "node:fs";
import {isDeepStrictEqual} from "node:util";
import {verifyPolicy} from "../access.mjs";
import {pilot} from "../account.mjs";
import {primaryCheckout} from "../portal-home.mjs";
import {coversHost} from "../provision.mjs";
import {checksum} from "../storage.mjs";

export const target=Object.freeze({host:"workspace-mcp-staging.learnrudi.com",worker:"rudi-workspace-mcp-staging"});
export const label="RUDI Workspace MCP staging 0.9.21";
export const oauth={
  enabled:true,
  grant:{access_token_lifetime:"5m",session_duration:"8h"},
  dynamic_client_registration:{
    enabled:true,allow_any_on_localhost:false,allow_any_on_loopback:false,
    allowed_uris:[
      "https://claude.ai/api/mcp/auth_callback",
      "https://chatgpt.com/connector_platform_oauth_redirect",
      "https://chatgpt.com/connector/oauth/*"
    ]
  }
};

// The owner connector has its own grant lifetime. Browser Access and
// staging retain their independent sessions.
export const ownerOAuth={...oauth,grant:{...oauth.grant,session_duration:"336h"}};

// Match the original approved RUDI account without opening a plan or changing the journal.
export async function ownerReceipt({account,email}){
  const file=new URL("private/cloudflare-rudi.local.json",primaryCheckout());
  const state=JSON.parse(readFileSync(file,"utf8"));
  const key=await checksum(new TextEncoder().encode(JSON.stringify([pilot,account,email])));
  if(state.key!==key||!state.policy||!state.live||!state.workspaceApp)
    throw Error("Check the RUDI owner and original pilot receipt.");
  return state.policy;
}

export const codeCallback="http://localhost:38297/callback";
const staging={target,label};
export function checkApp(app,policy,{target,label}=staging){
  if(app.type!=="self_hosted"||!app.id||!app.aud||app.name!==label||app.domain!==target.host||
    app.app_launcher_visible!==false||app.policies?.length!==1||app.policies[0].id!==policy||
    app.destinations?.some(d=>d.uri!==target.host||d.type!=="public")||
    app.self_hosted_domains?.some(h=>h!==target.host))throw Error("Unexpected staging Access configuration.");
  const settings=app.oauth_configuration;
  const dcr=settings?.dynamic_client_registration;
  const expected=[...oauth.dynamic_client_registration.allowed_uris];
  if(target.host==="workspace-mcp.learnrudi.com"&&target.worker==="rudi-workspace-mcp-owner"&&
     dcr?.allowed_uris?.includes(codeCallback))expected.push(codeCallback);
  if(!settings?.enabled||!dcr?.enabled||dcr.allow_any_on_localhost||dcr.allow_any_on_loopback||
    !isDeepStrictEqual([...(dcr.allowed_uris??[])].sort(),expected.sort()))
    throw Error("Managed OAuth or callback allowlist was not verified.");
}

export async function inventory({api,email,account},policy,destination=staging){
  const {target,label}=destination;
  const [zones,org,rule,apps,domains,workers]=await Promise.all([
    api("/zones?account.id="+account+"&name="+pilot.zone),api("/access/organizations"),
    api("/access/policies/"+policy),api("/access/apps?per_page=100"),api("/workers/domains"),api("/workers/scripts")
  ]);
  verifyPolicy(rule,email);
  const zone=zones.find(z=>z.name===pilot.zone&&z.status==="active"&&z.account.id===account)?.id;
  if(!zone||!/^[-a-z0-9]+\.cloudflareaccess\.com$/.test(org.auth_domain))throw Error("Unverified RUDI zone or issuer.");
  const matches=apps.filter(app=>coversHost(app,target.host)||app.name===label);
  if(matches.length>1)throw Error("MCP Access conflict.");
  const app=matches.length?await api("/access/apps/"+matches[0].id):null;
  const selected=app?.policies?.[0]?.id;
  if(app&&selected!==policy&&destination.authorizePair){
    await destination.authorizePair(api,selected,app);
    checkApp(app,selected,destination);
  }else if(app)(destination.check??checkApp)(app,policy,destination);
  const routes=await api("/zones/"+zone+"/workers/routes");
  if(routes.some(r=>coversHost({domain:r.pattern},target.host)||r.script===target.worker))
    throw Error("Unexpected Worker route.");
  const names=domains.filter(d=>d.hostname===target.host||d.service===target.worker);
  const domain=names[0],worker=workers.find(w=>w.id===target.worker);
  if(names.length>1||domain&&(!worker||!app||domain.hostname!==target.host||
    domain.service!==target.worker||domain.zone_id!==zone||domain.environment!=="production"||
    domain.previews_enabled||domain.enabled===false))throw Error("Unexpected MCP hostname.");
  if(worker&&!app)throw Error("MCP Worker name in use.");
  return {zone,issuer:"https://"+org.auth_domain,app,worker,domain};
}
