import {checksum} from "./storage.mjs";

export const fileHost="project-files.learnrudi.com";
export const baseWorkspace=env=>env.CLIENT==="rudi"&&env.HOST==="rudi-projects.learnrudi.com"&&
  !!env.WORKSPACE_OWNER&&!!env.WORKSPACE_AUD&&!!env.ACCESS_AUD&&env.WORKSPACE_AUD!==env.ACCESS_AUD;

export const tokenHash=token=>checksum(new TextEncoder().encode(token));
const ownerQuery=`SELECT p.revision,p.document FROM projects p JOIN members m ON m.project=p.slug
  WHERE p.client='rudi-online' AND p.active=1 AND p.slug=? AND m.email=? AND m.role='owner' AND m.enabled=1`;
const ready="EXISTS (SELECT 1 FROM library_delivery WHERE singleton=1)";
const result=(status,data={})=>({status,data});

function selectFiles(document,{folder,file}){
  const library=JSON.parse(document).library;
  if(!library)return [];
  if(folder!==undefined){
    if(file!==undefined||!folder||!library.folders.includes(folder))return [];
  }else if(typeof file!=="string")return [];
  return library.items.filter(item=>item.filename&&!item.url&&item.digest&&
    (folder!==undefined?item.folder===folder:item.id===file))
    .map(({id,digest,title,filename,folder,section,storedBytes})=>({id,digest,title,filename,folder,section,storedBytes}));
}

async function change(db,statement,slug,actor,event,id){
  const audit=db.prepare(`INSERT INTO workspace_activity(project,actor,event,subject)
    SELECT ?,?,?,? WHERE changes()=1`).bind(slug,actor.sub,event,id);
  const [saved]=await db.batch([statement,audit]);
  return saved.meta.changes===1;
}

async function issue(db,slug,actor,project,input){
  if(project.revision!==input.revision)return result(409);
  if(![1,7,30].includes(input.days))return result(400);
  const files=selectFiles(project.document,input);
  if(!files.length)return result(400);
  const token=Array.from(crypto.getRandomValues(new Uint8Array(32)),b=>b.toString(16).padStart(2,"0")).join("");
  const id=crypto.randomUUID();
  const now=Date.now();
  const expires=now+input.days*86400000;
  // Recheck the saved revision and grant in the write statement. Only the
  // creating browser receives the link. Neither plan nor audit stores the key.
  const insert=db.prepare(`INSERT INTO library_shares(id,token_hash,project,owner,folder,files,created,expires)
    SELECT ?,?,?,?,?,?,?,? WHERE ${ready} AND EXISTS (${ownerQuery} AND p.revision=?)`)
    .bind(id,await tokenHash(token),slug,actor.email,input.folder??null,JSON.stringify(files),now,expires,
      slug,actor.email,project.revision);
  if(!await change(db,insert,slug,actor,"share-files",id))return result(409);
  return result(201,{id,url:"https://"+fileHost+"/s#"+token,expires});
}

export async function manageShares(env,actor,slug,input){
  if(!baseWorkspace(env)||actor.email!==env.WORKSPACE_OWNER)return result(403);
  const db=env.DB;
  const project=await db.prepare(ownerQuery).bind(slug,actor.email).first();
  if(!project)return result(403);
  if(input===undefined){
    const {results}=await db.prepare(`SELECT id,folder,files->>'$[0].title' AS title,
      json_array_length(files) AS count,created,expires FROM library_shares
      WHERE project=? AND owner=? AND revoked IS NULL AND expires>? AND EXISTS (${ownerQuery})
      ORDER BY created DESC`).bind(slug,actor.email,Date.now(),slug,actor.email).all();
    const enabled=await db.prepare("SELECT "+ready+" AS enabled").first("enabled");
    return result(200,{enabled:!!enabled,revision:project.revision,links:results});
  }
  if(input?.action==="create")return issue(db,slug,actor,project,input);
  if(input?.action!=="revoke"||typeof input.id!=="string")return result(400);
  const revoke=db.prepare(`UPDATE library_shares SET revoked=?
    WHERE id=? AND project=? AND owner=? AND revoked IS NULL AND EXISTS (${ownerQuery})`)
    .bind(Date.now(),input.id,slug,actor.email,slug,actor.email);
  return result(await change(db,revoke,slug,actor,"unshare-files",input.id)?200:409);
}
