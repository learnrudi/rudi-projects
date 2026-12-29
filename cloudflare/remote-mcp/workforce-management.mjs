import {z} from "zod";

const scope={organization:z.literal("rudi")};
const page={offset:z.int().min(0).max(1000000).optional(),limit:z.int().min(1).max(25).optional()};
const key=z.string().regex(/^[a-z][a-z0-9-]{1,47}$/);
// JSON Schema consumers may reject Unicode property escapes without the JS u flag.
const labelPattern=/^[\p{L}\p{N}][\p{L}\p{N} .+#&()_-]*$/u;
const label=z.string().trim().min(1).max(80).refine(value=>labelPattern.test(value))
  .describe("Start with a letter or number. Use letters, numbers, spaces or .+#&()_- only.");
const skills=z.array(label).max(24),connectors=z.array(key).max(16);
const permission=z.enum(["read","write"]);
const policy={id:z.uuid(),sourceId:key,actions:z.array(permission).max(2),
  expiresAt:z.iso.datetime({precision:3}).optional()};
const assignment={profileId:z.uuid(),taskId:z.string().regex(/^[a-zA-Z0-9_-]{1,80}$/).optional(),runId:z.uuid().optional()};
const program=z.strictObject({kind:z.literal("program"),programId:key,name:label,
  initiativeIds:z.array(z.uuid()).max(32).describe("Related initiatives. An empty list retires the grouping. No inherited access.")});
const proposal=z.discriminatedUnion("kind",[
  z.strictObject({kind:z.literal("title"),profileId:z.uuid(),title:z.union([label.max(60),z.literal("")])}),
  z.strictObject({kind:z.literal("capabilities"),profileId:z.uuid(),skills,connectors}),
  z.strictObject({kind:z.literal("source"),sourceId:key,connector:key,
    resource:z.string().regex(/^[a-z0-9][a-z0-9._-]{0,47}(\/[a-z0-9][a-z0-9._-]{0,47}){0,3}$/)
      .describe("Non-secret logical resource alias. No credentials, URL or account details."),enabled:z.boolean()}),
  z.strictObject({kind:z.literal("initiative"),...policy}),
  z.strictObject({kind:z.literal("assignment"),...policy,...assignment}),
  program
]);
export const workforceTools=["workforce_catalog","workforce_manage_preview","workforce_manage_apply",
  "workforce_access_check","teams_recommend","workforce_history"];

export function registerManagement(register,route){
  const [catalog,preview,apply,check,recommend,history]=workforceTools;
  const view=(name,description,fields)=>register(name,description,{...scope,...fields},true,args=>route(name,args));
  view(catalog,"List reusable profiles, sources, Programs or initiative policies. For local connector labels use profiles with both id and profileId. Check withheld counts. Labels and policies grant no access. Follow nextOffset.",
    {section:z.enum(["profiles","sources","programs","policies"]),id:z.uuid().optional(),profileId:z.uuid().optional(),...page});
  view(preview,"Review one shared title, RUDI capability, source, Program or resource policy. Use aliases only. Assignment actions require expiry in UTC with milliseconds and a supervised agent. Empty actions revoke. Does not connect accounts.",{proposal});
  register(apply,"Only after explicit owner approval of the exact workforce_manage_preview. Reuse the same requestId and payload on retry. No provider authorization or execution.",
    {...scope,proposal,reviewVersion:z.string().regex(/^[a-f0-9]{64}$/),requestId:z.string().regex(/^[a-zA-Z0-9_-]{8,80}$/)},
    false,args=>route(apply,args,true));
  view(check,"Recheck an exact resource action before use. Requires current Workspace policy AND separate host and provider authorization. Never accepts secrets or executes actions.",
    {id:z.uuid(),sourceId:key,action:permission,...assignment});
  view(recommend,"Check one supervised initiative and suggest existing specialists. Review exact IDs, gaps and local duties. Preview teams_member_save with profileId before adding a member. Does not grant access.",
    {id:z.uuid(),role:label,skills,connectors,...page});
  view(history,"Inspect reviewed Workforce management changes. Filter by initiative, profile or source. Recheck effective access separately.",
    {id:z.uuid().optional(),profileId:z.uuid().optional(),sourceId:key.optional(),...page});
}
