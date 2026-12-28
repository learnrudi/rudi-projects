import assert from "node:assert/strict";
import test from "node:test";
import {readFileSync} from "node:fs";
import {referenceFile,renderReference} from "../src/tool-reference.mjs";

test("the documented commands and fields match the published tool schemas",()=>{
  assert.equal(readFileSync(referenceFile,"utf8"),renderReference());
});
