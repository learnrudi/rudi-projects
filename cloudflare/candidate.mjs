import {createHash} from "node:crypto";
import {readFileSync,writeFileSync} from "node:fs";
import {schema} from "./stage-data.mjs";

const hash=value=>createHash("sha256").update(value).digest("hex");
const sha=process.env.GITHUB_SHA;
if(!/^[a-f0-9]{40}$/.test(sha))throw Error("Expected an exact commit");
const directory=new URL("../dist/cloudflare/",import.meta.url);
const digest=hash(readFileSync(new URL("worker.mjs",directory)));
writeFileSync(new URL("candidate.json",directory),JSON.stringify({sha,digest,schema:hash(JSON.stringify(schema()))}));
