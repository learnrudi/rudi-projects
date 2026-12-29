// The owner can reuse the actual profile without changing sign-ins or
// publishing an edit to an already approved viewer snapshot.
function personActions(panel,person){
  const profile=person.displayGroup;
  const key={id:person.personId,version:person.personVersion};
  function section(title,submit,save){
    const details=node(panel,"details",undefined,"personEdit");
    node(details,"summary",title);
    const form=node(details,"form");
    const fields=node(form,"div");
    const warning=node(form,"p");
    warning.setAttribute("role","alert");
    const action=node(form,"button",submit,"primary");
    action.type="submit";
    form.onsubmit=async event=>{
      event.preventDefault();
      action.disabled=true;
      try{
        await save();
        location.reload();
      }catch(error){
        warning.textContent=error.message;
        action.disabled=false;
      }
    };
    return fields;
  }
  function field(parent,label,max,value=""){
    const input=node(node(parent,"label",label),"input");
    input.maxLength=max;
    input.value=value;
    return input;
  }
  const edit=section("Edit profile","Save name",()=>request("renamePerson",{...key,name:name.value.trim()}));
  const name=field(edit,"Display name",100,profile.name);
  name.required=true;
  name.pattern="[^,]+";
  node(edit,"p","Used across your Team directory. Sign-ins and approved viewer labels stay the same.");
  if(!profile.destinations.length)return;
  const more=section("Add to initiative","Add assignment",()=>{
    const target=profile.destinations.find(item=>item.slug===pick.value);
    return request("placePerson",{...key,slug:target.slug,planRevision:target.planRevision,
      role:role.value.trim(),group:group.value.trim()});
  });
  const pick=grantSelect(more,"Initiative",profile.destinations.map(item=>[item.name,item.slug]));
  pick.required=true;
  const role=field(more,"Role",120);
  const group=field(more,"Group",80);
  node(more,"p","Adds this person to the team. Access stays the same and no invitation is sent.");
}
