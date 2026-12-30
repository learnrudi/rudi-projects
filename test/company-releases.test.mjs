import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {mkdtempSync,readFileSync,readdirSync,rmSync,writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {gunzipSync} from "node:zlib";
import {pdfAsset} from "../src/pdf-assets.mjs";
import {plansTag,verifySamples} from "../scripts/company-editor.mjs";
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
  for(const {slug,contentSha256} of catalog){
    const file=slug+".html",html=branded[file];
    assert.equal(pages[file],undefined);
    const payload=html.split(plansTag)[1].split("</script>")[0];
    assert.equal(sha(payload),contentSha256);
    const actual=JSON.parse(payload).map(item=>({...item,snapshot:JSON.parse(item.snapshot)}));
    assert.deepEqual(actual,JSON.parse(readFileSync(new URL("../assets/company-demos/"+slug+".json",import.meta.url))));
    for(const feature of ["function reviewTask(","function drawWorkCalendar(","function renderTaskCompletion(","function boardVisible("]){
      assert.ok(branded["index.html"].includes(feature)&&html.includes(feature),feature);
    }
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
  assert.equal(readdirSync(dir).filter(name=>name.endsWith(".gz")).length,0);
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

test("a previously reviewed editor is replaced while all plan bytes and editions survive",t=>{
  const dir=mkdtempSync(join(tmpdir(),"old-company-"));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  writeFileSync(join(dir,"catalog.json"),"[]");
  const archived=gunzipSync(readFileSync(new URL("fixtures/company-editor-v7.html.gz",import.meta.url))).toString()
    .replace('id="pdfAsset" type="application/octet-stream">',value=>value+pdfAsset);
  for(const {slug} of catalog){
    const current=branded[slug+".html"];
    const payload=current.split(plansTag)[1].split("</script>")[0];
    const old=archived.replace(plansTag,()=>plansTag+payload);
    assert.ok(!old.includes("function reviewTask("));
    retainDemo(slug,old,sha(old),dir);
    const rebuilt=withCompanyDemos(base,dir)[slug+".html"];
    assert.ok(rebuilt===current&&rebuilt!==old);
    assert.equal(sha(rebuilt.split(plansTag)[1].split("</script>")[0]),sha(payload));
  }
});

test("reject a lossy model change or invalid meeting instead of silently rewriting company data",()=>{
  const samples=JSON.parse(readFileSync(new URL("../assets/company-demos/archwell.json",import.meta.url)));
  const meeting=samples[0].snapshot.plan.tasks.find(t=>t.startTime);
  meeting.futureField="keep";
  assert.throws(()=>verifySamples(samples),/preserve/);
  delete meeting.futureField;
  meeting.endTime=meeting.startTime;
  assert.throws(()=>verifySamples(samples),/later/);
});
