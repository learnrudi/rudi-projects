import {denied,result,workspaceUser} from "./invitations.mjs";
import {baseWorkspace} from "./library-shares.mjs";

// A personal display card belongs to this authenticated account only. It cannot
// assign a role, establish a team identity or change the address used by Access.
const clean=(v,n)=>typeof v==="string"&&v.length<=n&&v===v.trim()&&!/[\u0000-\u001f\u007f]/.test(v);
function portrait(value){
  if(value==="")return true;
  if(typeof value!=="string"||value.length>90000||!/^data:image\/jpeg;base64,[A-Za-z0-9+/]+={0,2}$/.test(value))return false;
  try{
    const raw=atob(value.slice(23));
    return raw.startsWith("\xff\xd8\xff")&&raw.endsWith("\xff\xd9");
  }catch{return false}
}
export async function personalProfile(env,actor,input){
  if(!baseWorkspace(env)||!workspaceUser(env,actor)||!env.ACCESS_ISSUER)return denied();
  return accountProfile(env.DB,[env.ACCESS_ISSUER,actor.email],input);
}

export async function accountProfile(db,key,input){
  const {action,name,title,photo,version}=input;
  if(action==="profile"){
    if(Object.keys(input).length!==1)return result(400);
    const row=await db.prepare("SELECT name,title,photo,version FROM workspace_profiles WHERE issuer=? AND email=?")
      .bind(...key).first();
    return result(200,row||{name:"",title:"",photo:"",version:0});
  }
  if(action!=="saveProfile"||Object.keys(input).some(k=>!["action","version","name","title","photo"].includes(k))||
      !clean(name,100)||!name||!clean(title,120)||!portrait(photo)||!Number.isSafeInteger(version)||version<0)
    return result(400,{reason:"invalidProfile"});
  const stmt=version===0?
    db.prepare("INSERT INTO workspace_profiles(issuer,email,name,title,photo,version) VALUES(?,?,?,?,?,1) ON CONFLICT DO NOTHING")
      .bind(...key,name,title,photo):
    db.prepare("UPDATE workspace_profiles SET name=?,title=?,photo=?,version=version+1 WHERE issuer=? AND email=? AND version=?")
      .bind(name,title,photo,...key,version);
  if((await stmt.run()).meta.changes!==1)return result(409,{reason:"profileChanged"});
  return result(200,{version:version+1});
}

// Respond with opaque, snapshot-local groups. Only owners can correlate other
// members. A display name, title or pending invitation never implies identity.
export function groupSignins(team,row,keys){
  const verified=new Map(JSON.parse(row.verifiedLinks).map(link=>[link.member,link.email]));
  for(const person of team){
    if(person.type!=="human")continue;
    const email=verified.get(person.name);
    if(!email)continue;
    if(!keys.has(email))keys.set(email,keys.size+1);
    person.identity=keys.get(email);
  }
}
