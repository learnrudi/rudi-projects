import {build as bundle} from "esbuild";
import {build} from "../scripts/package.mjs";
import {createHash} from "node:crypto";
import {fileURLToPath,pathToFileURL} from "node:url";
import {mkdirSync,writeFileSync} from "node:fs";

export async function workerBundle(){
  const template=build().replace("<body>",'<body data-project-host="cloudflare">');
  const source=template.split('<script type="module">')[1].split("</script>")[0];
  const scriptHash=createHash("sha256").update(source).digest("base64");
  const result=await bundle({
    absWorkingDir:fileURLToPath(new URL("../",import.meta.url)),
    entryPoints:[fileURLToPath(new URL("worker.mjs",import.meta.url))],
    bundle:true,format:"esm",platform:"browser",target:"es2022",write:false,
    define:{PROJECTS_EDITOR:JSON.stringify(template),PROJECTS_SCRIPT_HASH:JSON.stringify(scriptHash)}
  });
  return result.outputFiles[0].text;
}

if(process.argv[1]&&pathToFileURL(process.argv[1]).href===import.meta.url){
  const dir=new URL("../dist/cloudflare/",import.meta.url);
  mkdirSync(dir,{recursive:true});
  writeFileSync(new URL("worker.mjs",dir),await workerBundle());
  console.log("Built dist/cloudflare/worker.mjs");
}
