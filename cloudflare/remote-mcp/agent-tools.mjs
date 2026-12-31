import {z} from "zod";

const key=z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._-]{0,79}$/);
const organization=z.literal("rudi");
const event=z.strictObject({
  eventId:key.describe("Stable event key of 8–80 characters. Retry unchanged."),
  outcomeId:key.describe("Stable request key shared by collaborating clients, 8–80 characters."),
  source:z.enum(["Codex","Claude Code","ChatGPT","Claude","Connected agent"]),
  taskId:key.optional(),conversation:key.optional().describe("Opaque reference only."),
  occurredAt:z.int().positive().describe("Original observation time, Unix seconds."),
  kind:z.enum(["progress","blocker","evidence","result","correction","suggestion"]),
  summary:z.string().trim().min(1).max(240).describe("Safe summary only. No credentials, paths, chat text, commands or tool output."),
  evidence:z.array(z.string().max(92)).max(6).optional().describe("References only, e.g. pr:repositoryId-42 or document:itemId.")
});

export function registerActivity(register,route){
  register("log_activity","Record authorized progress once without changing tasks. Use an enrolled initiative UUID. For unresolved RUDI work only, omit id and taskId to submit privately to the owner. Never infer completion.",
    {organization,id:z.uuid().optional(),event},false,args=>route("log_activity",args,true));
  register("activity_list","Read recent authorized outcomes or look up one event on the selected initiative. Follow nextBefore until null. Activity alone cannot verify completion.",
    {organization,id:z.uuid(),eventId:key.optional(),outcomeId:key.optional(),
      before:z.int().positive().optional(),limit:z.int().min(1).max(25).optional()},true,args=>route("activity_list",args));
}
