// A reviewed source change. Never edit user plans, tenant names, stored URLs or DNS.
import {readFileSync,writeFileSync} from "node:fs";
import {pathToFileURL} from "node:url";

const root=new URL("../",import.meta.url);
const config=new URL("scripts/product-brand.json",root);
const read=url=>readFileSync(url,"utf8");
const current=JSON.parse(read(config));
const files=[
  "manifest.json","README.md","SKILL.md","CLOUDFLARE.md","SHARING.md",
  ...["examples.mjs","launch-preview.html","package-demo.mjs"].map(s=>"scripts/"+s),
  ...["examples.html","surface.mjs","task-interface.mjs","view.mjs","online.mjs","template.html"].map(s=>"src/"+s),
  ...["access-names.mjs","dashboard.mjs","dashboard-clients.mjs","file-page.html","invitations.mjs","panel.html","portal-approvals.mjs","checks/portal-approvals.mjs","share-panel.mjs",
    "workspace-memberships.mjs","workspace-assets.mjs","workspace-page.html","workspace-page.mjs","workspace-switcher.mjs","workspace-signin.html",
    "request.mjs","worker.mjs","workspace-domain.mjs","checks/workspace-profile.mjs","checks/grant-human.mjs"].map(s=>"cloudflare/"+s),
  ...["online_workspace.py","demo-gallery.test.mjs","page.test.mjs","examples.py","public_demo.py"].map(s=>"test/"+s)
];

function validate(value){
  const {name,tagline,subdomain}=value;
  if(Object.keys(value).sort().join()!=="name,subdomain,tagline"||
    typeof name!=="string"||!/^RUDI [A-Z][a-zA-Z0-9 -]{1,32}$/.test(name)||name!==name.trim()||
    typeof tagline!=="string"||!/^[A-Za-z][A-Za-z0-9 ,.!?-]{4,109}$/.test(tagline)||tagline.includes(name)||
    typeof subdomain!=="string"||!/^[a-z][a-z0-9-]{0,46}[a-z0-9]$/.test(subdomain)||
    ["www","mail","api","cdn","project-files","rudi-projects","rudi"].includes(subdomain)||subdomain.endsWith("-projects"))
    throw Error("Invalid product brand or workspace subdomain");
}
export function brandChanges(next){
  validate(current);
  validate(next);
  const label=current.name.slice(5),short=next.name.slice(5);
  const changes=new Map();
  for(const file of files){
    const url=new URL(file,root);
    const original=read(url);
    let result=original.replaceAll(current.name,next.name).replaceAll(current.tagline,next.tagline)
      .replaceAll(current.subdomain+".learnrudi.com",next.subdomain+".learnrudi.com")
      .replaceAll('WORDMARK">'+label+'<','WORDMARK">'+short+'<')
      .replaceAll('WORDMARK"> '+label+'<','WORDMARK"> '+short+'<')
      .replaceAll('__WORDMARK__">'+label+'<','__WORDMARK__">'+short+'<')
      .replaceAll('id="title">'+label+'<','id="title">'+short+'<')
      .replaceAll('pristine?"'+label+'"','pristine?"'+short+'"')
      .replaceAll('node(toggle,"span","'+label+'")','node(toggle,"span","'+short+'")');
    if(file.endsWith(".md"))result=result.replaceAll("**"+label+"** menu","**"+short+"** menu");
    if(result!==original)changes.set(url,result);
  }
  return changes;
}

if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  const path=process.argv[2];
  if(!path||process.argv.length!==3)throw Error("Pass a JSON brand file or --check");
  const check=path==="--check";
  const next=check?current:JSON.parse(read(path));
  const changes=brandChanges(next);
  const manifest=JSON.parse(read(new URL("manifest.json",root)));
  if(manifest.name!==current.name||!manifest.description.startsWith(current.tagline)||
     !read(new URL("cloudflare/worker.mjs",root)).includes("https://"+current.subdomain+".learnrudi.com"))
    throw Error("Reconcile the checked-in product settings before proceeding");
  if(!check&&changes.size){
    for(const [url,source] of changes)writeFileSync(url,source);
    writeFileSync(config,JSON.stringify(next,null,2)+"\n");
  }
  console.log(changes.size,"product files updated");
}
