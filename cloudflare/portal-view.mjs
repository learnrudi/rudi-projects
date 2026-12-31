import {iso} from "../src/display.mjs";
import {reviewedNext} from "../src/prerequisites.mjs";

// The reviewed range is fixed at launch, while approved work keeps its saved dates.
// Extend it to whole months for the rows and meetings this viewer still shows. A later
// plan finish stays private, and an approved earlier estimate keeps its lead-in outside.
function reviewedRange({rows,meetings,calendarEvents=[],first,last,period},earlier){
  const dates=rows.flatMap(({id,start,end})=>id===earlier?.id&&start===earlier.start?[end]:[start,end]).concat(meetings,calendarEvents.map(event=>event.date)).sort();
  const end=dates.at(-1);
  const from=dates[0]<first?dates[0].slice(0,7)+"-01":first;
  const to=end>last?iso(Date.UTC(Number(end.slice(0,4)),Number(end.slice(5,7)),0)):last;
  // Launch labels spell out the range. Keep any other reviewed wording.
  return {first:from,last:to,period:period===first+" – "+last?from+" – "+to:period};
}

// Expose dates, dependencies and status only for previously reviewed IDs.
// Never serialize new tasks, comments, private labels, members or file records.
export function publicPlan(config,plan,preview,guest=false){
  const reviewed=structuredClone(config.review);
  const byId=new Map(plan.tasks.filter(t=>!t.retired).map(task=>[task.id,task]));
  const visible=new Set(reviewed.rows.filter(row=>byId.get(row.id)?.kind===row.kind).map(row=>row.id));
  reviewed.rows=reviewed.rows.filter(row=>visible.has(row.id)).map(row=>{
    const {start,end,needs,status}=byId.get(row.id);
    const early=row.id===config.earlier?.id&&start===reviewed.first&&end===config.earlier.through;
    return {...row,start:early?config.earlier.start:start,end,status,needs:needs.filter(id=>visible.has(id))};
  });
  const reviews={};
  for(const meeting of config.meetings){
    const task=byId.get(meeting.id);
    if(task?.kind!=="meeting")continue;
    reviews[task.start]=[reviews[task.start],meeting.title].filter(Boolean).join(" · ");
  }
  reviewed.workspace.reviews=reviews;
  reviewed.meetings=Object.keys(reviews).sort();
  if(!config.scopedFiles&&(preview||guest))for(const doc of reviewed.workspace.documents){
    const url=new URL(doc.url);
    url.pathname=(preview?"/projects":"/shared")+url.pathname;
    doc.url=url.href;
  }
  return reviewed;
}

// Apply the saved selection to the already-reviewed snapshot before serialization.
// All four work views use only the reviewed schedule. A hidden Library has no links.
function restrict(data,tabs){
  // Keep the v1 navigation contract intact. Layouts carry no new source fields.
  data.layouts=["board","calendar"].filter(key=>tabs.includes(key));
  delete data.tabs.board;
  delete data.tabs.calendar;
  for(const key of Object.keys(data.tabs))if(!tabs.includes(key))data.tabs[key]="hidden";
  if(data.layouts.includes("calendar")){
    // Only the already approved titles and dates. Never add meeting notes or participants.
    data.calendarEvents=data.meetings.map(date=>({date,title:data.workspace.reviews[date]}));
  }
  if(data.tabs.overview!=="view"){
    data.objective="";
    data.meetings=[];
    for(const field of ["strategy","target","sections","reviews"])delete data.workspace[field];
  }
  if(data.tabs.team!=="view")data.workspace.team=[];
  if(data.tabs.library!=="view")data.workspace.documents=[];
  if(data.tabs.gantt!=="view"&&data.tabs.tasks!=="view"&&!data.layouts.length){
    data.rows=[];
    data.groups=[];
    data.caveat="";
  }
}

export function reviewedData(config,record,preview,tabs,bits,guest=false){
  const plan=JSON.parse(record.document);
  const data=publicPlan(config,plan,preview,guest);
  if(!preview||tabs)restrict(data,tabs??[]);
  if(data.tabs.overview==="view")Object.assign(data,reviewedNext(data.rows,plan));
  Object.assign(data,reviewedRange(data,config.earlier));
  if(preview&&tabs)data.title=(bits?"Draft preview · ":"Saved preview · ")+data.title;
  if(record.edited_at)data.updated=record.edited_at.slice(0,10);
  return data;
}

export function renderView(config,record,preview,tabs,bits,guest=false,grant){
  const data=reviewedData(config,record,preview,tabs,bits,guest);
  if(grant?.first){
    data.openFirst=grant.first;
    data.order=tabs;
    data.role=grant.role;
    if(grant.role==="contributor"&&!preview)data.editRevision=record.revision;
  }
  const encoded=JSON.stringify(data).replaceAll("<","\\u003c");
  const home=config.home??(guest||config.slug==="workspace"?(guest?"/shared":"")+"/"+config.slug+"/workspace":"/workspace/");
  const link=preview?"":'<a class="workspaceHome" href="'+home+'">Workspace</a>';
  return config.page.replace("<!-- WORKSPACE LINK -->",()=>link).replace("~REVIEWED_DATA~",()=>encoded);
}

export function route(url,{origin,slug,pdf,editorPath:editor}){
  if(url.origin!==origin||url.search)return;
  const path=url.pathname,view="/"+slug+"/";
  const views=[view,view.slice(0,-1),view+"index.html"];
  if(path==="/")return {page:"dashboard",entry:true};
  if(slug!=="shared"&&path==="/shared/")return {page:"dashboard",entry:true,guest:true};
  if(path==="/projects/")return {page:"workspace",private:true};
  if(slug!=="workspace"&&["/workspace","/workspace/","/workspace/home"].includes(path))return {page:"dashboard"};
  if(path==="/projects/workspace/library")return {page:"ownerLibrary",private:true};
  if(path==="/projects/workspace/profile")return {page:"profile",private:true};
  const attachment=path.match(/^\/(workspace\/initiatives|shared\/initiatives|projects\/workspace\/viewers\/([1-9]\d{0,14}))\/([a-z0-9][a-z0-9-]{0,78}[a-z0-9])\/library\/([a-zA-Z0-9_-]+)\.pdf$/);
  if(attachment&&attachment[3]!==slug){
    const [,audience,id,project,file]=attachment;
    return id?{page:"reader",private:true,viewer:Number(id),project,file}:
      {page:"initiative",guest:audience==="shared/initiatives",project,file};
  }
  const manage=path.match(/^\/(workspace|shared)\/initiatives\/([a-z0-9][a-z0-9-]{0,78}[a-z0-9])\/permissions$/);
  if(manage&&manage[2]!==slug)return {page:"delegate",project:manage[2],guest:manage[1]==="shared"};
  if(path===view+"permissions"||path==="/shared"+view+"permissions")
    return {page:"delegate",guest:path.startsWith("/shared/")};
  const extra=path.match(/^\/(workspace|shared)\/initiatives\/([a-z0-9][a-z0-9-]{0,78}[a-z0-9])\/$/);
  if(extra&&extra[2]!==slug)return {page:"initiative",guest:extra[1]==="shared",project:extra[2]};
  const access=path.match(/^\/projects\/workspace\/access\/([a-z0-9][a-z0-9-]{0,78}[a-z0-9])$/);
  if(access&&access[1]!==slug)return {page:"access",private:true,project:access[1]};
  const preview=path.match(/^\/projects\/workspace\/viewers\/([1-9]\d{0,14})(?:\/([a-z0-9][a-z0-9-]{0,78}[a-z0-9]))?$/);
  if(preview)return {page:"reader",private:true,viewer:Number(preview[1]),project:preview[2]};
  if(path===view+"workspace")return {page:"dashboard"};
  if(views.includes(path))return {page:"view"};
  if(slug!=="shared"&&path.startsWith("/shared/")){
    const key=path.slice("/shared".length);
    if(key===view+"workspace")return {page:"dashboard",guest:true};
    if(views.includes(key))return {page:"view",guest:true};
    if(Object.hasOwn(pdf,key))return {page:"pdf",guest:true,digest:pdf[key]};
    return;
  }
  const owner=path.startsWith("/projects/");
  const key=owner?path.slice("/projects".length):path;
  if(Object.hasOwn(pdf,key))return {page:"pdf",private:owner,digest:pdf[key]};
  if(path==="/projects/workspace/home"||path==="/projects/workspace/project")
    return {page:"workspace",private:true,primary:path.endsWith("/project")};
  if(path==="/projects/portfolio/gantt")return {page:"portfolio",private:true};
  const manager=path.match(/^\/projects\/task-manager\/([1-9]\d{0,14})$/);
  if(manager)return {page:"editor",private:true,number:Number(manager[1])};
  const project=path.match(/^\/projects\/([a-z0-9][a-z0-9-]{0,78}[a-z0-9])(?:\/activity(?:\/[1-9]\d{0,14})?)?$/);
  if(project)return {page:"editor",private:true,ownerSlug:project[1]};
  // Only the reviewed project has a preview, PDF routes and viewer controls.
  if(!path.startsWith(editor+"/"))return;
  const tail=path.slice(editor.length);
  if(tail==="/permissions")return {page:"permissions",private:true};
  if(tail==="/preview")return {page:"view",private:true};
  const match=tail.match(/^\/preview\/([1-9]\d{0,14})(?:\/draft\/([01]{5}(?:[01]{2})?)(?:\/([0-9-]{3,48}))?)?$/);
  if(match)return {page:"view",private:true,previewId:Number(match[1]),bits:match[2],layout:match[3]};
}
