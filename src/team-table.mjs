// Both the workspace and a single plan supply only their visible roster.
// Search and sorting use the displayed directory fields, never profile or access data.
function teamTable(root,people,{directory=false,profile,permissions,progress,groupRows}={}){
  function make(parent,tag,cls,label){
    const element=document.createElement(tag);
    if(cls)element.className=cls;
    if(label!=null)element.textContent=label;
    parent.append(element);
    return element;
  }
  const compare=new Intl.Collator(undefined,{numeric:true,sensitivity:"base"}).compare;
  const labelType={human:"Human",agent:"Agent",unlinked:"Guest",team:"Team"};
  const display=value=>value==="Human"?"Person":value==="Agent"?"AI teammate":value;
  const rows=people.map(person=>({
    person,name:person.directoryName||person.name,type:labelType[person.type]||"Team",role:person.role||"",
    group:person.teamGroup||"",initiative:person.initiative
  }));
  const multipleTypes=new Set(rows.map(row=>row.type)).size>1;
  const grouped=rows.some(row=>row.group);
  const columns=[["name","Name","personName"]];
  if(multipleTypes)columns.push(["type","Type","memberType"]);
  columns.push(["role","Role","memberRole"]);
  if(grouped)columns.push(["group","Group","memberGroup"]);
  if(directory)columns.push(["initiative","Initiative","personPlan"]);
  if(profile&&people.some(p=>p.type==="agent"))columns.push(["supervisor","Supervisor","supervisor"]);
  if(permissions)columns.push([null,"Access level","memberAccess"]);
  if(progress)columns.push([null,"Tasks done","personProgress"]);

  const sortable=columns.filter(([key])=>key);
  function filters(){
    const tools=make(root,"div","directoryTools");
    const search=make(tools,"input");
    search.type="search";
    search.placeholder="Search team";
    search.setAttribute("aria-label",search.placeholder);
    const picks=[];
    for(const [key,title] of sortable){
      if(key==="name"||key==="supervisor")continue;
      const options=new Map(rows.map(row=>[key==="initiative"?row.person.slug:row[key],row[key]]));
      if(options.size<2)continue;
      const control=make(tools,"select");
      control.setAttribute("aria-label","Filter by team "+title.toLowerCase());
      control.add(new Option("All "+title.toLowerCase()+"s",""));
      const entries=[...options].sort((a,b)=>compare(a[1],b[1]));
      for(const [id,text] of entries)control.add(new Option((key==="type"?display(text):text)||"No "+title.toLowerCase(),id||""));
      picks.push({key,control});
      control.onchange=refresh;
    }
    return {search,picks};
  }
  const {search,picks}=filters();
  const status=make(root,"div","directoryStatus");
  const count=make(status,"span");
  count.setAttribute("role","status");
  const clear=make(status,"button","directoryReset","Clear filters");
  clear.type="button";
  clear.onclick=()=>{
    search.value="";
    for(const {control} of picks)control.selectedIndex=0;
    refresh();
    search.focus();
  };
  let sort="name",order=1;
  const mobile=make(status,"select","directorySort");
  mobile.setAttribute("aria-label","Sort team by");
  for(const [key,title] of sortable){
    mobile.add(new Option(title+" ↑",key));
    mobile.add(new Option(title+" ↓",key+"-desc"));
  }
  mobile.onchange=()=>{
    sort=mobile.value.split("-")[0];
    order=mobile.value.endsWith("-desc")?-1:1;
    refresh();
  };
  const table=make(root,"table","directoryTable");
  table.setAttribute("aria-label",directory?"Team assignments":"Team members");
  const header=table.createTHead().insertRow();
  const headings=[];
  for(const [key,title,cls] of columns){
    const cell=make(header,"th",cls);
    cell.scope="col";
    if(!key){cell.textContent=title;continue}
    cell.setAttribute("aria-label",title);
    const button=make(cell,"button","",title);
    button.type="button";
    button.title="Sort by "+title.toLowerCase();
    button.onclick=()=>{
      order=sort===key?-order:1;
      sort=key;
      refresh();
    };
    headings.push({cell,key});
  }
  const body=table.createTBody();
  function drawRow(row){
    const {person}=row;
    const tr=make(body,"tr",directory?"profile":"member");
    tr.dataset.name=row.name;
    tr.dataset.type=person.type;
    row.tr=tr;
    row.supervisor=person.supervisor||"";
    row.search=[person.name,...sortable.map(([key])=>key==="type"?display(row[key]):row[key])].join(" ").toLowerCase();
    for(const [key,,cls] of columns){
      const cell=make(tr,"td",cls);
      if(key==="name"){
        if(profile)profile(cell,person,tr);
        else make(cell,"strong","memberName",row.name);
      }else if(key==="initiative"){
        const anchor=make(cell,"a","",row.initiative);
        anchor.href=person.href;
      }else if(key)cell.textContent=key==="type"?display(row[key]):row[key];
      else if(cls==="memberAccess")permissions(cell,person);
      else progress(cell,person);
    }
  }
  rows.forEach(drawRow);
  function refresh(){
    const query=search.value.trim().toLowerCase();
    const active=picks.filter(({control})=>control.selectedIndex>0);
    clear.hidden=!query&&!active.length;
    for(const {cell,key} of headings){
      if(key===sort)cell.setAttribute("aria-sort",order===1?"ascending":"descending");
      else cell.removeAttribute("aria-sort");
    }
    mobile.value=sort+(order===1?"":"-desc");
    const sorted=rows.slice().sort((a,b)=>order*compare(a[sort],b[sort])||compare(a.name,b.name));
    let total=0;
    for(const row of sorted){
      row.tr.hidden=!row.search.includes(query)||active.some(({key,control})=>
        (key==="initiative"?row.person.slug:row[key])!==control.value);
      if(!row.tr.hidden)total++;
    }
    if(groupRows)total-=groupRows(sorted);
    if(sorted.some((row,i)=>row.tr!==body.rows[i]))body.replaceChildren(...sorted.map(row=>row.tr));
    const label=directory&&!groupRows?"assignment":"member";
    count.textContent=total?(total===rows.length||groupRows?total:total+" of "+rows.length)+" "+label+((groupRows?total:rows.length)===1?"":"s"):
      rows.length?"No matching "+label+"s":"No team "+label+"s yet.";
    table.hidden=!total;
  }
  search.oninput=refresh;
  refresh();
}
