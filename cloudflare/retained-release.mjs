// Operator-only checks. Never execute provider code or use it as an upload.
import {hash} from "./stage-candidate.mjs";

export function bindingFingerprint(bindings){
  const rows=bindings.map(b=>Object.entries(b).sort());
  return hash(JSON.stringify(rows.sort((a,b)=>JSON.stringify(a).localeCompare(JSON.stringify(b)))));
}

// The provider returns multipart form data, including for a single module.
// Hash the original bytes, including any final newline, before decoding.
export function retainedSources(bytes,expected){
  const fail=()=>{throw Error("Unexpected retained Worker modules")};
  const body=Buffer.from(bytes);
  const first=body.indexOf("\r\n");
  const boundary=body.toString("utf8",0,first);
  if(first<3||first>150||!/^--[a-zA-Z0-9_.-]+$/.test(boundary))fail();
  const pending=new Map(Object.entries(expected)),sources={};
  let start=first+2;
  while(pending.size){
    const split=body.indexOf("\r\n\r\n",start);
    if(split<start||split-start>4096)fail();
    const headers=body.toString("utf8",start,split).split("\r\n");
    const names=headers.filter(h=>/^content-disposition:/i.test(h));
    const name=/^content-disposition: *form-data; *name="([^"]+)"(?:; *filename="\1")?$/i.exec(names[0])?.[1];
    if(names.length!==1||!pending.has(name))fail();
    const marker="\r\n"+boundary;
    const end=body.indexOf(marker,split+4);
    if(end<=split+4)fail();
    const data=body.subarray(split+4,end);
    if(hash(data)!==pending.get(name))fail();
    sources[name]=data.toString();
    pending.delete(name);
    const next=end+marker.length;
    if(body.toString("utf8",next,next+2)!==(pending.size?"\r\n":"--"))fail();
    start=next+2;
  }
  if(!["","\r\n"].includes(body.toString("utf8",start)))fail();
  return sources;
}
