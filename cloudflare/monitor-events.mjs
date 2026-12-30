// Keep these labels compatible with diagnostics.mjs and the incident drill.
const services=new Set(["workspace","portal","owner-mcp","read-mcp"]);
const routes=new Set(["save","plan","workflow","file","workspace-api","mcp","other"]);
export const monitorRoute=(service,route)=>services.has(service)&&routes.has(route);
const kinds=new Set([
  "type","syntax","range","unexpected","unavailable",
  "conflict","size","access","validation","rejected",
]);
const fields=new Set(["event","service","route","release","time","status","reference"]);
const failureFields=new Set([...fields,"kind","durationMs"]);

export const failure="workspace.failure";
export const probe="workspace.probe";
export const windowMs=5*60_000;
export const reorderMs=30_000;
export const retentionMs=7*24*60*60_000;

export function opaqueHex(value,length){
  return typeof value==="string"&&value.length===length&&/^[a-f0-9]+$/.test(value);
}

function validStatus(event,status){
  if(!Number.isInteger(status))return false;
  return event===failure?status>=400&&status<=599:status>=200&&status<=299;
}

function validDetails(kind,durationMs){
  if(kind!==undefined&&!kinds.has(kind))return false;
  return durationMs===undefined||(Number.isInteger(durationMs)&&durationMs>=0&&durationMs<=86_400_000);
}

export function normalize(input,event){
  if(!input||typeof input!=="object"||Array.isArray(input)||input.event!==event)return;
  const allowed=event===failure?failureFields:fields;
  if(!Object.keys(input).every(key=>allowed.has(key)))return;
  const {service,route,release,time,status,reference,kind,durationMs}=input;
  if(!monitorRoute(service,route)||!opaqueHex(release,20)||!opaqueHex(reference,32))return;
  if(!Number.isSafeInteger(time)||time<0||!validStatus(event,status)||!validDetails(kind,durationMs))return;
  const completed=event===failure?time+(durationMs??0):time;
  if(!Number.isSafeInteger(completed))return;
  return {event,service,route,release,time,completed,status,reference,kind:kind??null,durationMs:durationMs??null};
}
