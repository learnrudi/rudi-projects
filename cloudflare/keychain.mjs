import {readFileSync} from "node:fs";
import {spawnSync} from "node:child_process";
import {fileURLToPath} from "node:url";

const mode=process.argv[2]??"--verify";
if(process.argv.length>3||!["--verify","--test-rudi","--launch","--serve","--check-design","--deploy-design","--deploy-workspace","--deploy-activity"].includes(mode))throw Error("Use --verify, --test-rudi, --launch, --serve, --deploy-workspace or --deploy-activity");
const script=fileURLToPath(new URL("./operator.mjs",import.meta.url));
const file=new URL("../private/cloudflare-operator.local.json",import.meta.url);
const {vault}=JSON.parse(readFileSync(file,"utf8"));
if(typeof vault!=="string"||!/^[- a-z0-9_]{1,80}$/i.test(vault))throw Error("Invalid operator vault");
const {HOME,PATH,TMPDIR,USER,LOGNAME,LANG}=process.env;
const result=spawnSync("op",["run","--",process.execPath,script,mode],{
  stdio:"inherit",env:{HOME,PATH,TMPDIR,USER,LOGNAME,LANG,
    PROJECTS_ACCESS_TOKEN:"op://"+vault+"/RUDI Projects Provisioner/credential"}
});
process.exitCode=result.status??1;
