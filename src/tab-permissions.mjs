// Only change visibility in the draft. The host still validates each saved grant.
function tabVisibilityControls(group,changed){
  const menus=[...group.querySelectorAll("select:not(:disabled)")];
  if(!menus.length)return;
  const bar=add(group,"div","tabVisibility");
  group.querySelector("label").before(bar);
  const count=add(bar,"span");
  count.setAttribute("role","status");
  function apply(visible){
    for(const menu of menus){
      if(!visible)menu.value="hidden";
      else if(menu.value==="hidden")menu.value="view";
    }
    refresh();
    changed?.();
  }
  const hide=action(bar,"Hide all",()=>apply(false));
  const show=action(bar,"Show all",()=>apply(true));
  function refresh(){
    const visible=menus.filter(menu=>menu.value!=="hidden").length;
    count.textContent=visible+" of "+menus.length+" visible";
    hide.disabled=visible===0;
    show.disabled=visible===menus.length;
  }
  for(const menu of menus)menu.addEventListener("change",refresh);
  refresh();
}
