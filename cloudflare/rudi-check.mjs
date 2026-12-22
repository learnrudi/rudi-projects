import {checkpoint,pilot} from "./account.mjs";
import {query} from "./provision.mjs";
import {launch} from "./launch.mjs";

export function verificationInput(operator){
  return {client:"RUDI",project:"Launch verification",ownerName:"Brandon Z. Hoff",owner:operator.email,
    month:"2026-12",members:[],action:"reuse"};
}

export async function testRudi(operator){
  const {state}=await checkpoint(operator,false);
  const run=(sql,params)=>query(operator.api,state.db,sql,params);
  const snapshot=()=>run("SELECT revision,active FROM projects WHERE slug=? AND client=?",[pilot.slug,pilot.client]);
  const before=await snapshot();
  if(before.length!==1||!before[0].active)throw Error("Original pilot missing");
  const input=verificationInput(operator);
  const first=await launch(operator,input);
  const read=()=>run("SELECT p.active,p.revision,m.role,m.email,m.enabled FROM projects p JOIN members m ON p.slug=m.project WHERE p.slug=? AND p.client=?",
    ["launch-verification",pilot.client]);
  const rows=await read();
  if(rows.length!==1||!rows[0].active||!rows[0].enabled||rows[0].role!=="owner"||rows[0].email!==operator.email)
    throw Error("Expected one RUDI owner");
  const again=await launch(operator,input);
  if(!again.existing||again.url!==first.url||JSON.stringify(rows)!==JSON.stringify(await read())||
    JSON.stringify(before)!==JSON.stringify(await snapshot()))throw Error("Launch did not preserve project revisions");
  console.log("RUDI launch and replay verified. Original pilot unchanged. Exactly one owner.",again.url);
}
