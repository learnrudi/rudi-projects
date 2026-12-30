import {readFileSync,realpathSync,statSync,writeFileSync,renameSync,existsSync} from "node:fs";
import {execFileSync} from "node:child_process";
import {createHash} from "node:crypto";
import {join,resolve} from "node:path";
import {fileURLToPath} from "node:url";
import {isDeepStrictEqual as same} from "node:util";
import {signature} from "./client-access.mjs";

const root=fileURLToPath(new URL("../",import.meta.url));
const registry=new URL("../private/reviewed-sites.json",import.meta.url);
const digest=bytes=>createHash("sha256").update(bytes).digest("hex");
const read=file=>JSON.parse(readFileSync(file,"utf8"));

// Pin the private build recipe, never a copy of the shared editor or its data.
// The child runs without the provider environment and returns its tested bundle
// through a pipe. Do not log stdout, command errors or the returned source.
export function checkRecipe({directory,files}){
  if(typeof directory!=="string"||realpathSync(directory)!==directory||!files?.["live/test.mjs"])
    throw Error("Missing reviewed application recipe");
  for(const [name,hash] of Object.entries(files)){
    const path=resolve(directory,name);
    if(!path.startsWith(directory+"/")||realpathSync(path)!==path||digest(readFileSync(path))!==hash)
      throw Error("Reviewed application recipe changed. Recheck the private build before publishing.");
  }
}

export function loadReviewed(expected,portals=[]){
  if(!expected&&!existsSync(registry))return [];
  if(!expected||!existsSync(registry))throw Error("Missing reviewed site enrollment");
  const list=read(registry);
  if(signature(list)!==expected||!Array.isArray(list)||!list.length)throw Error("Invalid reviewed site registry");
  const git=(...args)=>execFileSync("git",args,{cwd:root,encoding:"utf8"}).trim();
  const revision=git("rev-parse","HEAD");
  if(git("branch","--show-current")!=="main"||git("rev-parse","origin/main")!==revision||git("status","--porcelain"))
    throw Error("Publish reviewed sites from the clean, accepted main checkout");
  // A migrated site keeps its former registration as an identity anchor only.
  // Never invoke the private project or load its files once the portal is enrolled.
  return list.filter(site=>{
    const adopted=portals.find(p=>p.receipt.key===site.key);
    if(!adopted)return true;
    if(!site.contract||site.contract!==adopted.receipt.legacyContract)throw Error("Changed portal registration");
    return false;
  }).map(site=>{
    checkRecipe(site);
    const {directory,key,contract}=site;
    const path=join(directory,"output","live-receipt.json");
    if(realpathSync(path)!==path||!statSync(path).isFile())throw Error("Invalid private release record");
    const receipt=read(path);
    if(!key||receipt.key!==key||!receipt.verified||receipt.rolledBack||receipt.viewerRelease?.rolledBack)
      throw Error("Unrecognized reviewed deployment");
    const {HOME,PATH,TMPDIR,USER,LOGNAME,LANG}=process.env;
    let result;
    try{
      const data=execFileSync(process.execPath,["live/test.mjs","--release",revision],{
        cwd:directory,env:{HOME,PATH,TMPDIR,USER,LOGNAME,LANG},stdio:["ignore","pipe","pipe"],
        maxBuffer:20_000_000,timeout:120000,encoding:"utf8"});
      result=JSON.parse(data);
    }catch{throw Error("Private reviewed application checks failed. Run its local release tests.")}
    const {target,pdf,source,defaults,reviewHash}=result;
    checkRecipe(site);
    if(!source||revision!==result.revision||signature([target,pdf,defaults,reviewHash])!==contract)
      throw Error("The approved site, branding, documents or reviewed tabs changed");
    const prior=receipt.standardRelease??receipt.viewerRelease;
    if(!prior?.deployed||!prior.build)throw Error("Missing prior reviewed version");
    function save(changes,previous){
      if(!same(read(path),receipt))throw Error("Reviewed site receipt changed");
      const next={build:changes.build??prior.build,workerTag:changes.workerTag,deployed:changes.releaseVersion,
        previous:previous??prior.previous,revision:previous?revision:prior.revision,when:new Date().toISOString()};
      const temp=path+".publish.tmp";
      writeFileSync(temp,JSON.stringify({...receipt,standardRelease:next,
        ...(changes.releaseD1?{releaseD1:changes.releaseD1}:{})},null,2),{mode:0o600,flag:"wx"});
      renameSync(temp,path);
    }
    return {target,pdf,source,defaults,receipt,prior,save,build:digest(source)};
  });
}
