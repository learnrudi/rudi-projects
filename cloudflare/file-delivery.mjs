import {baseWorkspace,fileHost,tokenHash} from "./library-shares.mjs";
import {readFileBytes} from "./storage.mjs";

const headers={
  "Cache-Control":"private, no-store","X-Content-Type-Options":"nosniff",
  "X-Frame-Options":"DENY","Referrer-Policy":"no-referrer",
  "X-Robots-Tag":"noindex, nofollow, noarchive",
  "Cross-Origin-Resource-Policy":"same-origin",
  "Content-Security-Policy":"default-src 'none'; connect-src 'self'; img-src data:; style-src 'unsafe-inline'; script-src 'sha256-"+FILES_HASH+"'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'"
};
const missing=()=>new Response("Link unavailable.",{status:404,headers});
const allowed=`FROM library_shares s JOIN projects p ON s.project=p.slug
  JOIN members m ON m.project=s.project AND m.email=s.owner
  WHERE s.token_hash=? AND s.revoked IS NULL AND s.expires>? AND s.owner=?
  AND m.role='owner' AND m.enabled=1 AND p.client='rudi-online' AND p.active=1
  AND EXISTS (SELECT 1 FROM library_delivery WHERE singleton=1)`;

// The public hostname has exactly one endpoint. No plan, bucket key or filename
// is accepted from a recipient. An index selects within the reviewed manifest.
export async function deliverFiles(request,env,url,changeBody){
  if(!baseWorkspace(env)||url.origin!=="https://"+fileHost||url.pathname!=="/s"||url.search)return missing();
  if(request.method==="GET")return new Response(FILES_HTML,{headers:{...headers,
    "Content-Type":"text/html; charset=utf-8","X-Rudi-Files":"1"}});
  if(request.method!=="POST"||request.headers.get("Origin")!==url.origin||
    request.headers.get("Content-Type")!=="application/json"||Number(request.headers.get("content-length"))>256)return missing();
  const input=await changeBody(request).catch(()=>null);
  if(typeof input?.token!=="string"||!/^[a-f0-9]{64}$/.test(input.token))return missing();
  const hash=await tokenHash(input.token);
  const lookup=columns=>env.DB.prepare("SELECT "+columns+" "+allowed).bind(hash,Date.now(),env.WORKSPACE_OWNER).first();
  const share=await lookup("s.project,s.folder,s.files,s.expires");
  if(!share)return missing();
  const files=JSON.parse(share.files);
  if(input.index===undefined){
    const {folder,expires}=share;
    return Response.json({folder,expires,files:files.map(({title,filename})=>({title,filename}))},{headers});
  }
  const {index}=input;
  if(!Number.isSafeInteger(index)||index<0||index>=files.length)return missing();
  const file=files[index];
  const bytes=await readFileBytes(env.FILES,share.project,file.digest).catch(()=>null);
  if(!bytes||!await lookup("1"))return missing();
  const name=encodeURIComponent(file.filename).replace(/['()*]/g,c=>"%"+c.charCodeAt(0).toString(16));
  return new Response(bytes,{headers:{...headers,"Content-Type":"application/octet-stream",
    "Content-Disposition":"attachment; filename*=UTF-8''"+name}});
}
