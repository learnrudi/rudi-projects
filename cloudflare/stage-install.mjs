import {build} from "esbuild";
import {execFileSync} from "node:child_process";
import {homedir} from "node:os";
import {join,dirname} from "node:path";
import {fileURLToPath} from "node:url";
import {existsSync,mkdirSync,writeFileSync,readFileSync,lstatSync,renameSync,linkSync} from "node:fs";
import {primaryCheckout} from "./portal-home.mjs";
import {directory,service,receipt} from "./stage-state.mjs";
import {mainHead,hash} from "./stage-candidate.mjs";
import {connect} from "./account.mjs";
import {inspectStaging} from "./stage-sync.mjs";

const root=primaryCheckout();
const git=(...args)=>execFileSync("git",args,{cwd:root,encoding:"utf8"}).trim();
const bundle=await build({entryPoints:[fileURLToPath(new URL("stage-job.mjs",import.meta.url))],
  platform:"node",target:"node24",format:"esm",bundle:true,write:false,treeShaking:true});
const source=bundle.outputFiles[0].text;
if(source.includes("import.meta.url")||source.includes("__require("))throw Error("Job must be standalone");
if(process.argv[2]==="--check"){
  console.log("Pinned staging job",hash(source),source.length);
}else{
  const replace=process.argv[2]==="--replace-job"&&process.argv.length===5;
  if((!replace&&process.argv.length!==2)||process.platform!=="darwin"||new URL("../",import.meta.url).href!==root.href||
    git("branch","--show-current")!=="main"||git("status","--porcelain")||git("rev-parse","HEAD")!==mainHead())
    throw Error("Install on RUDI Mac from clean accepted main");
  const operator=connect();
  await inspectStaging(operator,receipt(operator).state);
  const node=process.execPath;
  const path=[dirname(node),join(homedir(),".rudi","bins"),"/opt/homebrew/bin","/usr/local/bin","/usr/bin","/bin"].join(":");
  const launch=join(homedir(),"Library","LaunchAgents");
  const plist=join(launch,service+".plist");
  const file=join(directory,"stage-job.mjs");
  const log=join(directory,"status.log");
  const domain="gui/"+process.getuid();
  mkdirSync(launch,{recursive:true});
  const settings={Label:service,ProgramArguments:[node,"--dns-result-order=ipv4first",file],
    EnvironmentVariables:{PATH:path,HOME:homedir(),GH_PROMPT_DISABLED:"1",GH_NO_UPDATE_NOTIFIER:"1"},
    WorkingDirectory:directory,RunAtLoad:true,StartInterval:300,StandardOutPath:log,StandardErrorPath:log};
  const xml=execFileSync("/usr/bin/plutil",["-convert","xml1","-o","-","-"],{input:JSON.stringify(settings)});
  if(replace){
    const prior=process.argv[3],next=process.argv[4];
    const current=()=>{
      const stat=lstatSync(file);
      if(!stat.isFile()||stat.uid!==process.getuid()||stat.mode&0o077||
        !readFileSync(plist).equals(xml)||hash(readFileSync(file))!==prior||
        hash(source)!==next||prior===next)throw Error("Verify installed and reviewed staging job digests");
    };
    current();
    const temp=file+"."+crypto.randomUUID();
    writeFileSync(temp,source,{flag:"wx",mode:0o600});
    linkSync(file,file+"."+prior+"."+crypto.randomUUID()+".previous");
    current();
    renameSync(temp,file);
    if(hash(readFileSync(file))!==next)throw Error("Check staging job installation");
    console.log("Replaced staging job",next);
    process.exit(0);
  }
  for(const [name,data] of [[file,source],[plist,xml]]){
    if(existsSync(name)){
      if(!readFileSync(name).equals(Buffer.from(data)))throw Error("Existing staging job differs. Review before replacing it.");
    }else writeFileSync(name,data,{flag:"wx",mode:0o600});
  }
  execFileSync("/bin/launchctl",["bootstrap",domain,plist]);
  console.log("Staging job installed",hash(source));
}
