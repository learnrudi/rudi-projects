import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {mkdtempSync,readFileSync,readdirSync,rmSync,writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import test from "node:test";
import {demoFiles} from "../scripts/package-demo.mjs";
import {retainDemo,withCompanyDemos} from "../scripts/retain-demo.mjs";

const sha=(text,format="hex")=>createHash("sha256").update(text).digest(format);
const catalog=JSON.parse(readFileSync(new URL("../assets/company-demos/catalog.json",import.meta.url)));
const branded=demoFiles({branded:true});
const pages=demoFiles();
const base={...pages,_headers:branded._headers.split("\n/")[0]+"\n"};

test("a fresh branded rebuild carries every approved company and its own script policy",()=>{
  const changed=withCompanyDemos({...base,"workspace.html":"A changed dashboard"});
  assert.equal(changed["workspace.html"],"A changed dashboard");
  assert.equal(Object.keys(branded).length,Object.keys(pages).length+catalog.length);
  assert.ok(!pages._headers.includes("\n/"));
  for(const {slug,sha256} of catalog){
    const file=slug+".html",html=branded[file];
    assert.equal(pages[file],undefined);
    assert.equal(sha(html),sha256);
    assert.ok(changed[file]===html);
    const rules=branded._headers.split("\n/"+slug+"\n");
    assert.equal(rules.length,2);
    const block=rules[1].split("\n/")[0];
    assert.match(block,/^  ! Content-Security-Policy\n  Content-Security-Policy:/);
    assert.match(block,/connect-src 'none'/);
    assert.match(block,/X-Robots-Tag: noindex, nofollow, noarchive/);
    const script=html.split('<script type="module">')[1].split("</script>")[0];
    assert.ok(block.includes("'sha256-"+sha(script,"base64")+"'"));
  }
});

test("a release can add a reviewed page but fails closed on missing or modified files",t=>{
  const dir=mkdtempSync(join(tmpdir(),"company-pages-"));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const index=join(dir,"catalog.json"),html=branded["archwell.html"],hash=sha(html);
  writeFileSync(index,"[]");
  assert.throws(()=>withCompanyDemos(base,dir),/empty/);
  for(const name of ["../other","workspace","portfolio","a?b","a.html","Upper","a--b","_headers"]){
    assert.throws(()=>retainDemo(name,html,hash,dir),/path/);
  }
  assert.throws(()=>retainDemo("studio",html,"0".repeat(64),dir),/hash/);
  retainDemo("studio",html,hash,dir);
  const before=withCompanyDemos(base,dir);
  assert.ok(before["studio.html"]===html);
  assert.throws(()=>retainDemo("studio",html,hash,dir),/already registered/);
  const other=branded["blavity.html"];
  retainDemo("conference",other,sha(other),dir);
  assert.equal(readdirSync(dir).filter(name=>name.endsWith(".gz")).length,1);
  assert.ok(withCompanyDemos(base,dir)["studio.html"]===html);
  assert.throws(()=>withCompanyDemos({...base,"studio.html":"collision"},dir),/collision/);
  const rows=JSON.parse(readFileSync(index));
  writeFileSync(index,JSON.stringify(rows.slice(1)));
  assert.throws(()=>withCompanyDemos(base,dir),/Unregistered/);
  writeFileSync(index,JSON.stringify(rows));
  const file=join(dir,"studio.json");
  writeFileSync(file,readFileSync(file,"utf8").replace("Accounts payable","Changed"));
  assert.throws(()=>withCompanyDemos(base,dir),/mismatch/);
  rmSync(file);
  assert.throws(()=>withCompanyDemos(base,dir),/ENOENT/);
});
