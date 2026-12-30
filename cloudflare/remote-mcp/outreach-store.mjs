import {z} from "zod";
import {checksum,maxRow} from "../storage.mjs";
import {appendEvents} from "../activity.mjs";
import {servingEpoch,whileAvailable} from "../recovery-gate.mjs";
import {principal} from "./owner-identity.mjs";
import {outreachReads,outreachWrites,readOutreach,editOutreach,allowedOutreach,outreachViews} from "./outreach.mjs";

const config=z.strictObject({organization:z.uuid(),id:z.uuid(),slug:z.string().min(2).max(80),client:z.string().min(2).max(48),
  name:z.string().trim().min(1).max(120),host:z.string(),owner:z.string(),issuer:z.string(),audience:z.string(),
  generation:z.string().min(1)});
const denied={error:"Campaign or view unavailable."};
const conflict={error:"Revision or request conflict. Read the current campaign and reconcile."};
const encode=value=>new TextEncoder().encode(value);
const hash=value=>checksum(encode(JSON.stringify(value)));

// Repeat the campaign, immutable IDs and active web owner checks on the actual UPDATE and on replay.
const scope=` FROM projects p JOIN members m ON m.project=p.slug JOIN plan_ids i ON i.project=p.slug
  JOIN client_workspace_identity c ON c.client=p.client
  WHERE p.client=? AND p.slug=? AND c.organization=? AND i.plan_uuid=? AND p.active=1
    AND p.document->>'$.type'='campaign' AND m.email=? AND m.enabled=1 AND m.role='owner'`;

function campaignStore(db,p){
  const bind=[p.client,p.slug,p.organization,p.id,p.owner];
  const lookup=()=>db.prepare("SELECT p.revision,p.document"+scope).bind(...bind).first();
  async function receipt(key,fingerprint,revision){
    const row=await db.prepare("SELECT details,revision FROM plan_activity WHERE event_key=? AND project IN (SELECT p.slug"+scope+")")
      .bind(key,...bind).first();
    if(!row)return;
    const details=JSON.parse(row.details);
    if(details.fingerprint!==fingerprint)return conflict;
    return {id:p.id,recordId:details.recordId,appliedRevision:row.revision,revision,duplicate:true};
  }
  async function save(row,plan,name,args,subject,authorize){
    const {requestId,preview,...input}=args;
    const key="outreach:"+await hash([p.organization,p.id,p.owner,requestId]);
    const fingerprint=await hash([name,input]);
    const prior=await receipt(key,fingerprint,row.revision);
    if(prior)return prior;
    if(row.revision!==input.revision)return conflict;
    let change;
    try{change=editOutreach(plan,name,input)}catch{
      return {error:"Check record ID, visible views, required fields, Team owner, message, links, stage and dates. Nothing saved."};
    }
    const {document,recordId,fields,collection}=change;
    if(encode(document).length>maxRow)return {error:"Campaign too large."};
    if(preview)return {preview:true,id:p.id,revision:row.revision,action:name,fields,
      recordId:input.prospectId??input.prospect?.id??input.sequence?.id};
    const revision=crypto.randomUUID();
    const update=db.prepare(`UPDATE projects SET document=?,revision=?,edited_by=?,edited_at=?
      WHERE revision=? AND slug IN (SELECT p.slug${scope})`)
      .bind(document,revision,subject,new Date().toISOString(),row.revision,...bind);
    const event=appendEvents(p.slug,revision,[{key,details:{kind:"edit",role:"owner",source:"Campaign owner MCP",
      action:name,fields:[collection],recordId,fingerprint}}]);
    if(!await authorize())return denied;
    await db.batch([update,db.prepare(event.sql).bind(...event.params)]);
    const saved=await lookup();
    if(!saved||!allowedOutreach(JSON.parse(saved.document),name))return denied;
    const result=await receipt(key,fingerprint,saved.revision);
    if(!result||result.error)return conflict;
    return {...result,duplicate:result.appliedRevision!==revision};
  }
  return {lookup,save};
}

async function request(store,p,name,args,subject,authorize){
  const row=await store.lookup();
  if(!row)return denied;
  const plan=JSON.parse(row.document);
  if(plan.type!=="campaign")return denied;
  const views=outreachViews(plan);
  const writes=p.access==="write"?outreachWrites.filter(key=>allowedOutreach(plan,key)):[];
  if(name==="workspace_context")return {workspace:p.name,host:p.host,synthetic:false,scope:"Enrolled owner campaign",
    readOnly:!writes.length,writes,reads:outreachReads.filter(key=>allowedOutreach(plan,key)),campaignId:p.id};
  const item={id:p.id,revision:row.revision,name:plan.name,type:"campaign",role:"owner",writable:!!writes.length};
  if(name==="projects_list")return args.status?denied:{items:args.offset?[]:[item],nextOffset:null};
  if(args.id!==p.id)return denied;
  if(name==="projects_read"&&!args.includeLinks)return {...item,views,capabilities:plan.capabilities??["outreach"]};
  if(name==="projects_team"&&!args.memberName){
    const {offset=0,limit=10}=args;
    const people=(plan.team??[]).filter(m=>!args.type||args.type===m.type);
    return {id:p.id,revision:row.revision,total:people.length,offset,
      items:people.slice(offset,offset+limit).map(({name,type})=>({name,type}))};
  }
  if(writes.includes(name))return store.save(row,plan,name,args,subject,authorize);
  const result=readOutreach(plan,name,args);
  return result?{id:p.id,revision:row.revision,...result}:denied;
}

// Collaborative launches have no portal profile. Keep their route separate from existing portals.
export function campaignDestination(env,user,actor,extra){
  if(!env.MCP_OUTREACH||!actor)return;
  const p=config.parse(JSON.parse(env.MCP_OUTREACH));
  if(user.email!==p.owner)return;
  const writer=env.MCP_OUTREACH_WRITER;
  if(writer&&writer!==p.organization+"/"+p.id)throw Error("Writer mismatch.");
  p.access=writer?"write":"read";
  const DB=env.OUTREACH_DB,FILES=env.OUTREACH_FILES;
  if(!DB||!FILES||DB===env.DB||DB===env.PORTAL_DB||FILES===env.FILES||FILES===env.PORTAL_FILES||
    p.generation!==env.MCP_GENERATION||p.issuer!==env.ACCESS_ISSUER||p.audience!==env.MCP_AUD||
    p.host!==p.client+".learnrudi.com"||["rudi","rudi-online"].includes(p.client)||
    p.organization===p.id||extra.some(d=>d.info.id===p.organization)||
    env.MCP_PORTAL&&JSON.parse(env.MCP_PORTAL).id===p.organization)throw Error("Invalid campaign route.");
  return {info:{id:p.organization,name:p.name,readOnly:p.access==="read"},run:(name,args)=>whileAvailable({FILES},async()=>{
    const store=campaignStore(DB.withSession("first-primary"),p);
    const base=await servingEpoch(env.FILES),campaign=await servingEpoch(FILES);
    const authorize=async()=>{
      const now=await principal(env,user);
      return !!now&&now.proof?.attempt===actor.proof?.attempt&&base===await servingEpoch(env.FILES)&&campaign===await servingEpoch(FILES);
    };
    const result=await request(store,p,name,args,user.sub,authorize);
    if(result.error||!await authorize())return result.error?result:denied;
    const current=await store.lookup();
    if(!current||result.revision&&result.revision!==current.revision)return denied;
    return {...result,organization:p.organization};
  })};
}
