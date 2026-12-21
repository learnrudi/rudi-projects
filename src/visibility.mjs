// The v1 Cloud contract calls the list view "tasks". Navigation never authorizes a mutation.
const areas=["overview","team","gantt","tasks","deliverables","analytics","library"];
const exported=new Set(["overview","team","gantt","tasks","library"]);
export function navigation(tabs){
  if(!tabs||typeof tabs!=="object"||Array.isArray(tabs)||Object.keys(tabs).length!==areas.length||
    !areas.every(key=>Object.hasOwn(tabs,key)&&["hidden","view","edit"].includes(tabs[key])))return [];
  return areas.filter(key=>tabs[key]!=="hidden").map(key=>key==="tasks"?"list":key);
}

// The Cloud integration supplies its v1 validator. Never infer rights from roles or saved controls.
export function decisionNavigation(result,validate){
  if(typeof validate!=="function"||!validate(result)||result.version!==1||
      result.decision!=="allow"||!result.access)return [];
  return navigation(result.access.tabs);
}

// Static exports consume an explicit profile, never a cached authorization decision.
// A schedule-only profile retains the compact timeline and Details interaction.
export function reviewTabs(workspace){
  if(workspace!==undefined&&(!workspace||Array.isArray(workspace)||typeof workspace!=="object"))
    throw Error("Review the workspace settings.");
  const requested=workspace?.tabs;
  if(requested!==undefined){
    if(!requested||typeof requested!=="object"||Array.isArray(requested)||
      !Object.entries(requested).every(([key,level])=>areas.includes(key)&&
        (level==="hidden"||level==="view"&&exported.has(key))))
      throw Error("Review the read-only tab selection.");
  }
  const tabs=Object.fromEntries(areas.map(key=>{
    const visible=workspace?exported.has(key):["gantt","tasks"].includes(key);
    return [key,requested===undefined?(visible?"view":"hidden"):requested[key]??"hidden"];
  }));
  if(!navigation(tabs).length)throw Error("Select at least one reviewed tab.");
  return tabs;
}
