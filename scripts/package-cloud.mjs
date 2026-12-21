// Build a server module directory in a fresh location. No fixtures, type loaders
// or source checkouts are needed in the production image. Cloud pins these exact inputs.
import {createHash} from "node:crypto";
import {mkdirSync,readFileSync,writeFileSync} from "node:fs";
import {dirname,join,resolve} from "node:path";
import {page} from "../src/shell.mjs";

if(process.argv.length!==3)throw Error("Usage: node scripts/package-cloud.mjs NEW_DIRECTORY");
const target=resolve(process.argv[2]);
const files=["display","managed-access","managed-request","managed-runtime","team-policy","team-store"];
const source=name=>readFileSync(new URL("../src/"+name+".mjs",import.meta.url),"utf8");
const contents=new Map(files.map(name=>[name+".mjs",source(name)]));
contents.set("index.mjs",source("internal-projects"));
contents.set("shell.mjs","export function page(){return "+JSON.stringify(page({connected:true}))+"}\n");
mkdirSync(dirname(target),{recursive:true});
mkdirSync(target);
const digest=createHash("sha256");
for(const name of [...contents.keys()].sort()){
  const content=contents.get(name);
  writeFileSync(join(target,name),content,{flag:"wx"});
  digest.update(name+"\0"+Buffer.byteLength(content)+"\0").update(content);
}
console.log("Projects runtime SHA-256 "+digest.digest("hex"));
