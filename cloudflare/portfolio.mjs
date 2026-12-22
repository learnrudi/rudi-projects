const {branding={},link,projects}=JSON.parse(element("data").textContent);
const logo=element("companyLogo"),brand=element("brandName");
if(branding.logo){
  logo.alt=branding.name;
  logo.src=branding.logo;
  logo.hidden=false;
  brand.hidden=true;
}else brand.textContent=branding.name??"Projects";
if(branding.name)document.title=branding.name+" · Portfolio Gantt";
const theme=document.documentElement.style;
theme.setProperty("--brand-header",branding.header??"#132c34");
theme.setProperty("--brand-foreground",branding.foreground??"#fff");
if(branding.accent)theme.setProperty("--brand-accent",branding.accent);
if(link)theme.setProperty("--brand-link",link);
projectMenu(projects,{gantt:()=>true,canLeave:()=>true});
for(const project of projects){
  for(const item of project.rows){
    item.from=day(item.start);
    item.to=day(item.end);
  }
  project.rows.sort(order);
}
const rows=projects.flatMap(project=>project.rows);
const range=span(rows),timeline=calendar(range);
const grid=element("grid"),pane=element("chart"),axis=element("calendar");
element("range").textContent=projects.length+" projects";
element("period").textContent=range?dates(range,true):"No scheduled work";
element("counts").textContent=rows.length+" items · "+countDone(rows)+" done";
element("today").hidden=element("todayKey").hidden=!timeline.hasToday;
grid.classList.toggle("hasToday",timeline.hasToday);

const tip=element("tip");
function hideTip(){tip.hidden=true}
function describe(node,text){
  if(node.tagName==="BUTTON")node.setAttribute("aria-label",text);
  function show(){
    const box=node.getBoundingClientRect();
    tip.textContent=text;
    tip.hidden=false;
    const left=Math.min(innerWidth-tip.offsetWidth-8,box.x+box.width/2-tip.offsetWidth/2);
    tip.style.left=Math.max(8,left)+"px";
    const top=box.top-tip.offsetHeight-8;
    tip.style.top=Math.max(8,top<4?box.bottom+8:top)+"px";
  }
  node.onmouseenter=node.onfocus=node.onclick=show;
  node.onmouseleave=node.onblur=hideTip;
}
document.addEventListener("pointerdown",hideTip);
document.addEventListener("keydown",e=>{if(e.key==="Escape")hideTip()});
document.addEventListener("scroll",hideTip,true);

function choose(id,value){
  for(const btn of element(id).children)btn.setAttribute("aria-pressed",String(btn.value===value));
}

function draw(mode){
  choose("workspaceTabs",mode);
  element("detailLabel").textContent=mode==="groups"?"Progress":"Status";
  const body=element("rows");
  body.replaceChildren();
  projects.forEach((project,i)=>projectRows(body,project,i,mode));
  pane.scrollTop=0;
}
let scale="fit";
function zoom(next,center){
  const width=pane.clientWidth-(grid.offsetWidth-axis.clientWidth);
  const focus=center??(pane.scrollLeft+width/2)/axis.clientWidth;
  scale=next;
  choose("zoom",next);
  const px={fit:0,weeks:12,days:34}[scale];
  grid.style.setProperty("--width",timeline.days*px+"px");
  drawAxis(axis,timeline,scale);
  pane.scrollLeft=Math.max(0,focus*axis.clientWidth-width/2);
}
for(const btn of element("workspaceTabs").children)btn.onclick=()=>draw(btn.value);
for(const btn of element("zoom").children)btn.onclick=()=>zoom(btn.value);
element("today").onclick=()=>zoom(scale==="fit"?"weeks":scale,(today+.5-timeline.first)/timeline.days);
const layout=new ResizeObserver(()=>{
  grid.style.setProperty("--visible",pane.clientWidth+"px");
  drawAxis(axis,timeline,scale);
});
layout.observe(axis);
layout.observe(pane);
window.addEventListener("pageshow",event=>{if(event.persisted)location.reload()});
draw("groups");
zoom("fit");
