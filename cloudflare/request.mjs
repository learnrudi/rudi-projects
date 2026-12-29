import {createPlan,validatePlan} from "../src/plan.mjs";
import {companyLabel,validCompanyLabel,organizationResources} from "./onboarding.mjs";
import {portalRequest} from "./portal-request.mjs";
import {pilot} from "./account.mjs";

function label(input,max){
  if(typeof input!=="string"||input.trim().length>max||!input.trim()||/[\x00-\x1F\x7f]/.test(input))
    throw Error("Check the client, project and owner names.");
  return input.trim();
}

function slugify(input,max){
  const slug=companyLabel(input);
  if(slug.length<2||slug.length>max)throw Error("Choose a longer or shorter URL name.");
  return slug;
}

function address(input){
  const email=label(input,254).toLowerCase();
  if(!/^[a-z0-9][a-z0-9._+-]*@[a-z0-9-]+(?:\.[a-z0-9-]+)*\.[a-z]{2,}$/.test(email)||email.includes(".."))
    throw Error("Use an individual email address for each member.");
  return email;
}

function grants(owner,members){
  if(!Array.isArray(members)||members.length>24)throw Error("Add up to 24 members.");
  const list=[{email:address(owner),role:"owner"}];
  for(const member of members){
    const email=address(member?.email);
    if(list.some(item=>item.email===email)||!["contributor","viewer"].includes(member.role))
      throw Error("Choose a unique member and a valid project role.");
    list.push({email,role:member.role});
  }
  return list.sort((a,b)=>a.email.localeCompare(b.email));
}

// Unversioned receipts predate the Workspace naming convention, including
// organizations already using a short host. Never infer ownership from DNS.
export function launchStyle(client,registration){
  if(client===pilot.client)return "projects";
  if(registration===undefined)return "workspace";
  if(!registration?.resources)throw Error("Incomplete launch receipt.");
  const {resourceStyle="projects"}=registration.resources;
  return resourceStyle;
}

export function registeredTarget(client,slug,state){
  return clientTarget(client,slug,state?.companySubdomain,launchStyle(client,{resources:state}));
}

export function clientTarget(client,slug,companySubdomain,style=launchStyle(client)){
  if(!/^[a-z0-9][a-z0-9-]{0,46}[a-z0-9]$/.test(client))throw Error("Invalid client identifier");
  const {worker,database,bucket}=organizationResources(client,style);
  if(companySubdomain!==undefined&&(companySubdomain!==client||!validCompanyLabel(client)))throw Error("Invalid organization subdomain");
  const host=(companySubdomain??client+"-projects")+"."+pilot.zone;
  // The brand configurator updates this origin independently of the initial reserved labels.
  if(host==="workspace.learnrudi.com"||host==="project-files.learnrudi.com")
    throw Error("Invalid organization subdomain");
  return {client,slug,worker,host,zone:pilot.zone,database,bucket};
}

export function launchClient(input){
  return slugify(label(input.client,48),48);
}

export function prepare(input,operator,registration){
  const name=label(input.client,48),project=label(input.project,80);
  const client=slugify(name,48),slug=slugify(project,80);
  if(input.companySubdomain!==undefined&&/^xn--/i.test(name))throw Error("Invalid organization subdomain");
  const target=clientTarget(client,slug,input.companySubdomain,launchStyle(client,registration));
  if(input.reviewedWorker!==undefined&&input.reviewedWorker!==target.worker)
    throw Error("Resource names changed. Review the workspace again.");
  if(client==="rudi-online")throw Error("Reserved workspace identifier");
  const type=input.initiativeType??"project";
  if(type!=="project"&&(type!=="campaign"||input.action==="portal"||client===pilot.client))
    throw Error("Only a collaborative customer workspace can start a campaign.");
  const {host}=target;
  const {action,accent,month,logo=""}=input;
  if(!["create","reuse","portal"].includes(action)||input.previewOnly)throw Error("Select a workspace for a live launch.");
  if(client===pilot.client&&(name!=="RUDI"||action!=="reuse"))throw Error("Use the existing RUDI workspace.");
  const owner=address(input.owner);
  const members=grants(owner,input.members??[]);
  if(client===pilot.client&&(owner!==operator||members.length!==1))
    throw Error("The RUDI pilot allows only the original signed-in owner.");
  const color=accent||"#116c62";
  const seed=createPlan(project,month,type,label(input.ownerName,100));
  const plan=validatePlan({...seed,
    ...(accent||logo||action==="portal"?{branding:{name,header:action==="portal"?input.header||color:color,foreground:"#ffffff",accent:color,logo}}:{}),
    team:[{...seed.team[0],role:type==="campaign"?"Campaign lead":"Project lead",access:{role:"owner",tabs:{}}},seed.team[1]]});
  const request={target,action,plan,owner,members,clientName:name,url:"https://"+host+"/projects/"+slug};
  return action==="portal"?portalRequest(request,input.portal,operator):request;
}
