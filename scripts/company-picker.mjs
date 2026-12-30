// Keep the initiative URL and draft key stable. Remove other samples before
// the editor clones its template, so Save copy exports only the chosen plan.
const companySource=document.getElementById("companyPlans");
if(companySource){
  const samples=JSON.parse(companySource.textContent);
  const requested=new URLSearchParams(location.search).get("view");
  const chosen=samples.find(s=>s.type===requested)||samples[0];
  const search=chosen===samples[0]?"":"?view="+chosen.type;
  if(location.search!==search)history.replaceState(null,"",location.pathname+search+location.hash);
  document.getElementById("baseline").textContent=chosen.snapshot;
  companySource.remove();
  if(samples.length>1)queueMicrotask(()=>{
    const picker=document.createElement("select");
    picker.setAttribute("aria-label","Demo initiative");
    picker.className="companyPicker";
    for(const s of samples)picker.add(new Option(s.label,s.type,false,s===chosen));
    picker.onchange=()=>location.assign(location.pathname+(picker.value===samples[0].type?"":"?view="+picker.value));
    document.querySelector("header .actions").prepend(picker);
  });
}
