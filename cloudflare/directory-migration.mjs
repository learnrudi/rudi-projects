import {readFileSync} from "node:fs";
import {createHash,randomUUID} from "node:crypto";
import {isDeepStrictEqual} from "node:util";
import {query} from "./provision.mjs";

const ddl=readFileSync(new URL("directory.sql",import.meta.url),"utf8").trim().split(/;\n\n/);
const normalize=s=>s.replace(" IF NOT EXISTS","").replace(/;$/,"").replace(/\s+/g," ").trim();
// The setup migration owns these additional objects in the same namespace.
// Verify every present definition, while directory enrollment creates only its own DDL.
const supplemental=readFileSync(new URL("workforce.sql",import.meta.url),"utf8")
  .replace(/^--.*$/gm,"").trim().split(/;\n\n/);
const expected=new Map([...ddl,...supplemental].map(s=>[s.match(/IF NOT EXISTS (\w+)/)[1],s]));

export async function directorySchema(run,apply=false){
  const list=()=>run("SELECT name,sql FROM sqlite_schema WHERE name GLOB 'workforce_*' AND sql IS NOT NULL");
  function missing(rows){
    for(const {name,sql} of rows){
      if(!expected.has(name)||normalize(sql)!==normalize(expected.get(name)))throw Error("Unexpected directory schema.");
    }
    return ddl.filter(sql=>!rows.some(r=>normalize(r.sql)===normalize(sql)));
  }
  const pending=missing(await list());
  if(!apply)return !pending.length;
  for(const sql of pending)await run(sql);
  if(missing(await list()).length)throw Error("Incomplete directory schema.");
  return true;
}

const current=`SELECT i.plan_uuid AS id,p.slug AS project,t.value->>'$.name' AS member,t.value->>'$.type' AS kind
  FROM projects p JOIN members m ON m.project=p.slug JOIN plan_ids i ON i.project=p.slug JOIN json_each(p.document,'$.team') t
  WHERE p.client IN ('rudi','rudi-online') AND p.active=1 AND m.enabled=1 AND m.role='owner' AND m.email=?
  ORDER BY i.plan_uuid,member`;
const snapshot=rows=>JSON.stringify(rows.map(r=>[r.id,r.member,r.kind]));
export const rosterDigest=rows=>createHash("sha256").update(snapshot(rows)).digest("hex");

function match(rows,{digest,matches}){
  if(!rows.length||rosterDigest(rows)!==digest||!Array.isArray(matches))throw Error("Review the current roster.");
  const groups=new Map(),members=rows.map(({project,member,kind})=>{
    if(!["human","agent"].includes(kind)||!member)throw Error("Review the profile type.");
    const candidates=matches.filter(m=>m.type===kind&&m.aliases.includes(member));
    if(candidates.length>1)throw Error("Ambiguous profile.");
    const [group]=candidates;
    const key=group??{};
    if(!groups.has(key))groups.set(key,{id:randomUUID(),projects:new Set()});
    const {id,projects}=groups.get(key);
    if(projects.has(project))throw Error("Same initiative conflict.");
    projects.add(project);
    return {project,member,kind,id,name:group?.name??member,personal:Number(group?.personal===true)};
  });
  for(const m of matches){
    if(!m.aliases.includes(m.name)||!Number.isSafeInteger(m.count)||m.count<2||
      groups.get(m)?.projects.size!==m.count||m.personal&&m.type!=="human")throw Error("Unverified match.");
  }
  if(matches.filter(m=>m.personal).length>1)throw Error("Select one personal identity.");
  return members;
}

function verify(rows,members){
  const ids=new Map();
  if(rows.length!==members.length)throw Error("Incomplete directory import.");
  for(const member of members){
    const row=rows.find(r=>r.project===member.project&&r.member===member.member);
    if(!row||row.personal!==member.personal||row.kind!==member.kind||row.name!==member.name||
       row.personal&&!row.linked||!row.id||ids.has(member.id)&&ids.get(member.id)!==row.id)
      throw Error("Directory readback conflict.");
    ids.set(member.id,row.id);
  }
  if(new Set(ids.values()).size!==ids.size)throw Error("Unapproved consolidation.");
}

// Import every placement in one statement. A stale roster, partial import,
// conflicting sign-in or duplicate placement cannot produce a partial batch.
export async function migrateDirectory(run,owner,review,apply=false){
  const rows=await run(current,[owner]);
  const members=match(rows,review);
  const schema=await directorySchema(run,apply);
  const read=()=>run(`SELECT d.*,s.member IS NOT NULL AS linked FROM workforce_import d
    LEFT JOIN project_signin_links s ON d.owner=s.email AND d.project=s.project AND d.member=s.member
    WHERE d.owner=?`,[owner]);
  let saved=schema?await read():[];
  const prior=saved.length>0;
  if(!prior&&apply){
    await run(`INSERT INTO workforce_import(owner,kind,name,id,personal,project,member)
      SELECT ?,value->>'$.kind',value->>'$.name',value->>'$.id',value->>'$.personal',value->>'$.project',value->>'$.member'
      FROM json_each(?) WHERE (SELECT json_group_array(json_array(id,member,kind)) FROM (${current}))=?
      AND NOT EXISTS(SELECT 1 FROM workforce_members WHERE owner=?)`,
      [owner,JSON.stringify(members),owner,snapshot(rows),owner]);
    saved=await read();
  }
  if(prior||apply)verify(saved,members);
  if(!isDeepStrictEqual(rows,await run(current,[owner])))throw Error("Roster changed during review.");
  return {schema,verified:prior||apply,profiles:new Set(members.map(m=>m.id)).size,placements:members.length,
    personal:members.filter(m=>m.personal).length};
}

export async function runMigration({api,email},db,mode){
  const run=(sql,params)=>query(api,db,sql,params);
  const review=JSON.parse(readFileSync(0,"utf8"));
  const result=await migrateDirectory(run,email,review,mode==="--migrate-directory-owner");
  console.log("RUDI directory",result);
}
