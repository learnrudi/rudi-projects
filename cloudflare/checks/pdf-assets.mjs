import test from "node:test";
import assert from "node:assert/strict";
import {gunzipSync} from "node:zlib";
import {pdfSources} from "../../scripts/pdf-assets.mjs";
import {pdfAsset} from "../../src/pdf-assets.mjs";

test("embedded PDF.js matches the locked library, worker and license",()=>{
  const actual=gunzipSync(Buffer.from(pdfAsset,"base64"));
  assert.ok(actual.equals(Buffer.from(pdfSources())),"Run node scripts/pdf-assets.mjs after updating PDF.js");
});
