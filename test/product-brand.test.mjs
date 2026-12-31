import assert from "node:assert/strict";
import test from "node:test";
import {readFileSync} from "node:fs";
import {brandChanges} from "../scripts/configure-brand.mjs";

const current=JSON.parse(readFileSync(new URL("../scripts/product-brand.json",import.meta.url)));
test("brand changes update display text and trusted origins together without touching identifiers",()=>{
  assert.equal(brandChanges(current).size,0);
  const next={name:"RUDI Studio",tagline:"An example for testing.",subdomain:"studio-sample"};
  const changes=brandChanges(next);
  const read=file=>[...changes].find(([url])=>url.pathname.endsWith("/"+file))[1];
  assert.match(read("src/template.html"),/id="title">Studio</);
  assert.match(read("cloudflare/workspace-signin.html"),/An example for testing\./);
  assert.match(read("cloudflare/workspace-page.html"),/WORDMARK">Studio</);
  for(const file of ["cloudflare/worker.mjs","src/online.mjs","cloudflare/request.mjs"])
    assert(read(file).includes("studio-sample.learnrudi.com"));
  assert.equal(JSON.parse(read("manifest.json")).id,"stack:rudi-projects");
  assert(![...changes.keys()].some(url=>url.pathname.endsWith("initiative-tree.mjs")));
});
test("brand settings reject foreign origins, reserved hosts and script markup",()=>{
  for(const invalid of [{name:"RUDI </script>"},{tagline:"<script>"},{subdomain:"attacker.example"},
    {subdomain:"rudi"},{subdomain:"rudi-projects"},{subdomain:"project-files"},{subdomain:"-sample"},{origin:"http://localhost"}])
    assert.throws(()=>brandChanges({...current,...invalid}),/Invalid product brand/);
});
