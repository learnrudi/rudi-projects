// File payloads only cross the boundary on a claimed submit or explicit read.
export const requestTypes={text:"text/plain",xlsx:"application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  png:"image/png",jpg:"image/jpeg",pdf:"application/pdf",csv:"text/csv",md:"text/markdown"};
export function requestRequirement(s,kind){
  const format=s.format??"text",days=s.days??1;
  if(!Object.hasOwn(requestTypes,format)||kind==="decision"&&format!=="text")
    throw Error("Choose a supported file format. Decisions require text.");
  if(!Number.isSafeInteger(days)||days<1||days>90)throw Error("Allow 1 to 90 days per step.");
  return {format,days};
}

function spreadsheetParts(raw){
  const end=raw.lastIndexOf("PK\x05\x06");
  if(end<0||end+22>raw.length)return false;
  const word=at=>raw.charCodeAt(at)+256*raw.charCodeAt(at+1);
  const size=word(end+10);
  let at=word(end+16)+65536*word(end+18);
  const parts=new Set();
  if(!size||size>4096)return false;
  for(let i=0;i<size;i++){
    if(raw.slice(at,at+4)!=="PK\x01\x02"||at+46>end||word(at+8)&1)return false;
    const name=raw.slice(at+46,at+46+word(at+28));
    if(/vbaProject|externalLinks|embeddings|\.bin$|(^|\/)\.\.(\/|$)/i.test(name)||parts.has(name))return false;
    parts.add(name);
    at+=46+word(at+28)+word(at+30)+word(at+32);
  }
  return at===end&&["[Content_Types].xml","xl/workbook.xml","xl/worksheets/sheet1.xml"].every(k=>parts.has(k));
}

export function requestFile(format,file){
  if(!file||typeof file.filename!=="string"||!/^[a-z0-9][a-z0-9 _.-]{0,119}$/i.test(file.filename)||
    file.filename.toLowerCase().split(".").pop().replace(/^jpeg$/,"jpg")!==format)
    throw Error("Attach the required ."+format+" file using a plain filename.");
  const data=file.base64;
  if(typeof data!=="string"||!data.length||data.length>1398104||data.length%4||/[^a-zA-Z0-9+/=]/.test(data))
    throw Error("Supply standard base64 up to 1 MiB per file.");
  let raw;
  try{raw=atob(data)}catch{throw Error("Invalid file encoding.")}
  if(!raw.length||raw.length>1048576||btoa(raw)!==data)throw Error("Invalid file size or encoding.");
  const valid={
    xlsx:()=>raw.startsWith("PK\x03\x04")&&spreadsheetParts(raw),
    png:()=>raw.startsWith("\x89PNG\r\n\x1a\n\x00\x00\x00\rIHDR")&&raw.includes("IDAT")&&raw.endsWith("IEND\xaeB\x60\x82"),
    jpg:()=>raw.startsWith("\xff\xd8\xff")&&raw.includes("\xff\xda")&&raw.endsWith("\xff\xd9"),
    pdf:()=>raw.startsWith("%PDF-")&&raw.trimEnd().endsWith("%%EOF"),
    csv:()=>!raw.includes("\0")&&!!raw.trim(),md:()=>!raw.includes("\0")&&!!raw.trim()
  };
  if(!Object.hasOwn(valid,format)||!valid[format]())throw Error("File contents do not match the required format.");
  return {filename:file.filename,base64:data,size:raw.length};
}

// Calendar days on the request's own clock. Parallel tasks share a start.
export function requestSchedule(run){
  const dates=new Map(),start=run.history[0].at.slice(0,10);
  const day=n=>new Date(Date.parse(start)+n*86400000).toISOString().slice(0,10);
  for(const step of run.steps){
    const first=Math.max(0,...step.needs.map(key=>dates.get(key).after));
    const after=first+(step.days??1);
    dates.set(step.key,{start:day(first),end:day(after-1),after});
  }
  return dates;
}
export function requestMetadata(run){
  return {...run,steps:run.steps.map(s=>{
    if(!s.file)return s;
    const {base64,...file}=s.file;
    return {...s,file};
  })};
}
