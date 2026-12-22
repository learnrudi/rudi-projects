// The editor bundles this view with the plan model, just like the tab helpers.
let linksExpanded=false;
const linkHeading=()=>plan.type[0].toUpperCase()+plan.type.slice(1)+" links";
const linkIcons={
  "Google Docs":["#2566b7","M5 3h14v18H5zM8 8h8M8 12h8M8 16h5"],
  "Google Sheets":["#168458","M4 3h16v18H4zM4 9h16M4 15h16M11 9v12"],
  "Google Slides":["#a76c11","M5 3h14v18H5zM8 9h8v6H8z"],
  "Google Drive":["#28795d","M9 3h6l7 12-3 5H5l-3-5zM9 3l7 12M15 3 5 20M8 15h14"],
  Outlook:["#1b6eb0","M2 6h20v13H2zM2 6l10 8 10-8"],
  Otter:["#2867c8","M3 12v1m4-5v9m5-14v18m5-13v9m4-6v2"],
  OneDrive:["#1d71ab","M6 18a4 4 0 1 1 0-8 6 6 0 0 1 12 0 4 4 0 0 1 0 8zM6 10l9 4 4-4"],
  SharePoint:["#167775","M12 4a5 5 0 1 1-5 5M17 10a5 5 0 1 1-5 5M7 9h6v10H3V9z"],
  Slack:["#704876","M10 3 7 21M17 3l-3 18M4 9h17M3 15h17"],
  Asana:["#c14157","M9 7a3 3 0 1 0 6 0 3 3 0 0 0-6 0M3 17a3 3 0 1 0 6 0 3 3 0 0 0-6 0M15 17a3 3 0 1 0 6 0 3 3 0 0 0-6 0"],
  GitHub:["#343840","M6 7v10m2-1c7 0 10-3 10-9M4 5a2 2 0 1 0 4 0 2 2 0 0 0-4 0M16 5a2 2 0 1 0 4 0 2 2 0 0 0-4 0M4 19a2 2 0 1 0 4 0 2 2 0 0 0-4 0"],
  Website:["var(--deep-teal)","M3 12a9 9 0 1 0 18 0 9 9 0 0 0-18 0M3 12h18M12 3q-8 9 0 18 8-9 0-18"]
};

function showLink(item) {
  showPanel(plan.name,item?"Edit link":"Add link",linkHeading(),palette[0][0]);
  const {form,field,finish}=editor();
  const title=field("Link title","text",item?.title??"",{required:true,max:120,wide:true});
  const url=field("URL","url",item?.url??"",{required:true,max:4096,wide:true});
  url.placeholder="https://";
  const description=field("Description","text",item?.description??"",{wide:true,max:400});
  description.placeholder="Optional";
  finish("Save link",()=>{
    const next=editLink(plan,{...item,title:title.value,url:url.value,description:description.value});
    if(!item && next.links.length>3)linksExpanded=true;
    commit(next);
  },"Anyone with this plan can see the link. The source controls access.");
  if(item){
    let confirm=false;
    const remove=action(form.querySelector(".editActions"),"Remove link",()=>{
      if(!confirm){
        confirm=true;
        remove.textContent="Confirm removal";
        remove.setAttribute("aria-label",remove.textContent);
        form.querySelector(".editInfo").textContent="Remove this reference from the plan? The source will stay in place.";
        return;
      }
      commit(editLink(plan,{id:item.id},"remove"));
      panel.close();
    },"removeLink");
  }
  title.focus();
}

function linkRow(item,index,links) {
  const row=add(links,"li","projectLink");
  const a=add(row,"a","resource");
  a.href=item.url;
  a.target="_blank";
  a.rel="noopener noreferrer";
  const source=linkSource(item.url);
  const [ink,shape]=linkIcons[source];
  const svg=document.createElementNS("http://www.w3.org/2000/svg","svg");
  svg.setAttribute("viewBox","0 0 24 24");
  svg.setAttribute("aria-hidden","true");
  svg.style.color=ink;
  const path=document.createElementNS(svg.namespaceURI,"path");
  path.setAttribute("d",shape);
  svg.append(path);
  a.append(svg);
  const text=add(a,"span");
  add(text,"b","",item.title+" ↗");
  const host=new URL(item.url).hostname;
  add(text,"small","",[source==="Website"?host:source,item.description].filter(Boolean).join(" · "));
  a.title="Open "+host+" in a new tab";
  for(const [direction,offset,arrow] of [["up",-1,"↑"],["down",1,"↓"]]){
    const target=index+offset;
    const label="Move "+item.title+" "+direction;
    const move=button(row,"linkMove",label,()=>{
      const next=editLink(plan,{id:item.id},"move",target);
      if(target>=3)linksExpanded=true;
      commit(next);
      const moved=get("projectLinks").children[target];
      const same=moved.querySelector("."+direction);
      (same.disabled?moved.querySelector(".linkMove:enabled"):same).focus();
    });
    move.classList.add(direction);
    move.disabled=target<0 || target>=plan.links.length;
    move.textContent=arrow;
    move.title=label;
  }
  const edit=button(row,"editLink","Edit "+item.title,()=>showLink(item));
  edit.setAttribute("aria-haspopup","dialog");
  edit.textContent="Edit";
}

function drawLinks(parent) {
  const items=plan.links??[];
  const top=add(parent,"div","linksHead");
  add(top,"h3","",linkHeading());
  const create=action(top,"Add link",()=>showLink(),"textAction");
  create.setAttribute("aria-haspopup","dialog");
  if(!items.length){
    linksExpanded=false;
    return;
  }
  const list=add(parent,"ol","resourceList");
  list.id="projectLinks";
  items.forEach((item,index)=>linkRow(item,index,list));
  if(items.length>3){
    const toggle=button(parent,"textAction toggleLinks","Show all links",()=>{
      linksExpanded=!linksExpanded;
      refresh();
    });
    toggle.setAttribute("aria-controls",list.id);
    function refresh(){
      for(const [i,row] of Array.from(list.children).entries())row.hidden=i>=3&&!linksExpanded;
      toggle.textContent=linksExpanded?"Show fewer links":"Show all "+items.length+" links";
      toggle.setAttribute("aria-label",toggle.textContent);
      toggle.setAttribute("aria-expanded",String(linksExpanded));
    }
    refresh();
  }
}
