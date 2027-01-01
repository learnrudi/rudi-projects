import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {cpSync,existsSync,mkdtempSync,readFileSync,readdirSync,rmSync,writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import test from "node:test";
import {demoFiles,packageDemo} from "../scripts/package-demo.mjs";
import {staticDemoFiles} from "../scripts/demo-delivery.mjs";
import {plansTag} from "../scripts/company-editor.mjs";
import {companyRelease} from "../scripts/retain-demo.mjs";

const hash=body=>createHash("sha256").update(body).digest("hex");
const content=html=>hash(html.split(plansTag)[1].split("</script>")[0]);
const original=demoFiles({branded:true});
const page=original["archwell.html"].replaceAll("ArchWell Health · Demo","Sample Studio · Demo")
  .replace(/demo-[a-f0-9]{32}/,"demo-"+"b".repeat(32));
const fingerprint=folder=>Object.fromEntries(readdirSync(folder).map(name=>[name,hash(readFileSync(join(folder,name)))]));

function fixture(t){
  const root=mkdtempSync(join(tmpdir(),"register-company-"));
  t.after(()=>rmSync(root,{recursive:true,force:true}));
  const folder=join(root,"retained"),source=join(root,"reviewed.html"),site=join(root,"site");
  cpSync(new URL("../assets/company-demos/",import.meta.url),folder,{recursive:true});
  writeFileSync(source,page);
  const options=["--workspace-host","--company","sample-studio",source,hash(page)];
  const catalog=()=>JSON.parse(readFileSync(join(folder,"catalog.json")));
  return {root,folder,source,site,options,catalog};
}

test("one company build registers the reviewed page for a fresh host build without the source file",t=>{
  const {root,folder,site,source,options,catalog}=fixture(t);
  const prior=catalog();
  assert.equal(packageDemo([site,...options],folder),"sample-studio");
  assert.deepEqual(catalog().slice(0,-1),prior);
  assert.equal(catalog().at(-1).slug,"sample-studio");
  assert.equal(catalog().at(-1).contentSha256,content(page));
  const expected=staticDemoFiles(original);
  assert.equal(content(readFileSync(join(site,"sample-studio.html"),"utf8")),content(page));
  for(const {slug} of prior)assert.equal(hash(readFileSync(join(site,slug+".html"))),hash(expected[slug+".html"]));
  const headers=readFileSync(join(site,"_headers"),"utf8");
  assert.ok(headers.startsWith(expected._headers.split("/demo-*.js")[0]+"/sample-studio\n"));
  assert.match(headers.split("/sample-studio\n")[1],/Content-Security-Policy: .*connect-src 'none'.*\n  X-Robots-Tag: noindex/);
  const retained=fingerprint(folder);
  assert.equal(packageDemo([join(root,"retry"),...options],folder),undefined);
  const older=page.replace("<head>","<head><!-- prior design -->");
  writeFileSync(source,older);
  assert.equal(packageDemo([join(root,"retry-old"),...options.slice(0,-1),hash(older)],folder),undefined);
  assert.deepEqual(fingerprint(join(root,"retry-old")),fingerprint(site));
  assert.deepEqual(fingerprint(folder),retained);
  rmSync(source);
  const rebuilt=join(root,"rebuilt");
  packageDemo([rebuilt,"--workspace-host"],folder);
  assert.deepEqual(fingerprint(rebuilt),fingerprint(site));
  const pages=join(root,"pages");
  packageDemo([pages],folder);
  assert.deepEqual(readdirSync(pages).filter(name=>!name.endsWith(".js")).sort(),["404.html","_headers","index.html","portfolio.html","workspace.html"]);
  assert.ok(!readFileSync(join(pages,"_headers"),"utf8").includes("/sample-studio"));
});

test("a rejected company or unavailable destination leaves the original catalog and site alone",t=>{
  const {folder,source,root,options,site}=fixture(t);
  const before=fingerprint(folder);
  const run=(slug,approved)=>packageDemo([site,"--workspace-host","--company",slug,source,approved],folder);
  assert.throws(()=>packageDemo([site,...options.slice(1)],folder),/workspace-host/);
  assert.throws(()=>packageDemo([site,...options.slice(0,-1)],folder),/approved-sha256/);
  for(const slug of ["workspace","catalog","../other"])assert.throws(()=>run(slug,hash(page)),/reserved/);
  assert.throws(()=>run("archwell",hash(page)),/already registered/);
  assert.throws(()=>run("sample-studio","0".repeat(64)),/hash/);
  assert.throws(()=>packageDemo([root,...options],folder),/EEXIST/);
  assert.throws(()=>packageDemo([join(folder,"site"),...options],folder),/outside/);
  const arbitrary="<html>Not a demo</html>";
  writeFileSync(source,arbitrary);
  assert.throws(()=>run("sample-studio",hash(arbitrary)),/standalone/);
  assert.deepEqual(fingerprint(folder),before);
  assert.equal(existsSync(site),false);
});

test("two concurrent registrations cannot overwrite each other's catalog entries",t=>{
  const {folder,source,site,options,catalog}=fixture(t);
  const stale=companyRelease({_headers:""},{slug:"late",source,approved:hash(page)},folder);
  assert.equal(packageDemo([site,...options],folder),"sample-studio");
  const after=fingerprint(folder);
  assert.throws(()=>stale.register(),/catalog changed/);
  assert.deepEqual(fingerprint(folder),after);
  assert.equal(catalog().at(-1).slug,"sample-studio");
});

test("registration stops if an earlier company has changed or disappeared",t=>{
  const {folder,options,site}=fixture(t);
  const prior=join(folder,"archwell.json");
  writeFileSync(prior,"[]");
  const before=fingerprint(folder);
  assert.throws(()=>packageDemo([site,...options],folder),/Missing company samples/);
  assert.deepEqual(fingerprint(folder),before);
  rmSync(prior);
  assert.throws(()=>packageDemo([site,...options],folder),/ENOENT/);
  assert.equal(existsSync(join(folder,"sample-studio.json")),false);
  assert.equal(existsSync(site),false);
});
