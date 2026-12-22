import {createHash} from "node:crypto";
import {bounds,decodePlan,validatePlan} from "../src/plan.mjs";
import {reviewTabs} from "../src/visibility.mjs";
import {checkProfile,portalTabs} from "./portal-profile.mjs";

function select(items,keys,key="id"){
  if(!Array.isArray(keys)||keys.some(v=>typeof v!=="string"))throw Error("Review the selected content.");
  const selected=items.filter(item=>keys.includes(item[key]));
  if(selected.length!==keys.length)throw Error("Review the selected content.");
  return selected;
}

// Project data is private by default. Assemble viewer fields explicitly, never
// by spreading objects from the editable project or an operator upload.
export function portalRequest(request,options,operator){
  const {owner,members,clientName,plan:initial,target:{client,host,slug}}=request;
  if(owner!==operator||members.length<2||members.some(m=>m.role==="contributor")||
     ["projects","task-manager","cdn-cgi"].includes(slug)||client==="rudi")
    throw Error("Use a new organization, the signed-in owner, a project URL and at least one viewer.");
  const {brief="",snapshot,tabs=["overview"],tasks=[],people=[],files=[]}=options??{};
  if(typeof brief!=="string"||!brief.trim()||brief.length>600||
    !Array.isArray(tabs)||!tabs.length||tabs.some(t=>!portalTabs.includes(t))||new Set(tabs).size!==tabs.length)
    throw Error("Add a client brief and choose the starting viewer tabs.");
  const plan=snapshot?decodePlan(snapshot).plan:initial;
  if(plan.type!=="project")throw Error("Import a RUDI Project export.");
  plan.name=initial.name;
  plan.branding=initial.branding;
  const [first,last]=bounds(plan);
  const team=select(plan.team.filter(m=>m.type==="human"),people,"name").map(({name,role})=>({name,role}));
  const selected=select(plan.tasks,tasks);
  const groups=[],rows=[],meetings=[];
  for(const {id,kind,name,group,start,end,status,needs} of selected){
    if(kind==="meeting"){meetings.push({id,title:name});continue}
    if(!groups.includes(group))groups.push(group);
    rows.push({id,kind,title:name,group:groups.indexOf(group),team:"",start,end,status,
      needs:needs.filter(dep=>selected.some(t=>t.id===dep&&t.kind!=="meeting"))});
  }
  const pdf={};
  const documents=select(plan.library?.items??[],files).map(({id,filename,data,title})=>{
    const bytes=Buffer.from(data??"","base64");
    if(!filename?.toLowerCase().endsWith(".pdf")||bytes.subarray(0,5).toString()!=="%PDF-")
      throw Error("Approve only attached PDF files.");
    const path="/"+slug+"/library/"+id+".pdf";
    pdf[path]=createHash("sha256").update(bytes).digest("hex");
    return {title,url:"https://"+host+path};
  });
  const review={tabs:reviewTabs({}),client:clientName,title:plan.name,period:first+" – "+last,
    updated:first,first,last,objective:brief.trim(),groups,rows,caveat:"",meetings:[],
    workspace:{team,documents,branding:plan.branding}};
  const profile=checkProfile({version:1,client,host,slug,review,pdf,meetings,colors:{blue:plan.branding.accent}});
  return {...request,plan:validatePlan(plan),profile,tabs:portalTabs.filter(key=>tabs.includes(key)),
    viewerURL:"https://"+host+"/"+slug+"/"};
}
