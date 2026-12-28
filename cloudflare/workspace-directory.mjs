import {z} from "zod";
import {mutations} from "./remote-mcp/owner-changes.mjs";
import {ownerStore} from "./remote-mcp/owner-store.mjs";
import {result} from "./invitations.mjs";

// This projection is used only in the base owner's dashboard. It never joins
// account display cards or publishes an owner's vocabulary to a viewer.
const match=` FROM workforce_import d LEFT JOIN workspace_team_titles h
  ON h.owner=d.owner AND h.profile_id=d.id WHERE d.owner=m.email AND m.role='owner'
  AND d.project=p.slug AND d.member=t.value->>'$.name' AND d.kind=t.value->>'$.type'`;
export const directoryFields=`,'profileId',(SELECT d.id${match}),'directoryName',(SELECT d.name${match}),
  'title',(SELECT h.title${match}),'titleRevision',coalesce((SELECT h.revision${match}),0),
  'responsibilities',CASE WHEN m.role='owner' THEN t.value->>'$.responsibilities' END`;

export const teamChoices=(db,email)=>db.prepare(
  "SELECT kind,name FROM workspace_team_choices WHERE owner=? ORDER BY name_key").bind(email);

const common=mutations.find(([name])=>name==="teams_member_save")[2];
const editFields={id:common.id,revision:common.revision,requestId:common.requestId};
const member=common.member.pick({name:true,type:true,role:true,teamGroup:true,supervisor:true})
  .extend({responsibilities:z.string().max(600).optional()}).required({type:true});
const assign=z.strictObject({...editFields,profileId:z.uuid(),member:member.required({role:true})});
const edit=z.strictObject({...editFields,previous:common.member.shape.name,member});
const label=z.string().max(60).regex(/^[^\x00-\x1f\x7f]*$/).transform(s=>s.normalize("NFC").trim().replace(/\s+/g," "));
const title=z.strictObject({profileId:z.uuid(),revision:z.int().nonnegative(),title:label});
const choice=z.strictObject({kind:z.enum(["role","group"]),name:label});
const changed=(code=409)=>result(code,{reason:"directoryChanged"});

// Recheck the visible, owned assignment inside the write. A stale tab cannot
// resurrect a removed profile, change a client record or overwrite a newer title.
async function setTitle(db,email,input){
  const parsed=title.safeParse(input);
  if(!parsed.success)return changed(400);
  const {profileId,revision,title:value}=parsed.data;
  const owned=`EXISTS (SELECT 1 FROM workforce_import d JOIN workforce_roster r
    ON r.project=d.project AND r.member=d.member AND r.kind=d.kind AND r.owner=d.owner
    JOIN projects p ON p.slug=r.project AND p.client='rudi-online'
    WHERE d.owner=? AND d.id=? AND NOT EXISTS (SELECT 1 FROM workspace_client_plans c
      WHERE c.project=p.slug AND c.client_id IS NOT NULL))`;
  const statement=revision===0?
    db.prepare("INSERT INTO workspace_team_titles(owner,profile_id,title) SELECT ?,?,? WHERE "+owned+
      " ON CONFLICT DO NOTHING").bind(email,profileId,value,email,profileId):
    db.prepare("UPDATE workspace_team_titles SET title=?,revision=revision+1 WHERE owner=? AND profile_id=? AND revision=? AND "+
      owned).bind(value,email,profileId,revision,email,profileId);
  return (await statement.run()).meta.changes===1?result(200,{revision:revision+1}):changed();
}

async function addChoice(db,email,input){
  const parsed=choice.safeParse(input);
  if(!parsed.success||!parsed.data.name)return result(400,{reason:"invalidChoice"});
  const {kind,name}=parsed.data;
  const saved=await db.prepare("INSERT INTO workspace_team_choices(owner,kind,name,name_key) VALUES(?,?,?,?) ON CONFLICT DO NOTHING")
    .bind(email,kind,name,name.normalize("NFKC").toLowerCase()).run();
  return saved.meta.changes===1?result(201):result(409,{reason:"duplicateChoice"});
}

export async function directoryAction(env,actor,{action,...input}){
  if(action==="directoryChoice")return addChoice(env.DB,actor.email,input);
  if(action==="directoryTitle")return setTitle(env.DB,actor.email,input);
  const adding=action==="directoryAssign";
  const parsed=(adding?assign:edit).safeParse(input);
  if(!parsed.success||adding&&!parsed.data.member.role.trim())return changed(400);
  // The same guarded owner transaction handles revision checks, receipt replay,
  // sign-in invariants and the audit entry for both forms of assignment.
  const receipt=await ownerStore(env,actor,"Workspace").write("teams_member_save",parsed.data);
  return receipt.error?changed():result(200,receipt);
}
