// One editor for per-recipient settings, used by both permission surfaces.
function accessLayout(parent,viewer,allowed,title,changed,managed=false,portal=false){
  const el=(host,tag,text,cls)=>{
    const item=document.createElement(tag);
    if(cls)item.className=cls;
    if(text)item.textContent=text;
    host.append(item);
    return item;
  };
  const fields=el(parent,"div",null,"accessLayout");
  function menu(name){
    const label=el(fields,"label",name);
    const select=el(label,"select");
    select.setAttribute("aria-label",name);
    return select;
  }
  const role=menu("Initiative role");
  const labels={viewer:"Viewer",contributor:"Contributor",manager:"Manager"};
  for(const [key,label] of Object.entries(labels))if(!managed||key!=="manager")role.add(new Option(label,key));
  role.value=viewer.role??"viewer";
  role.disabled=!!viewer.pending;
  const first=menu("Open first");
  const hint=el(fields,"small");
  const original=viewer.first??viewer.tabs[0]??"";
  const order=[...new Set([...viewer.tabs,...allowed])];
  const lines=new Map();
  const visible=()=>order.filter(key=>lines.get(key).visible());
  const policy=()=>({role:role.value,first:first.value||null});
  function refresh(value=first.value){
    const tabs=visible();
    first.replaceChildren();
    for(const key of tabs)first.add(new Option(title(key),key));
    first.value=tabs.includes(value)?value:tabs[0]??"";
    first.disabled=!tabs.length;
    const access=role.value;
    hint.textContent=access==="manager"?
      "Managers can edit the selected initiative data, including private work in shared views. Team allows them to manage existing sign-ins. Organization and ownership stay with the owner.":
      access==="contributor"?(portal?"Can change dates and status on approved work in Gantt, Tasks and Board.":"Can edit work in Gantt, Tasks and Board. Other tabs are read only."):
      "Can view selected tabs only. Board and List share the Tasks tab when both are visible.";
    for(const [key,{row,input,up,down}] of lines){
      if(input.tagName==="SELECT"){
        const edit=access==="manager"&&["overview","team","gantt","tasks","board","calendar","library"].includes(key)||
          access==="contributor"&&["tasks","gantt","board"].includes(key);
        input.options[1].textContent=edit?"Can edit":"View only";
      }
      up.disabled=key===order[0];
      down.disabled=key===order.at(-1);
    }
    // Reorder existing nodes without losing the active control.
    for(const key of order){
      const {row}=lines.get(key);
      const parent=row.parentElement;
      const index=order.indexOf(key);
      const before=parent.querySelectorAll(".grantRow")[index];
      if(row!==before)parent.insertBefore(row,before??null);
    }
  }
  function attach(key,row,input,isVisible){
    row.classList.add("grantRow");
    function move(direction,step,icon){
      const btn=el(row,"button",icon,"grantMove");
      btn.type="button";
      btn.setAttribute("aria-label","Move "+title(key)+" "+direction);
      btn.onclick=event=>{
        event.preventDefault();
        const index=order.indexOf(key);
        order.splice(index,1);
        order.splice(index+step,0,key);
        refresh();
        (btn.disabled?input:btn).focus();
        changed();
      };
      return btn;
    }
    lines.set(key,{row,input,visible:isVisible,up:move("up",-1,"↑"),down:move("down",1,"↓")});
  }
  const same=()=>role.value===(viewer.role??"viewer")&&first.value===original&&
    JSON.stringify(visible())===JSON.stringify(viewer.tabs);
  role.onchange=()=>{refresh();changed()};
  first.onchange=changed;
  function preview(allowed){
    const indices=visible().map(key=>allowed.indexOf(key));
    return [Object.keys(labels).indexOf(role.value),Math.max(0,allowed.indexOf(first.value)),...indices].join("-");
  }
  return {attach,refresh,original,visible,policy,same,preview};
}
