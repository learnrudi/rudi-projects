"use strict";
const byId = id => document.getElementById(id);
const plan = JSON.parse(byId("schedule-data").textContent);
const day = 86400000;
const start = Date.parse(plan.first);
const finish = Date.parse(plan.last);
const total = (finish - start) / day + 1;
const labels = {work:"Proposed work", estimate:"Delivery estimate", decision:"Proposed decision"};
const tasks = new Map(plan.rows.map(row => [row.id, row]));
const dialog = byId("detail");

function add(parent, tag, text, cls) {
  const el = document.createElement(tag);
  if (cls) el.className = cls;
  if (text !== undefined) el.textContent = text;
  parent.append(el);
  return el;
}

function stamp(value, year = false) {
  return new Date(value).toLocaleDateString("en-US", {
    month:"short", day:"numeric", year:year ? "numeric" : undefined, timeZone:"UTC"
  });
}

function dates(row, long = false) {
  const same = row.start === row.end;
  if (same) return stamp(row.start, long);
  const crossYear = row.start.slice(0,4) !== row.end.slice(0,4);
  if (!long && row.start.slice(0,7) === row.end.slice(0,7)) {
    return stamp(row.start) + "–" + Number(row.end.slice(8));
  }
  return stamp(row.start, long && crossYear) + " – " + stamp(row.end, long);
}

function calendar() {
  const axis = byId("months");
  const lines = [];
  for (let t = start; t <= finish;) {
    const current = new Date(t);
    const next = Math.min(finish + day, Date.UTC(current.getUTCFullYear(), current.getUTCMonth()+1, 1));
    const month = add(axis, "div");
    month.style.width = (next - t) / day / total * 100 + "%";
    add(month, "b", current.toLocaleString("en-US", {month:"long", timeZone:"UTC"}));
    for (let tick = t; tick < next - 2 * day; tick += day * 7) {
      const position = (tick - start) / day / total * 100 + "%";
      const color = tick === t ? "#dce3ed" : "#edf1f6";
      lines.push("linear-gradient(to right,transparent " + position + "," + color + " " + position + " calc(" + position + " + 1px),transparent 0)");
      const number = add(month, "span", new Date(tick).getUTCDate());
      number.style.left = (tick - t) / (next - t) * 100 + "%";
    }
    t = next;
  }
  byId("chart").style.setProperty("--grid",lines.join(","));
}

function detail(row) {
  byId("detail-title").textContent = row.title;
  byId("detail-group").textContent = plan.groups[row.group];
  const facts = byId("facts");
  facts.replaceChildren();
  for (const [term, value] of [["Lead team",row.team],[labels[row.kind],dates(row,true)],["Status",row.status]]) {
    add(facts, "dt", term);
    add(facts, "dd", value);
  }
  const related = byId("relations");
  related.replaceChildren();
  if (row.kind === "estimate") add(related,"p","Timing is estimated and may change.");
  const next = plan.rows.filter(other => other.needs.includes(row.id));
  for (const [label, entries] of [["Depends on",row.needs.map(id => tasks.get(id))],["Follow-on work",next]]) {
    if (!entries.length) continue;
    add(related,"h3",label);
    const ul = add(related,"ul");
    for (const item of entries) add(ul,"li",item.title + " · " + dates(item));
  }
  dialog.showModal();
}

function renderRow(parent, row) {
  const button = add(parent, "button", undefined, "grid job");
  button.type = "button";
  button.dataset.row = row.id;
  button.setAttribute("aria-haspopup","dialog");
  button.setAttribute("aria-label",[row.title,row.team,labels[row.kind],dates(row),row.status].join(", "));
  button.addEventListener("click", () => detail(row));
  const name = add(button,"span",row.title,"name");
  if (row.status !== "Planned") {
    const dot = add(name,"i",undefined,"state");
    dot.title = row.status;
    dot.dataset.state = row.status;
  }
  add(button, "span",row.team,"team");
  const track = add(button,"span",undefined,"track");
  const left = Math.max(0,(Date.parse(row.start) - start)/day);
  const right = Math.min(total,(Date.parse(row.end) - start)/day + 1);
  const mark = add(track,"span",undefined,"bar " + row.kind);
  mark.style.left = 100 * (left + (row.kind === "decision" ? .5 : 0)) / total + "%";
  if (row.kind !== "decision") mark.style.width = 100 * (right - left) / total + "%";
  const text = add(track,"span", dates(row),"range");
  if (right < total * .72 || left < total * .25) {
    text.style.left = "calc(" + (right / total * 100) + "% + 8px)";
  } else {
    text.style.right = "calc(" + ((total - left) / total * 100) + "% + 8px)";
  }
  add(button,"span",dates(row),"listing");
  const status = add(button,"span",row.status,"listing status");
  status.dataset.state = row.status;
}

// View state is local to this tab and survives switching filters and layouts.
const folded = new Set();

function sectionBody(section, title, index, size) {
  const heading = add(section, "h2");
  const toggle = add(heading, "button", undefined, "fold");
  toggle.type = "button";
  toggle.setAttribute("aria-label", title + ", " + size + (size === 1 ? " activity" : " activities"));
  add(toggle,"span",String(index + 1).padStart(2,"0"));
  add(toggle,"b",title);
  add(toggle,"small",size);
  const body = add(section, "div");
  body.id = "phase-" + index;
  toggle.setAttribute("aria-controls",body.id);
  function sync() {
    body.hidden = folded.has(index);
    toggle.setAttribute("aria-expanded",String(!body.hidden));
  }
  toggle.addEventListener("click", () => {
    if (body.hidden) folded.delete(index);
    else folded.add(index);
    sync();
  });
  sync();
  return body;
}

function render() {
  const groups = byId("groups");
  groups.replaceChildren();
  let count = 0;
  plan.groups.forEach((title, index) => {
    const filter = byId("filter").value;
    if (filter !== "all" && Number(filter) !== index) return;
    const rows = plan.rows.filter(row => row.group === index);
    const section = add(groups,"section");
    section.dataset.group = index % 4;
    const body = sectionBody(section, title, index, rows.length);
    for (const row of rows) renderRow(body,row);
    count += rows.length;
  });
  byId("count").textContent = "Activity · " + count;
}

function setList(list) {
  byId("chart").classList.toggle("list",list);
  byId("timeline").setAttribute("aria-pressed", String(!list));
  byId("list").setAttribute("aria-pressed", String(list));
}


function overview(root) {
  const intro=add(root,"div");
  add(intro,"p",plan.objective,"purpose");
  const done=plan.rows.filter(r=>r.status==="Done").length;
  add(intro,"div",done+" of "+plan.rows.length+" activities complete · "+stamp(plan.first,true)+" – "+stamp(plan.last,true),"meta");
  const open=plan.rows.filter(r=>r.status==="In progress"||r.status==="Blocked");
  if(open.length){
    const active=add(root,"div",undefined,"currentWork");
    add(active,"h3","Current work");
    for(const item of open){
      const button=add(active,"button",undefined,"summaryRow");
      add(button,"b",item.title);
      add(button,"span",item.status+" · "+item.team);
      button.onclick=()=>detail(item);
    }
  }
  const columns=add(root,"div",undefined,"summaryColumns");
  const work=add(columns,"div");
  add(work,"h3","Workstreams");
  plan.groups.forEach((group,index)=>{
    const row=add(work,"button",undefined,"summaryRow");
    row.dataset.group=index%4;
    add(row,"b",group);
    const count=plan.rows.filter(r=>r.group===index).length;
    add(row,"span",count+(count===1?" activity":" activities")+" →");
    row.onclick=()=>{
      byId("filter").value=String(index);
      folded.delete(index);
      render();
      byId("timeline").click();
      byId("timeline").focus();
    };
  });
  if(plan.meetings.length){
    const dates=add(columns,"div");
    add(dates,"h3","Scheduled reviews");
    for(const date of plan.meetings)add(dates,"time",stamp(date,true)).dateTime=date;
  }
}

function roster(root) {
  add(root,"h2","Team");
  const members=plan.workspace.team;
  const leads=Array.from(new Set(plan.rows.map(r=>r.team)));
  const teams=members.length?members:leads.map(name=>({
    name,role:[...new Set(plan.rows.filter(r=>r.team===name).map(r=>plan.groups[r.group]))].join(", ")
  }));
  for(const {name,role} of teams){
    const row=add(root,"div",undefined,"summaryRow person");
    add(row,"b",name);
    add(row,"span",role);
  }
}

function documents(root){
  add(root,"h2","Library");
  add(root,"p","Project documents · Updated "+stamp(plan.updated,true));
  function download(title,name,lines){
    const row=add(root,"button",undefined,"summaryRow");
    add(row,"b",title);
    add(row,"span","Download TXT ↓");
    row.onclick=()=>{
      const link=document.createElement("a");
      link.href=URL.createObjectURL(new Blob([lines.join("\n")],{type:"text/plain;charset=utf-8"}));
      link.download=name+".txt";
      link.click();
      setTimeout(()=>URL.revokeObjectURL(link.href),30000);
    };
  }
  const title=plan.title+" · "+plan.period;
  download("Project brief","project-brief",[title,plan.objective,"",...plan.groups,"",
    ...plan.meetings.map(d=>"Review · "+stamp(d,true)),plan.caveat]);
  download("Activity schedule","activity-schedule",[title,"",...plan.rows.map(r=>
    [plan.groups[r.group],r.title,r.team,dates(r,true),r.status].join(" · ")),plan.caveat]);
  for(const doc of plan.workspace.documents){
    const row=add(root,"a",undefined,"summaryRow");
    row.href=doc.url;
    row.rel="noopener noreferrer";
    row.target="_blank";
    add(row,"b",doc.title);
    add(row,"span",new URL(doc.url).hostname+" ↗");
  }
}
function workspaceTabs(){
  document.body.classList.add("workspace");
  const brand=plan.workspace.branding;
  if(brand){
    const header=document.querySelector("header");
    header.style.backgroundColor=brand.header;
    header.style.color=brand.foreground;
    document.documentElement.style.setProperty("--accent",brand.accent);
    byId("client").textContent=brand.name;
    if(brand.logo){
      const img=byId("companyLogo");
      img.src=brand.logo;
      img.alt=brand.name;
      img.hidden=false;
      byId("client").hidden=true;
    }
  }
  const panels={overview,team:roster,library:documents};
  const tabs=document.querySelectorAll(".switch button");
  const summary=byId("summary");
  function show(id){
    const schedule=id==="timeline"||id==="list";
    byId("chart").hidden=!schedule;
    byId("filter").hidden=!schedule;
    document.querySelector(".key").hidden=!schedule;
    byId("caveat").hidden=!schedule;
    byId("hint").textContent=schedule?"Select an activity for dates, status and dependencies.":"View only · "+byId("updated").textContent;
    summary.hidden=schedule;
    if(schedule)setList(id==="list");
    else{
      summary.replaceChildren();
      panels[id](summary);
      summary.scrollTop=0;
    }
    for(const tab of tabs)tab.setAttribute("aria-pressed",String(id===tab.id));
  }
  document.querySelector(".brief").hidden=true;
  for(const tab of tabs){
    tab.hidden=false;
    tab.onclick=()=>show(tab.id);
  }
  byId("timeline").textContent="Gantt";
  byId("list").textContent="Tasks";
  byId("powered").hidden=false;
  show("overview");
}

for (const field of ["title","client","period","objective","caveat"]) byId(field).textContent = plan[field];
byId("updated").textContent = "Updated " + stamp(plan.updated,true);
for (const date of plan.meetings) add(byId("dates"),"time",stamp(date)).dateTime = date;
plan.groups.forEach((name,i) => { add(byId("filter"),"option",name).value = i; });
byId("filter").addEventListener("change",render);
if(plan.workspace)workspaceTabs();
else{
  byId("timeline").addEventListener("click",() => setList(false));
  byId("list").addEventListener("click",() => setList(true));
}
byId("close").addEventListener("click",() => dialog.close());
calendar();
render();

document.title = [plan.title, plan.client].join(" · ");
if (!plan.meetings.length) byId("dates").parentElement.hidden = true;
