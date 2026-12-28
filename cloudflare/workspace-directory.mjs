import {z} from "zod";
import {mutations} from "./remote-mcp/owner-changes.mjs";
import {ownerStore} from "./remote-mcp/owner-store.mjs";
import {result} from "./invitations.mjs";

// Only the base owner dashboard requests these two fields, in the same
// snapshot as its Team rows. Membership and visible tabs still apply.
const match=` FROM workforce_import d WHERE d.owner=m.email AND m.role='owner'
  AND d.project=p.slug AND d.member=t.value->>'$.name' AND d.kind=t.value->>'$.type'`;
export const directoryFields=`,'profileId',(SELECT d.id${match}),'directoryName',(SELECT d.name${match})`;

const fields=mutations.find(([name])=>name==="teams_member_save")[2];
const schema=z.strictObject({id:fields.id,revision:fields.revision,requestId:fields.requestId,
  profileId:z.uuid(),member:fields.member.pick({name:true,type:true,role:true,supervisor:true}).required({type:true,role:true})});
export async function assignProfile(env,actor,{action,...input}){
  const parsed=schema.safeParse(input);
  if(!parsed.success||!parsed.data.member.role.trim())return result(400,{reason:"directoryChanged"});
  const receipt=await ownerStore(env,actor,"Workspace").write("teams_member_save",parsed.data);
  return receipt.error?result(409,{reason:"directoryChanged"}):result(200,receipt);
}
