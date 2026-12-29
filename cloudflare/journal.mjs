import {readdirSync,mkdirSync,readFileSync,renameSync,writeFileSync,unlinkSync} from "node:fs";
import {signature} from "./client-access.mjs";
import {registeredTarget} from "./request.mjs";
import {pilot} from "./account.mjs";

const directory=new URL("../private/launch/",import.meta.url);
const path=file=>new URL(file,directory);

// The launch journals, never a hostname alone, enroll standard deployments.
export function registeredClients(root=directory){
  const clients=[];
  for(const entry of readdirSync(root,{withFileTypes:true})){
    if(!entry.name.endsWith(".json"))continue;
    if(!entry.isFile()||!/^[a-z0-9][a-z0-9-]{0,46}[a-z0-9]\.json$/.test(entry.name))
      throw Error("Unexpected launch record. Check the registry before publishing.");
    clients.push(entry.name.slice(0,-5));
  }
  if(!clients.includes(pilot.client))throw Error("Missing RUDI launch record");
  return [pilot.client,...clients.filter(client=>client!==pilot.client).sort()];
}

export async function exclusive(client,work){
  mkdirSync(directory,{recursive:true,mode:0o700});
  const lock=path(client+".lock");
  try{writeFileSync(lock,String(process.pid),{mode:0o600,flag:"wx"})}
  catch{throw Error("Client launch locked. Check for an unfinished launch before retrying.")}
  try{return await work()}finally{unlinkSync(lock)}
}

export function journal(client){
  const file=path(client+".json");
  return {
    read(){
      try{return JSON.parse(readFileSync(file,"utf8"))}
      catch(error){if(error.code!=="ENOENT")throw error}
    },
    write(data){
      const temp=path(client+"-"+crypto.randomUUID()+".tmp");
      writeFileSync(temp,JSON.stringify(data,null,2),{mode:0o600,flag:"wx"});
      renameSync(temp,file);
    }
  };
}

// Keep account and project checkpoints separate. Never change the original pilot receipt.
export function openLaunch(connection,request,original,store){
  const {target,action,clientName}=request;
  const {client,slug}=target;
  const key=signature([connection.account,connection.email,client,clientName]);
  const rudi=client===pilot.client;
  let data=store.read();
  if(data?.portal)throw Error("A client portal has its own approved project and sign-in settings.");
  if(!data){
    if(!rudi&&action!=="create")throw Error("No matching client deployment receipt");
    const short=target.host===client+"."+pilot.zone;
    const resources=rudi?{...original}:{resourceStyle:"workspace",...(short?{companySubdomain:client}:{})};
    data={key,resources,projects:[]};
  }
  const registered=registeredTarget(client,slug,data.resources);
  if(registered.worker!==target.worker||registered.database!==target.database||registered.bucket!==target.bucket)
    throw Error("Workspace resources differ from the launch receipt.");
  if(registered.host!==target.host)
    throw Error("Select the address used at first launch. Existing organizations cannot change hosts here.");
  if(data.key!==key)throw Error("Client or operator mismatch");
  if(rudi){
    if(slug===pilot.slug)throw Error("Building RUDI Projects is protected. Choose a new project.");
    if(signature(data.resources)!==signature(original))throw Error("Original RUDI receipt changed");
  }
  let project=data.projects.find(p=>p.slug===slug);
  const fingerprint=signature(request);
  if(project&&project.fingerprint!==fingerprint)throw Error("That project URL has a different launch request");
  if(!project){
    if(data.projects.some(p=>!p.live))throw Error("Finish the pending project first");
    if(action==="create"&&data.projects.length)throw Error("Client already exists. Select an existing workspace.");
    project={slug,fingerprint};
    data.projects.push(project);
  }
  const state={...data.resources,...project,live:!!project.live,seeded:!!project.seeded,initial:project.initial};
  function save(changes){
    let changed=false;
    for(const [name,value] of Object.entries(changes)){
      if(state[name]===value)continue;
      const perProject=["initial","live","seeded"].includes(name);
      if(!perProject&&rudi)throw Error("The RUDI pilot infrastructure is read-only");
      (perProject?project:data.resources)[name]=value;
      state[name]=value;
      changed=true;
    }
    if(changed)store.write(data);
  }
  return {state,save,begin:()=>store.write(data)};
}
