import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
const read=name=>readFileSync(new URL("../"+name,import.meta.url),"utf8");

test("portable distribution does not reference a workstation, private workspace or installed binary",()=>{
  for(const file of ["manifest.json","Shared Projects.command","SHARING.md","SKILL.md"]){
    const content=read(file);
    assert.ok(!/\/(?:Volumes|Users)\/|\.rudi\/bins/i.test(content),file+" is workstation-specific");
  }
  assert.ok(read("Shared Projects.command").includes("RUDI_PROJECTS_DIR"));
});
