import {readFileSync} from "node:fs";
import {createHash} from "node:crypto";
import {gunzipSync} from "node:zlib";

const bytes=readFileSync(new URL("../assets/pdfjs.gz",import.meta.url));
const digest=value=>createHash("sha256").update(value).digest("base64");
const mainHash=digest(JSON.parse(gunzipSync(bytes)).main+'\ndocument.dispatchEvent(new Event("pdfModuleReady"));');
export const pdfAsset=bytes.toString("base64");
export const pdfDigest=digest(bytes);
// Only the pinned module can run. Neither file bytes nor arbitrary blob scripts qualify.
export const pdfPolicy="'sha256-"+mainHash+"'; worker-src blob:; font-src data: blob:";
