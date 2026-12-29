import test from "node:test";
import {deepStrictEqual,ok,throws} from "node:assert";
import {readFileSync,readdirSync} from "node:fs";
import {checks,parseShard,selectShard} from "../scripts/browser-checks.mjs";

test("every standalone browser script runs and only Cloud-backed suites are left out",()=>{
  const listed=new Set(checks().map(([file])=>file));
  const skipped=readdirSync("test").filter(name=>name.endsWith(".py"))
    .filter(name=>readFileSync("test/"+name,"utf8").includes("sync_playwright()"))
    .filter(name=>!listed.has("test/"+name));
  deepStrictEqual(skipped.sort(),["managed_permissions.py","task_permissions.py"]);
  for(const name of skipped)ok(readFileSync("test/"+name,"utf8").includes("cloud = Path(sys.argv[1])"),name);
  deepStrictEqual(checks().filter(([file])=>file.endsWith("panel.py")).map(entry=>entry.slice(1)),[[],["--portal"],["--campaign"]]);
});

test("shards cover each check exactly once",()=>{
  const all=checks().map(entry=>entry.join(" "));
  for(const count of [1,3,4]){
    const parts=Array.from({length:count},(_,i)=>selectShard(checks(),{index:i+1,count}));
    ok(parts.every(part=>part.length));
    deepStrictEqual(parts.flat().map(entry=>entry.join(" ")).sort(),[...all].sort());
  }
  deepStrictEqual(parseShard("2/3"),{index:2,count:3});
  for(const bad of ["0/3","4/3","1","a/b","1/0",""])throws(()=>parseShard(bad));
});
