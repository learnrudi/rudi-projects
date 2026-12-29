import {z} from "zod";
import {workflowTool} from "../../src/workflow-tools.mjs";

const key=z.string().regex(/^[a-zA-Z0-9_-]{1,64}$/);
const label=z.string().trim().min(1).max(90);
const note=z.string().max(600).optional();
const origin={source:z.enum(["requested","recommended"]).optional(),reason:note};
const identity=z.strictObject({key,name:label,type:z.enum(["human","agent"]),profileId:z.uuid().optional(),...origin});
const placement=z.strictObject({profile:key,role:label,responsibilities:note,teamGroup:z.string().max(80).optional(),
  supervisor:key.optional(),skills:note,connectors:note,context:note,permissions:note,...origin});
const task=z.strictObject({key,name:label,start:z.iso.date(),end:z.iso.date().optional(),group:z.string().max(60).optional(),
  kind:z.enum(["work","milestone","decision","estimate","meeting"]).optional(),parent:key.optional(),assignee:z.string().max(120).optional(),
  needs:z.array(key).max(32).optional(),requires:z.array(z.strictObject({initiative:key,task:key})).max(12).optional(),
  notes:z.string().max(1400).optional(),criteria:note,comment:z.string().max(2000).optional(),...origin});
const document=z.union([
  z.strictObject({key,title:label,url:z.url({protocol:/^https$/}).max(2048),tasks:z.array(key).max(40).optional(),...origin}),
  z.strictObject({key,existing:z.literal(true),tasks:z.array(key).min(1).max(40),...origin})
]);
const output=z.strictObject({key,name:label,owner:label.optional(),due:z.iso.date().optional(),criteria:note,notes:note,...origin});
const version=z.int().positive();
const run=z.strictObject({runId:z.uuid(),version});
const workflow=z.strictObject({definition:z.fromJSONSchema(workflowTool("workflows_save").inputSchema.properties.workflow),
  workflowId:z.uuid().optional(),version:version.optional(),updateRuns:z.array(run).max(25).optional(),
  timing:z.strictObject({cadence:label,time:z.iso.time().optional(),timeZone:label}).optional(),...origin});
const initiative=z.strictObject({
  key,name:label,type:z.enum(["operation","project"]),month:z.string().regex(/^\d{4}-\d{2}$/),
  id:z.uuid().optional(),revision:z.string().max(100).optional(),objective:note,strategy:note,target:note,
  unit:z.string().trim().min(1).max(56).optional(),supervisor:key.optional(),
  supports:z.array(key).max(32).optional(),members:z.array(placement).max(50).optional(),
  workflows:z.array(workflow).max(12).optional(),tasks:z.array(task).max(80).optional(),
  documents:z.array(document).max(40).optional(),deliverables:z.array(output).max(40).optional(),
  referenceOnly:z.boolean().optional().describe("Use the existing initiative as a prerequisite or support target without editing it. Supply only key, id, revision, type, name, month and referenceOnly."),
  uploads:z.array(label).max(32).optional().describe("Required files still needing a web Library upload."),
  gaps:z.array(label).max(32).optional(),...origin
});
export const proposal=z.strictObject({
  enableUnits:z.boolean().optional(),profiles:z.array(identity).max(100),
  initiatives:z.array(initiative).min(1).max(32),
  selected:z.array(key).min(1).max(32).describe("Exactly the initiative keys to include. Omitted items are deferred. Revise nested selections before preview.")
});
export function registerSetup(register,route,organization){
  const review={organization,proposal};
  const requestId=z.string().regex(/^[a-zA-Z0-9_-]{8,80}$/);
  register("workforce_preview","Read only. From the authorized description, propose units, Operations, Projects, shared profiles, work and workflows. Match existing initiative IDs and revisions first. Review changes, missing prerequisites and selected work with the owner. No activation.",
    review,true,args=>route("workforce_preview",args));
  register("workforce_apply","Only after explicit owner approval of the exact preview. Create or extend selected initiatives together. A new selection requires another preview. No invitations, connected accounts, runs or messages. Retry only unchanged requests.",
    {...review,requestId,reviewVersion:z.string().regex(/^[a-f0-9]{64}$/)},false,args=>route("workforce_apply",args,true));
  register("workforce_status","Verify a saved setup by its request ID after a timeout or in a new authorized chat.",
    {organization,requestId},true,args=>route("workforce_status",args));
}
