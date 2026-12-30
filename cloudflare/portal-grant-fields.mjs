import {arrange,validPolicy} from "./initiative-policy.mjs";
import {viewerAreas} from "./portal-profile.mjs";

export const visibleTabs=tabs=>viewerAreas.filter(key=>tabs?.[key]==="view");

// The owner checks individual PDFs. Never accept an uploaded URL, title or digest
// from the form. Replaced, removed and renamed files need a fresh review.
export function availableFiles(document){
  const items=JSON.parse(document).library?.items??[];
  return items.filter(({id,title,digest,filename,storedBytes})=>!storedBytes&&
    typeof id==="string"&&/^[a-zA-Z0-9_-]+$/.test(id)&&typeof title==="string"&&
    /\.pdf$/i.test(filename)&&/^[a-f0-9]{64}$/.test(digest))
    .map(({id,title,digest})=>({id,title,digest}));
}

export function approvedFiles(saved,available){
  return available.filter(({id,title,digest})=>saved.files?.some(file=>
    file.id===id&&file.title===title&&file.digest===digest));
}

export function savedGrant(saved){
  const tabs=visibleTabs(saved.review.tabs);
  return validPolicy(saved.policy,tabs)&&Array.isArray(saved.order)?arrange(tabs,saved.order,saved.policy):{tabs,role:"viewer"};
}
export function applyChoices(saved,{action,tabs,files,policy},document){
  if(!Array.isArray(tabs)||!Array.isArray(files)||action==="grant"&&!tabs.length||
    tabs.some(key=>!viewerAreas.includes(key))||new Set(tabs).size!==tabs.length||
    files.length&&!tabs.includes("library"))return false;
  const approved=availableFiles(document).filter(f=>files.includes(f.id));
  if(approved.length!==files.length||new Set(files).size!==files.length)return false;
  for(const key of viewerAreas)saved.review.tabs[key]=tabs.includes(key)?"view":"hidden";
  if(policy!==undefined&&!validPolicy(policy,tabs))return false;
  if(policy&&tabs.length){
    saved.policy=policy;
    saved.order=tabs;
  }else{
    delete saved.policy;
    delete saved.order;
  }
  saved.files=approved;
  return true;
}
