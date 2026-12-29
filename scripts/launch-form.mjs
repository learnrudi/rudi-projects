// This demo has no network access or live account identifiers.
const field=id=>document.getElementById(id);
const slug=companyLabel;
const rights={
  none:"Owner only",
  viewer:"Read approved tabs and files",
  contributor:"Edit assigned tasks and comment. No access changes."
};

function preview(){
  const client=field("client").value.trim();
  const project=field("project").value.trim();
  const host=slug(client);
  const path=slug(project);
  const legacy=host==="rudi"||field("mode").value==="reuse";
  const tooLong=!legacy&&host.length>47;
  const ready=Boolean(host&&path&&!tooLong);
  const action=field("mode").value;
  const verb=action==="reuse"?"Reuse":"Create";
  const accent=field("accent").value;
  const role=field("role").value;
  const {worker,database,bucket}=ready?organizationResources(host,legacy?"projects":"workspace"):{};
  const address="https://"+(legacy?worker:host)+".learnrudi.com/projects/"+path;
  const prefix="projects/"+path+"/";
  field("sample").classList.toggle("standard",!accent);
  field("wordmark").src=document.querySelector(".identity img").src;
  field("wordmark").hidden=!!accent;
  field("brand").hidden=!accent;
  document.documentElement.style.setProperty("--accent",accent||"#116c62");
  field("title").textContent=project||"Project";
  field("brand").textContent=client||"Client";
  field("address").textContent=ready?address:"Enter a client and project";
  field("worker").textContent=ready?verb+" "+worker:"—";
  field("db").textContent=ready?verb+" "+database:"—";
  field("bucket").textContent=ready?verb+" "+bucket:"—";
  field("prefix").textContent=ready?"Suggested folder · "+prefix:"";
  field("rights").textContent=rights[role];
  field("save").disabled=!ready;
  field("warning").textContent=tooLong?"Use at most 47 URL characters for a new organization.":ready?"":"Include an English letter or number in each name to preview a URL.";
  if(!ready)return null;
  return {previewOnly:true,client,project,accent,address,action,worker,database,bucket,prefix,
    ownerLabel:"Brandon Z. Hoff",signIn:"Cloudflare Access",invitedRole:role,agentAccess:false,
    requiresReview:["Confirm account, client ID and resource ownership","Verify domain and owner identity",
      "Approve project and tab grants","Test allowed, denied and revoked access"]};
}

field("setup").addEventListener("input",preview);
field("setup").addEventListener("submit",event=>{
  event.preventDefault();
  const plan=preview();
  if(!plan)return;
  const link=document.createElement("a");
  link.download="project-preview.json";
  link.href=URL.createObjectURL(new Blob([JSON.stringify(plan,null,2)],{type:"application/json"}));
  link.click();
  setTimeout(()=>URL.revokeObjectURL(link.href),30000);
});
preview();
