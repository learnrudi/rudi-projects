import {readFileSync,writeFileSync} from "node:fs";
import {pathToFileURL} from "node:url";
import {tools,actionFor,vocabulary} from "./mcp.mjs";

const manifest=JSON.parse(readFileSync(new URL("../manifest.json",import.meta.url),"utf8"));
export const referenceFile=new URL(manifest.mcp?"./cli-mcp.md":"../docs/cli-mcp.md",import.meta.url);
const code=text=>"`"+text+"`";

function describe(schema){
  if(schema.enum)return schema.enum.map(code).join(" or ");
  if(schema.type==="array")return "array of "+describe(schema.items);
  if(schema.type==="integer")return "integer ≥ "+schema.minimum+(schema.maximum?" and ≤ "+schema.maximum:"");
  return schema.type;
}

function argumentsList(schema,prefix=""){
  const lines=[];
  for(const [key,child] of Object.entries(schema.properties)){
    const field=prefix+key;
    const required=schema.required.includes(key)?"required":"optional";
    lines.push("| "+code(field)+" | "+required+" | "+describe(child)+" |");
    if(child.type==="array"&&child.items.type==="object")lines.push(...argumentsList(child.items,field+"[]."));
    if(child.type==="object")lines.push(...argumentsList(child,field+"."));
  }
  return lines;
}

export function renderReference(){
  const ordered=tools.filter(t=>!t.name.startsWith("projects_")).sort((a,b)=>a.name<b.name?-1:a.name>b.name?1:0);
  const lines=["# "+manifest.name+" CLI and MCP reference","",
    "Generated from "+code("src/mcp.mjs")+" for "+manifest.version+". Run "+code("node src/tool-reference.mjs --write")+" to refresh.","",
    "Run "+code("rudi-workspace --help <command>")+" for the JSON schema. Pass one JSON object as an argument or on standard input. Use "+code("--direct --dir <verified-folder>")+" for a verified flat folder. Add "+code("--workspace-tree")+" for a categorized root or "+code("--initiative-tree")+" for single-level initiative folders on each CLI or MCP invocation. The MCP tool takes the same object.","",
    "These tools operate on authorized local plans. A profile, a connector label or a task assignment grants no access. Keep secrets out of labels and links. Report-only MCP exposes only "+code("projects_report")+" for one bound ID.","",
    "For edits, read the current revision, submit the change and read back the result. On conflict, reread before retrying. Tool hints describe behavior and never confer permission.","",
    "New campaigns default to Deliverables. Select "+code("outreach")+" explicitly to use Prospects, Sequences and Pipeline. Older saved campaigns keep their settings. Use the grouped command, its MCP name, or the short compatibility verb. For example, "+code("initiatives create")+" and "+code("create")+" use the same schema.","",
    "For the hosted RUDI owner only, use "+code("rudi-workspace --help directory")+". The explicit "+code("--owner")+" commands "+code("directory list")+", "+code("directory target")+" and "+code("directory assign")+" use "+code("directory_list")+", "+code("initiatives_read")+" and "+code("teams_member_save")+" with an existing profileId. They never open local plans or run in report-only mode.","",
    "| CLI | MCP | Compatibility CLI and MCP | Effect |","| --- | --- | --- | --- |"];
  for(const tool of ordered){
    const verb=actionFor(tool.name);
    lines.push("| ["+code(vocabulary.get(verb).replace("_"," "))+"](#"+verb+") | "+code(tool.name)+" | "+code(verb)+" / "+code("projects_"+verb)+" | "+(tool.annotations.readOnlyHint?"Read":"Write")+" |");
  }
  for(const tool of ordered){
    lines.push("","## "+actionFor(tool.name),"",tool.description,"");
    const args=argumentsList(tool.inputSchema);
    if(args.length)lines.push("| Field | Presence | Type or values |","| --- | --- | --- |",...args);
    else lines.push("Use an empty object.");
  }
  return lines.join("\n")+"\n";
}

if(process.argv[1]&&pathToFileURL(process.argv[1]).href===import.meta.url){
  const text=renderReference();
  if(process.argv[2]==="--write")writeFileSync(referenceFile,text);
  else if(readFileSync(referenceFile,"utf8")!==text)throw Error("Refresh the CLI and MCP reference.");
}
