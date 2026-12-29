// In-memory portal with a local issuer and mail sink. No external requests.
import {readFileSync} from "node:fs";
import {Miniflare,convertV4MiniflareOptions,Response} from "miniflare";
import {generateKeyPair,exportJWK,SignJWT} from "jose";
import {createPlan,encodePlan} from "../src/plan.mjs";
import {portalBundle} from "./portal-bundle.mjs";
import {portalTabs,profileKey} from "./portal-profile.mjs";
import {prepare} from "./request.mjs";
import {checksum,decompose,storeFiles} from "./storage.mjs";

export const owner="owner@example.org";
export const guest="new+guest@example.org";
const people=Array.from({length:10},(_,i)=>({type:"human",name:"Teammate "+(i+1),role:"Partner"}));
const viewers=people.map((_,i)=>"viewer"+(i+1)+"@example.org");

function sample(companySubdomain,logo){
  const plan=createPlan("Sample","2026-12");
  plan.team=people;
  plan.tasks=[{id:"item",kind:"work",status:"Planned",start:"2026-12-01",end:"2026-12-10",needs:[],
    notes:"PRIVATE notes",name:"Site visit",group:"Launch",lead:"PRIVATE lead",assignee:""}];
  plan.library={folders:[],items:Array.from({length:5},(_,i)=>({id:"doc"+i,title:"Handout "+i,
    filename:"Guide"+i+".pdf",data:btoa("%PDF-1.4 file"+i)}))};
  return prepare({action:"portal",companySubdomain,logo,owner,ownerName:"Owner",client:"Example Studio",project:"Studio Launch",
    month:"2026-12",members:viewers.map(email=>({email,role:"viewer"})),accent:"#2451cc",header:"#213650",
    portal:{brief:"Studio review",snapshot:encodePlan(plan,"draft"),tasks:["item"],
      people:people.map(p=>p.name),files:plan.library.items.map(doc=>doc.id)}},owner);
}

export async function portalFixture({audience="guest",mail=true,shell,companySubdomain,alternate,logo,reviewGroup}={}){
  const {plan,profile,target:{slug,host,client}}=sample(companySubdomain,logo);
  if(shell)profile.colors.shell=shell;
  if(reviewGroup)profile.review.workspace.team[0].teamGroup=reviewGroup;
  const bytes=new TextEncoder().encode(JSON.stringify(profile)),digest=await checksum(bytes);
  const origin="https://"+host,issuer="https://example.cloudflareaccess.com";
  const {privateKey,publicKey}=await generateKeyPair("RS256");
  const jwk={...await exportJWK(publicKey),kid:"test",alg:"RS256",use:"sig"};
  const mf=new Miniflare(convertV4MiniflareOptions({
    modules:true,script:await portalBundle(),compatibilityDate:"2026-08-01",
    d1Databases:["DB"],r2Buckets:["FILES"],
    ...(mail?{email:{send_email:[{name:"PROJECT_INVITES",allowed_sender_addresses:["projects@example.org"],
      allowed_destination_addresses:[guest]}]}}:{}),
    bindings:{PORTAL_DIGEST:digest,ACCESS_ISSUER:issuer,ACCESS_AUD:"owner",VIEW_AUD:"view",WORKSPACE_OWNER:owner,
      ...(alternate?{WEB_OWNER_ALTERNATE:alternate}:{}),...(audience?{PORTAL_GUEST_AUD:audience}:{}),...(mail?{INVITE_FROM:"projects@example.org"}:{})},
    outboundService(req){
      if(req.url!==issuer+"/cdn-cgi/access/certs")throw Error("Unexpected external request");
      return Response.json({keys:[jwk]});
    }
  }));
  try{
    const db=await mf.getD1Database("DB"),files=await mf.getR2Bucket("FILES");
    await files.put(profileKey(digest),bytes);
    for(const name of ["schema","activity","manager","portal","profile"]){
      const sql=readFileSync(new URL(name+".sql",import.meta.url),"utf8");
      for(const statement of sql.trim().split(/;\n\n/))await db.prepare(statement).run();
    }
    const initial=await decompose(plan,slug);
    await storeFiles(files,initial.files);
    await db.prepare("INSERT INTO projects(slug,client,revision,document,active) VALUES(?,?,'v1',?,1)").bind(slug,client,initial.document).run();
    await db.prepare("INSERT INTO members VALUES(?,?,'owner',1)").bind(slug,owner).run();
    for(const [i,email] of viewers.entries()){
      const tabs=i===0?["team","gantt"]:i===1?portalTabs.slice(0,4):null;
      await db.prepare("INSERT INTO viewer_access(project,email,member,tabs) VALUES(?,?,?,?)")
        .bind(slug,email,tabs?"":null,tabs?JSON.stringify(tabs):null).run();
      await db.prepare("INSERT INTO project_signin_links(project,email,member,link_id) VALUES(?,?,?,?)")
        .bind(slug,email,people[i].name,"link"+i).run();
    }
    const editor="/projects/"+slug,access=editor+"/permissions",view="/"+slug+"/",shared="/shared"+view;
    async function send(path,email=owner,body,aud="owner",from=origin,accept="text/html"){
      const token=await new SignJWT({type:"app",sub:email===owner?"owner-id":"viewer-id",email,iss:issuer,aud:[aud]})
        .setIssuedAt().setExpirationTime("10m").setProtectedHeader({alg:"RS256",kid:"test"}).sign(privateKey);
      const headers={Accept:accept,"Cf-Access-Jwt-Assertion":token,Origin:from,"Content-Type":"application/json"};
      return mf.dispatchFetch(origin+path,{method:body?"POST":"GET",headers,body:JSON.stringify(body),redirect:"manual"});
    }
    const read=async()=>await (await send(access)).json();
    const entry={action:"grantHuman",member:"Casey Taylor",role:"Producer",projectRevision:"v1",
      email:guest,accessRole:"viewer",tabs:["team"],sendInvite:true};
    const grant=(patch={})=>send(access,owner,{...entry,...patch});
    const open=(path=shared,email=guest)=>send(path,email,undefined,"guest");
    return {db,files,origin,slug,client,profile,editor,access,view,shared,viewers,send,read,grant,entry,open,dispose:()=>mf.dispose()};
  }catch(error){await mf.dispose();throw error}
}
