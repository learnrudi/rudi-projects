// Optional, session-scoped Claude Code PreToolUse hook. Never grant tool
// permission. Only replace @attach with an exact run/step file under an
// operator-selected private exchange folder. No arbitrary paths or URLs.
import {openSync,closeSync,readFileSync,fstatSync,realpathSync,lstatSync,constants} from "node:fs";
import {isAbsolute,join} from "node:path";
import {pathToFileURL} from "node:url";
import {requestFile} from "./request-files.mjs";

const uuid=/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/;
function directory(path){
  const info=lstatSync(path);
  if(!info.isDirectory()||info.uid!==process.getuid()||(info.mode&0o077)||realpathSync(path)!==path)
    throw Error("Use a private, owned exchange folder without links.");
}
export function attachmentInput(event,root){
  const input=event.tool_input;
  if(event.hook_event_name!=="PreToolUse"||event.tool_name!=="mcp__rudi-workspace-owner__runs_update"||
     input?.file?.base64!=="@attach")return;
  if(!root||!isAbsolute(root)||input.organization!=="rudi"||!uuid.test(input.id)||!uuid.test(input.runId)||
     !uuid.test(input.claim)||!input.requestId||input.action!=="submit"||!/^[a-zA-Z0-9_-]{1,80}$/.test(input.stepKey))
    throw Error("Expected an authorized claim and exchange folder.");
  directory(root);
  const folder=join(root,input.runId);
  directory(folder);
  const {filename}=input.file;
  const ext=/^([a-z0-9_-]+)\.(xlsx|png|jpg|pdf|csv|md)$/i.exec(filename);
  if(!ext||ext[1]!==input.stepKey)throw Error("Filename must match step key and required extension.");
  const fd=openSync(join(folder,filename),constants.O_RDONLY|constants.O_NOFOLLOW|constants.O_NONBLOCK);
  try{
    const info=fstatSync(fd);
    if(!info.isFile()||info.uid!==process.getuid()||info.nlink!==1||info.size>1048576)
      throw Error("Choose an owned file up to 1 MiB without links.");
    const file={filename,base64:readFileSync(fd).toString("base64")};
    requestFile(ext[2].toLowerCase(),file);
    return {...input,file};
  }finally{closeSync(fd)}
}

if(process.argv[1]&&pathToFileURL(process.argv[1]).href===import.meta.url){
  try{
    const updatedInput=attachmentInput(JSON.parse(readFileSync(0,"utf8")),process.env.RUDI_OPERATION_OUTPUTS);
    if(updatedInput)console.log(JSON.stringify({hookSpecificOutput:{hookEventName:"PreToolUse",updatedInput}}));
  }catch{
    console.error("Attachment unavailable. Verify the private exchange, run, filename, format and size.");
    process.exitCode=2;
  }
}
