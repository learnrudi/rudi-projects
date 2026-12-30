// The optional final object is never a tab. Legacy grants keep their old
// membership role and default order. A hidden grant is always the empty array.
export const roles=["viewer","contributor","manager"];
export function validPolicy(value,tabs){
  return value&&Object.keys(value).length===2&&roles.includes(value.role)&&
    (tabs.length?tabs.includes(value.first):value.first===null);
}
export function packGrant({tabs,policy}){
  return JSON.stringify(policy&&tabs.length?[...tabs,policy]:tabs);
}
export function unpackGrant(raw){
  const value=JSON.parse(raw);
  if(!Array.isArray(value))return {};
  const policy=typeof value.at(-1)==="object"?value.pop():undefined;
  if(policy!==undefined&&!validPolicy(policy,value)||!value.every(key=>typeof key==="string"))return {};
  return {keys:value,policy};
}
export function presentation(tabs,raw,role="viewer"){
  const {keys,policy}=unpackGrant(raw);
  if(!policy)return {tabs,role};
  return arrange(tabs,keys,policy);
}
export function arrange(tabs,keys,policy){
  const order=[...new Set([...keys,...tabs])].filter(key=>tabs.includes(key));
  return {tabs:order,role:policy.role,first:order.includes(policy.first)?policy.first:order[0]};
}
export function assignable(row,allowed,actor){
  return row.email!==actor.email&&!row.pending&&row.role!=="manager"&&row.tabs.every(key=>allowed.includes(key));
}
// Indices are relative to the server's allowlist. The preview is always read-only.
export function previewLayout(code,allowed,tabs){
  const [role,first,...indices]=code.split("-").map(Number);
  const keys=indices.map(index=>allowed[index]);
  if(!roles[role]||keys.length!==tabs.length||new Set(keys).size!==keys.length||
    keys.some(key=>!tabs.includes(key))||tabs.length&&!keys.includes(allowed[first]))return;
  return {tabs:keys,first:allowed[first],role:roles[role]};
}
export function attributes({tabs,first,role},preview=false){
  const position=first&&tabs.includes(first)?' data-open-first="'+first+'"':"";
  const label=preview?' data-preview-role="'+role+'"':"";
  return ' data-visible-tabs="'+tabs.join(" ")+'"'+position+label;
}
