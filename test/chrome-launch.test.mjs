import test from "node:test";
import {deepStrictEqual,equal} from "node:assert";
import {spawn,spawnSync} from "node:child_process";
import {once} from "node:events";
import {chmodSync,mkdtempSync,readFileSync,readdirSync,rmSync,writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";

test("a finished browser closes while Chrome's updater is still running",{timeout:10_000},async t=>{
  const folder=mkdtempSync(join(tmpdir(),"projects-chrome-"));
  const chrome=join(folder,"Fake Chrome");
  // Like Chrome's updater, the child outlives the browser and inherits its output.
  writeFileSync(chrome,'#!/bin/sh\nsleep 30 3<&- 4>&- &\nprintf "%s\\n" "$!" "$@" >&4\n');
  chmodSync(chrome,0o755);
  const browser=spawn("test/chrome.sh",["--one","two words"],
    {env:{...process.env,PROJECTS_TEST_CHROME:chrome},stdio:["ignore","pipe","pipe","pipe","pipe"]});
  let sent="";
  browser.stdio[4].setEncoding("utf8").on("data",text=>{sent+=text;});
  t.after(()=>{
    const updater=Number(sent.split("\n")[0]);
    if(updater)process.kill(updater);
    rmSync(folder,{recursive:true});
  });
  const slow=new Promise(resolve=>setTimeout(resolve,3000,["still open"]).unref());
  deepStrictEqual(await Promise.race([once(browser,"close"),slow]),[0,null]);
  // Playwright controls Chrome through these arguments and the extra pipes.
  const [updater,...args]=sent.trim().split("\n");
  deepStrictEqual(args,["--one","two words"]);
  equal(process.kill(Number(updater),0),true);
});

test("Mac checks leave Google Chrome alone when Playwright's Chromium is installed",()=>{
  const script=`
import json, sys
from pathlib import Path
from types import SimpleNamespace
sys.path.insert(0, "test")
import browser
installed = Path("test/browser.py").resolve()
def channel(platform, chromium):
    sys.platform = platform
    browser.mac_chrome = installed
    launch = lambda **options: [options["channel"], "executable_path" in options]
    return browser.launch_chrome(SimpleNamespace(chromium=SimpleNamespace(executable_path=str(chromium), launch=launch)))
missing = installed.with_name("missing-browser")
print(json.dumps([channel("darwin", installed), channel("darwin", missing), channel("linux", installed)]))
`;
  const result=spawnSync("python3",["-B","-c",script],{encoding:"utf8"});
  equal(result.status,0,result.stderr);
  deepStrictEqual(JSON.parse(result.stdout),[["chromium",false],["chrome",true],["chrome",false]]);
});

test("every browser check opens Chrome through the shared helper",()=>{
  const files=[...readdirSync("test").filter(name=>name.endsWith(".py")&&name!=="browser.py").map(name=>"test/"+name),
    "cloudflare/checks/panel.py"];
  deepStrictEqual(files.filter(file=>/\.launch\w*\(/.test(readFileSync(file,"utf8"))),[]);
});
