import {operatorRequest} from "./operator-request.mjs";
import {isDeepStrictEqual as same} from "node:util";
import {pilot} from "./account.mjs";

export function verifyGuestRule(rule,policy,id){
  if(!policy||!id||rule.id!==policy||rule.decision!=="allow"||!same(rule.include,[{login_method:{id}}])||
     rule.exclude?.length||rule.require?.length||rule.isolation_required||rule.approval_required)
    throw Error("Expected guest email verification");
}

// Optional operator registration. Releases never create an Access app or edit
// login rules. One verified sign-in path serves all shared base plans.
export async function guestAccess(api,registration,issuer,request,portal){
  const {app,policy,audience}=registration;
  if(![app,policy,audience].every(id=>typeof id==="string"&&/^[a-z0-9-]{1,128}$/i.test(id)))
    throw Error("Invalid guest registration");
  const host=portal?.target.host??pilot.host;
  const domain=host+"/shared";
  const site=await api("/access/apps/"+app);
  if(site.id!==app||site.aud!==audience||site.domain!==domain||site.type!=="self_hosted"||
     site.app_launcher_visible!==false||site.session_duration!=="8h"||
     site.policies?.length!==1||site.policies[0].id!==policy||
     site.allowed_idps?.length!==1||site.destinations?.some(d=>d.uri!==domain)||
     site.self_hosted_domains?.some(name=>name!==domain))throw Error("Unexpected guest Access application");
  const [id]=site.allowed_idps;
  const providers=await api("/access/identity_providers");
  const rule=await api("/access/policies/"+policy);
  if(!id||!providers.some(p=>p.id===id&&p.type==="onetimepin"))throw Error("Missing guest email provider");
  verifyGuestRule(rule,policy,id);
  const paths=portal?["/","/"+portal.target.slug+"/","/"+portal.target.slug,"/"+portal.target.slug+"/index.html","/"+portal.target.slug+"/workspace",
    ...Object.keys(portal.pdf)]:["/join/00000000-0000-0000-0000-000000000000","/api","/plans/w-"+"0".repeat(64)];
  for(const path of paths){
    const res=await operatorRequest("https://"+domain+path,{redirect:"manual"},request);
    const location=res.headers.get("location");
    const login=location&&new URL(location);
    if(![302,303,307,308].includes(res.status)||!login||login.origin!==issuer||
       login.pathname!=="/cdn-cgi/access/login/"+host||login.searchParams.get("kid")!==audience)
      throw Error("Guest sign-in redirect not verified");
  }
  return audience;
}
