import {readFileSync} from "node:fs";
import {createPlan} from "../src/plan.mjs";
import {decompose} from "./storage.mjs";
import {sampleOwner} from "./sandbox.mjs";

export const schemas=["schema","workspace","activity","agent-activity","profile","manager","directory"];
export function schema(){
  return schemas.flatMap(name=>readFileSync(new URL(name+".sql",import.meta.url),"utf8").trim().split(/;\n\n/));
}

export async function seed(run){
  for(const [index,name] of ["Sample launch","Sample editorial calendar"].entries()){
    const plan=createPlan(name,"2027-01",index?"campaign":"project","Jordan Example");
    const slug="w-"+String(index+1).repeat(64);
    const {document}=await decompose(plan,slug,plan.type);
    await run("INSERT INTO projects(slug,client,revision,document,active,edited_by,edited_at) "+
      "VALUES(?,'rudi-online',?,?,1,'sample-owner',?) ON CONFLICT(slug) DO NOTHING",
      [slug,crypto.randomUUID(),document,new Date().toISOString()]);
    await run("INSERT INTO members(project,email,role,enabled) VALUES(?,?,'owner',1) ON CONFLICT DO NOTHING",
      [slug,sampleOwner]);
  }
}
