import {stampBuild} from "../release-fingerprint.mjs";
import {build} from "esbuild";
import {fileURLToPath} from "node:url";

export async function bundleMcp(entry){
  if(!["pilot","hosted","owner"].includes(entry))throw Error("Select a Worker entry.");
  const result=await build({
    absWorkingDir:fileURLToPath(new URL(".",import.meta.url)),entryPoints:[entry+".mjs"],
    write:false,metafile:true,format:"esm",platform:"browser",conditions:["workerd"],
    target:"es2022",bundle:true,minify:true
  });
  const inputs=Object.keys(result.metafile.inputs);
  if(inputs.includes(entry==="pilot"?"hosted.mjs":"synthetic.mjs"))throw Error("Mixed staging and hosted sources.");
  return stampBuild(result.outputFiles[0].text);
}
