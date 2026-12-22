const field=id=>document.getElementById(id);
const value=id=>field(id).value.trim();
const key=location.hash.slice(1);
history.replaceState(null,"","/");
const headers={"X-Launch-Session":key,"Content-Type":"application/json"};
const slug=text=>text.toLowerCase().replace(/[^a-z0-9]+/g,"-").replace(/^-|-$/g,"");
const people=(id,role)=>value(id).split(/[,\n]+/).map(s=>s.trim()).filter(Boolean).map(email=>({email,role}));
const note=(id,text)=>{field(id).textContent=text};
let original,logo="",loading=false;

function render(){
  const client=slug(value("client")),project=slug(value("project"));
  const worker=client+"-projects";
  const newClient=value("mode")==="create";
  const action=newClient?"Create ":"Reuse ";
  const pilot=client==="rudi";
  const contributors=people("contributors","contributor");
  const viewers=people("viewers","viewer");
  field("owner").readOnly=pilot;
  if(pilot&&original)field("owner").value=original;
  field("members").hidden=pilot;
  const custom=Boolean(value("accent")||logo);
  field("sample").classList.toggle("standard",!custom);
  field("brand").hidden=!custom||!!logo;
  field("mark").hidden=custom&&!logo;
  field("mark").src=logo||document.querySelector(".identity img").src;
  document.documentElement.style.setProperty("--accent",value("accent")||"#116c62");
  note("brand",value("client")||"Client");
  note("title",value("project")||"Project");
  note("address",client&&project?"https://"+worker+".learnrudi.com/projects/"+project:"Enter a client and project name");
  note("worker",client?action+worker:"—");
  note("db",client?action+worker+"-db":"—");
  note("bucket",client?action+worker+"-files":"—");
  note("lead",value("owner")||"Enter the owner’s email");
  note("rights",pilot?"RUDI pilot · Owner only":contributors.length+" contributors · "+viewers.length+" viewers");
  const warning=pilot&&(newClient||value("client")!=="RUDI")?"Use the existing RUDI workspace.":
    pilot&&project==="building-rudi-projects"?"The original pilot is protected. Choose another name.":
    client.length<2||project.length<2?"Choose names with at least two URL characters.":"";
  note("warning",value("project")?warning:"");
  field("save").disabled=!original||loading||!!warning||!field("review").checked;
  return {client:value("client"),project:value("project"),accent:value("accent"),action:value("mode"),
    ownerName:value("name"),owner:value("owner"),members:pilot?[]:contributors.concat(viewers),logo,month:value("month")};
}

field("inputs").oninput=event=>{
  field("review").checked=false;
  if(event.target===field("client")&&slug(value("client"))!=="rudi"&&field("owner").readOnly){
    field("owner").value="";
    field("name").value="";
  }
  render();
};
field("review").onchange=render;
field("logo").onchange=async()=>{
  const file=field("logo").files[0];
  field("mark").hidden=true;
  logo="";
  render();
  if(!file)return;
  if(file.size>262144||file.type!=="image/png"){
    field("logo").value="";
    return note("warning","Use a PNG file up to 256 KB.");
  }
  const reader=new FileReader();
  reader.onload=()=>{
    if(file!==field("logo").files[0])return;
    field("mark").src=logo=reader.result;
    field("mark").hidden=false;
    field("review").checked=false;
    render();
  };
  reader.readAsDataURL(file);
};

field("setup").onsubmit=async event=>{
  event.preventDefault();
  const input=render();
  if(field("save").disabled)return;
  loading=true;
  field("inputs").disabled=field("review").disabled=field("save").disabled=true;
  note("status","Checking Cloudflare resources, membership and sign-in…");
  try{
    const response=await fetch("/launch",{method:"POST",headers,body:JSON.stringify(input)});
    const result=await response.json();
    if(!response.ok)throw Error(result.message);
    if(result.url!==field("address").textContent)throw Error("The returned address differs from the preview.");
    note("status",result.existing?"Already live · Verified existing project":"Project live · Sign-in required");
    field("result").href=result.url;
    field("result").hidden=false;
    field("save").hidden=true;
  }catch(error){
    loading=false;
    field("inputs").disabled=field("review").disabled=field("review").checked=false;
    note("status","Launch paused. Check the details before retrying.");
    note("warning",error.message);
  }
};

try{
  const response=await fetch("/operator",{headers});
  if(!response.ok)throw Error();
  original=(await response.json()).email;
  field("month").value=new Date().toISOString().slice(0,7);
  field("inputs").disabled=false;
  note("status","");
  render();
}catch{note("status","This session is unavailable. Reopen the launcher on the operator Mac.")}
