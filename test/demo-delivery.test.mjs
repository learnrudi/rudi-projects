import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {gzipSync} from "node:zlib";
import test from "node:test";
import {demoFiles} from "../scripts/package-demo.mjs";
import {staticDemoFiles} from "../scripts/demo-delivery.mjs";
import {pdfAsset,pdfPolicy} from "../src/pdf-assets.mjs";

const digest=(body,format)=>createHash("sha256").update(body).digest(format);
const paths=html=>Array.from(html.matchAll(/"src":"\/(demo-[a-f0-9]{64}\.js)"/g),m=>m[1]);
const size=body=>gzipSync(body).length;

for(const branded of [false,true]){
  test((branded?"Workspace":"Pages")+" ships only pinned assets, caches the editor and defers PDF.js",()=>{
    const source=demoFiles({branded});
    const files=staticDemoFiles(source);
    const [editor,dashboard]=paths(files["index.html"]);
    assert.deepEqual(paths(files["workspace.html"]),[dashboard]);
    assert.equal(files["404.html"],source["404.html"]);
    assert.ok(Buffer.byteLength(files["index.html"])<2000);
    assert.ok(size(files[dashboard])<85000);
    assert.ok(size(files[editor])<240000);
    assert.doesNotMatch(files[dashboard],/pdfAsset|loadPDFEngine|location\.replace\("\/workspace"/);
    const assets=Object.keys(files).filter(name=>name.endsWith(".js"));
    const pdf=assets.filter(name=>files[name].includes(pdfAsset));
    assert.equal(pdf.length,1);
    assert.ok(files[editor].includes(pdf[0]));
    assert.ok(!files["index.html"].includes(pdf[0]));
    assert.equal(assets.length,branded?5:4);
    const headers=files._headers;
    assert.ok(headers.endsWith("/demo-*.js\n  ! Cache-Control\n  Cache-Control: public, max-age=31536000, immutable\n"));
    assert.ok(headers.split("\n").every(line=>line.length<2000));
    for(const name of assets)assert.equal(name,"demo-"+digest(files[name],"hex")+".js");
    for(const [name,page] of Object.entries(files)){
      if(!name.endsWith(".html")||name==="404.html")continue;
      const company=!["index.html","portfolio.html","workspace.html"].includes(name);
      const policy=company?headers.split("\n/"+name.slice(0,-5)+"\n")[1].split("\n/")[0]:headers.split("\n/")[0];
      assert.ok(policy.includes("connect-src 'none'")&&policy.includes(pdfPolicy));
      assert.doesNotMatch(policy,/unsafe-eval|script-src [^;]*'self'/);
      const script=page.match(/<script>([\s\S]*?)<\/script>/)[1];
      assert.ok(policy.includes("'sha256-"+digest(script,"base64")+"'"));
      for(const file of [...paths(page),pdf[0]]){
        const sri="sha256-"+digest(files[file],"base64");
        assert.ok(policy.includes("'"+sri+"'"));
        if(file!==pdf[0])assert.ok(page.includes(sri));
      }
    }
    if(branded){
      assert.deepEqual(paths(files["archwell.html"]),paths(files["blavity.html"]));
      assert.match(headers,/public, no-cache, no-transform/);
    }else{
      assert.ok(!Object.keys(files).some(name=>/archwell|blavity/.test(name)));
    }
  });
}
