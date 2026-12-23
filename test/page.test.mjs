import test from "node:test";
import assert from "node:assert/strict";
import {build} from "../scripts/package.mjs";

test("the standalone app starts blank with a project editor, add action, both views and no external resources",()=>{
  const html=build();
  assert.match(html,/<title>RUDI Workforce<\/title>/);
  const buttons=[...html.matchAll(/<button[^>]*\bid="([^"]+)"/g)].map(m=>m[1]);
  for (const id of ["projectSettings","addTask","ganttTab","listTab","saveCopy","print"])
    assert.ok(buttons.includes(id), "Missing control "+id);
  assert.equal(html.match(/id="baseline">([^<]*)<\/script>/)[1],"null");
  const encoded=html.match(/class="wordmark" src="data:image\/svg\+xml;base64,([^"]+)"/)?.[1];
  assert.ok(encoded,"Embed the approved SVG wordmark");
  const svg=Buffer.from(encoded,"base64").toString();
  assert.match(svg,/<circle[^>]*fill="#1FB8A8"/i);
  assert.match(svg,/fill="#15181F"/i);
  assert.ok(html.includes("IBM Plex Sans") && html.includes("IBM Plex Mono"));
  assert.ok(html.includes("#FBF8F1") && html.includes("#0F1115"));
  assert.ok(html.includes("prefers-reduced-motion: no-preference"));
  assert.equal(/<(?:script|img|link)[^>]+(?:src|href)="(?!data:)/i.test(html),false);
  assert.equal(html.includes("<!-- SCRIPTS -->"),false);
});

test("starter has all three types and shared planning views",()=>{
  const html=build();
  for(const id of ["startProject","startCampaign","startRole","overviewTab","teamTab","overview","team","exportPlan"])
    assert.ok(html.includes('id="'+id+'"'),id);
});
test("the reusable template ships campaign and project record views without live profile links",()=>{
 const html=build();
 for(const name of ["prospects","sequences","pipeline","analytics","deliverables"])
   assert.ok(html.includes('id="'+name+'Tab"'),name);
 assert.ok(!html.includes("linkedin.com/in/"));
});