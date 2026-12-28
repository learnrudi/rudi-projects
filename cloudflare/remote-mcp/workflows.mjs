import {z} from "zod";
import {workflowTools} from "../../src/workflow-tools.mjs";

export function registerWorkflows(register,route,organization){
  for(const {name,description,inputSchema,annotations} of workflowTools){
    const write=!annotations.readOnlyHint;
    const fields={organization,...(inputSchema.properties.id?{id:z.uuid()}:{})};
    for(const [key,input] of Object.entries(inputSchema.properties)){
      if(key==="id")continue;
      const field=z.fromJSONSchema(input);
      fields[key]=inputSchema.required.includes(key)?field:field.optional();
    }
    if(write)fields.preview=z.boolean().optional();
    register(name,description,fields,!write,args=>route(name,args,write));
  }
}
