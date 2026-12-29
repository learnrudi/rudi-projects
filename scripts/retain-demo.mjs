// Keep reviewed company releases independent of the editor used by the generic gallery.
import {createHash} from "node:crypto";
import {lstatSync,readFileSync,readdirSync,writeFileSync} from "node:fs";
import {join} from "node:path";
import {fileURLToPath,pathToFileURL} from "node:url";
import {gzipSync,gunzipSync} from "node:zlib";
import {pdfAsset,pdfPolicy} from "../src/pdf-assets.mjs";

const root=fileURLToPath(new URL("../assets/company-demos/",import.meta.url));
const plansTag='<script type="application/json" id="companyPlans">';
const pdfTag='<script id="pdfAsset" type="application/octet-stream">';
const sha=(s,format="hex")=>createHash("sha256").update(s).digest(format);
const validHash=h=>typeof h==="string"&&/^[a-f0-9]{64}$/.test(h);
const reserved=new Set("api assets admin index portfolio workspace login settings examples robots shared projects plan plans cdn-cgi help about support account auth sign-in privacy terms demo dashboard public new".split(" "));

function checkSlug(slug){
  if(typeof slug!=="string"||slug.length>48||!/^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/.test(slug)||reserved.has(slug))
    throw Error("Invalid or reserved company path");
}

function read(folder,name){
  const file=join(folder,name);
  if(!lstatSync(file).isFile())throw Error("Expected a regular file for "+name);
  return readFileSync(file);
}

function catalog(folder){
  const rows=JSON.parse(read(folder,"catalog.json"));
  if(!Array.isArray(rows)||rows.length>90)throw Error("Invalid company catalog");
  const names=new Set();
  for(const {slug,editor,sha256} of rows){
    checkSlug(slug);
    if(names.has(slug)||!validHash(editor)||!validHash(sha256))throw Error("Invalid company release for "+slug);
    names.add(slug);
  }
  return rows;
}

function packPlans(samples){
  if(!Array.isArray(samples)||!samples.length)throw Error("Missing company samples");
  return JSON.stringify(samples.map(({snapshot,...entry})=>({...entry,snapshot:JSON.stringify(snapshot).replaceAll("<","\\u003c")}))).replaceAll("<","\\u003c");
}

function headers(slug,html){
  const scripts=[...html.matchAll(/<script type="module">([\s\S]*?)<\/script>/g)];
  if(scripts.length!==1||!html.includes('<meta name="robots" content="noindex,nofollow,noarchive">'))
    throw Error("Expected the standalone company editor");
  const hash=sha(scripts[0][1],"base64");
  const policy="default-src 'none'; script-src 'sha256-"+hash+"' "+pdfPolicy+"; style-src 'unsafe-inline'; img-src data: blob:; frame-src blob:; connect-src 'none'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'";
  return "/"+slug+"\n  ! Content-Security-Policy\n  Content-Security-Policy: "+policy+"\n  X-Robots-Tag: noindex, nofollow, noarchive\n";
}

export function withCompanyDemos(generic,folder=root){
  const files={...generic};
  const rows=catalog(folder);
  if(!rows.length)throw Error("Refusing an empty company catalog");
  const expected=new Set(["catalog.json"]);
  const editors=new Map();
  for(const {slug,editor,sha256} of rows){
    const archive=editor+".html.gz",name=slug+".html";
    if(Object.hasOwn(files,name))throw Error("Demo path collision for "+slug);
    expected.add(archive);
    expected.add(slug+".json");
    if(!editors.has(editor)){
      const shell=gunzipSync(read(folder,archive),{maxOutputLength:8_000_000}).toString("utf8");
      if(sha(shell)!==editor)throw Error("Changed company editor");
      editors.set(editor,shell.replace(pdfTag,()=>pdfTag+pdfAsset));
    }
    const plans=packPlans(JSON.parse(read(folder,slug+".json")));
    const html=editors.get(editor).replace(plansTag,()=>plansTag+plans);
    if(sha(html)!==sha256)throw Error("Release mismatch for /"+slug);
    files[name]=html;
    files._headers+=headers(slug,html);
  }
  if(readdirSync(folder).some(name=>!expected.has(name)))throw Error("Unregistered company release files");
  return files;
}

// Explicit intake only. The expected digest comes from the separately reviewed public build.
export function retainDemo(slug,html,approved,folder=root){
  checkSlug(slug);
  const rows=catalog(folder);
  if(rows.length>=90||rows.some(row=>row.slug===slug))throw Error("Catalog full or company already registered");
  if(!validHash(approved)||sha(html)!==approved)throw Error("Reviewed page hash required");
  headers(slug,html);
  const payload=html.split(plansTag)[1]?.split("</script>")[0];
  if(!payload||!html.includes(pdfTag+pdfAsset+"</script>"))throw Error("Unrecognized public demo");
  const plans=JSON.parse(payload).map(({snapshot,...entry})=>({...entry,snapshot:JSON.parse(snapshot)}));
  if(packPlans(plans)!==payload||!plans.every(({snapshot:s})=>/^demo-[a-f0-9]{32}$/.test(s.edition)&&s.plan.branding.name.endsWith(" · Demo")))
    throw Error("Expected a generated demo release");
  const shell=html.replace(plansTag+payload,plansTag).replace(pdfTag+pdfAsset,pdfTag);
  const editor=sha(shell);
  const archive=editor+".html.gz";
  if(rows.some(row=>row.editor===editor)){
    if(gunzipSync(read(folder,archive)).toString("utf8")!==shell)throw Error("Changed company editor");
  }else writeFileSync(join(folder,archive),gzipSync(shell,{level:9}),{flag:"wx"});
  writeFileSync(join(folder,slug+".json"),JSON.stringify(plans,null,2)+"\n",{flag:"wx"});
  writeFileSync(join(folder,"catalog.json"),JSON.stringify([...rows,{slug,editor,sha256:approved}],null,2)+"\n");
}

if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  const [slug,source,approved,...extra]=process.argv.slice(2);
  if(!source||!approved||extra.length)throw Error("Expected slug, reviewed public demo HTML file and approved SHA-256");
  retainDemo(slug,readFileSync(source,"utf8"),approved);
}
