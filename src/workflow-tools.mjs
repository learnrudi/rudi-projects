// One definition for CLI, stdio MCP and hosted Owner MCP.
const string={type:"string"};
const options=(...values)=>({type:"string",enum:values});
const object=(properties,required=[])=>({type:"object",properties,required,additionalProperties:false});
const step=object({format:options("text","xlsx","png","jpg","pdf","csv","md"),days:{type:"integer",minimum:1,maximum:90},key:string,name:string,assignee:string,instruction:string,output:string,
  needs:{type:"array",items:string},skill:string,connector:string,kind:options("work","decision")},
  ["key","name","assignee","instruction","output"]);
const workflow=object({name:string,trigger:string,inputLabel:string,steps:{type:"array",items:step}},
  ["name","trigger","inputLabel","steps"]);
const version={type:"integer",minimum:1};
const offset={type:"integer",minimum:0};
const edit={revision:string,requestId:string};
const tool=(name,description,properties={},required=[],write=false)=>({
  name,description,inputSchema:object({id:string,...(write?edit:{}),...properties},
    ["id",...(write?["revision","requestId"]:[]),...required]),
  annotations:{readOnlyHint:!write,destructiveHint:false,openWorldHint:false}
});
export const workflowTools=[
  {...tool("operations_discover","First step for a new request, even a bare input. List authorized active Operation triggers before choosing a specialist. Match by meaning, ask if ambiguous, then verify operations_context and workflows_list. No execution."),
    inputSchema:object({offset})},
  tool("operations_work","List private Gantt dates and request groups with stable task IDs, dependencies, assignees, deliverables and Library documents. Five runs per page. Read a result with runs_read using the run id and stepKey.",{runId:string,query:string,offset}),
  tool("operations_context","Read the Operation, supervised manager, team instructions, capability requirements and host guidance. Verify actual access separately."),
  tool("workflows_list","List reusable Operation workflows and staffing gaps. Supply workflowId for one versioned definition including steps. Page by offset.",{workflowId:string,offset}),
  tool("workflows_save","Create a workflow or edit by workflowId and version. Steps have unique keys, days (1–90 calendar days) and format (text by default, or a required file). needs references earlier keys. Decisions require a human. Never launches agents.",
    {workflow,workflowId:string,version},["workflow"],true),
  tool("runs_list","List independent runs and eligible step keys, newest first. Page by offset. Filter by workflowId or search input with query.",
    {workflowId:string,query:string,offset}),
  tool("runs_read","Get one run, exact steps, claims, results, human reviews and history. Check readiness again before executing. Supply fileStep only for an explicit file download (returns base64).",{runId:string,fileStep:string},["runId"]),
  tool("runs_start","Start one Operation run for the given input at the selected workflow version. Reuse requestId on retry. Read back and claim ready steps in this host.",
    {workflowId:string,version,input:string},["workflowId","version","input"],true),
  tool("runs_update","Use current run version. Claim an eligible step by stepKey only after verifying required skill and connector, naming both when required. Execute in this host. Submit claim and result or block with reason in result. Retry a blocked step. Pause or resume a run. For non-text steps submit file with filename and standard base64 (1 MiB max) plus a text summary. Humans review in Workspace. Only with explicit permission use promote with projectName to create a linked private Project from a completed run.",
    {runId:string,version,action:options("claim","submit","block","retry","pause","resume","promote"),stepKey:string,projectName:string,
      file:object({filename:string,base64:string},["filename","base64"]),
      claim:string,result:string,skill:string,connector:string},["runId","version","action"],true)
];
export const workflowTool=name=>workflowTools.find(t=>t.name===name);
