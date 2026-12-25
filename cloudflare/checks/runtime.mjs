import assert from "node:assert/strict";
import test from "node:test";
import {readFileSync} from "node:fs";
import {Miniflare,convertV4MiniflareOptions,Response} from "miniflare";
import {generateKeyPair,exportJWK,SignJWT} from "jose";
import {projectsExample} from "../../scripts/projects-example.mjs";
import {workerBundle} from "../bundle.mjs";
import {decompose,storeFiles} from "../storage.mjs";
import {listed} from "../workspace-fixture.mjs";

const host="rudi-projects.example.com";
const issuer="https://example.cloudflareaccess.com";
const origin="https://"+host;
const slug="building-rudi-projects";
const url=origin+"/projects/"+slug;
const owner="owner@example.org";

for(const roles of ["pilot","v1"])test("Worker verifies Access, project isolation, revisions and roles · "+roles,async t=>{
  const {privateKey,publicKey}=await generateKeyPair("RS256");
  const jwk={...await exportJWK(publicKey),kid:"local",alg:"RS256",use:"sig"};
  async function sign(claims={}){
    return new SignJWT({sub:"owner-id",type:"app",iss:issuer,aud:["test-app"],email:owner,
      exp:Math.floor(Date.now()/1000)+500,...claims}).setIssuedAt()
      .setProtectedHeader({kid:"local",alg:"RS256"}).sign(privateKey);
  }
  const mf=new Miniflare(convertV4MiniflareOptions({
    modules:true,script:await workerBundle(),compatibilityDate:"2026-08-01",
    d1Databases:["DB"],r2Buckets:["FILES"],
    bindings:{PROJECT_ROLES:roles,HOST:host,CLIENT:"rudi",ACCESS_ISSUER:issuer,ACCESS_AUD:"test-app"},
    outboundService(request){
      assert.equal(request.url,issuer+"/cdn-cgi/access/certs");
      return Response.json({keys:[jwk]});
    }
  }));
  t.after(()=>mf.dispose());
  const db=await mf.getD1Database("DB");
  const bucket=await mf.getR2Bucket("FILES");
  const input=projectsExample();
  const {document,files}=await decompose(input,slug);
  const schema=readFileSync(new URL("../schema.sql",import.meta.url),"utf8");
  for(const sql of schema.trim().split(/;\n\n/))await db.prepare(sql).run();
  await db.prepare("INSERT INTO projects(slug,client,revision,document) VALUES (?,'rudi','initial',?)").bind(slug,document).run();
  await db.prepare("INSERT INTO members VALUES (?,?,'owner',1)").bind(slug,owner).run();
  await storeFiles(bucket,files);
  assert.equal(files.size,3);
  assert.ok(!document.includes('"data":'));
  const jwt=await sign();
  const get=(token=jwt,address=url)=>mf.dispatchFetch(address,{headers:{"Cf-Access-Jwt-Assertion":token,"Cf-Access-Authenticated-User-Email":owner}});
  const post=(plan,revision="initial",from=origin)=>mf.dispatchFetch(url,{method:"POST",headers:{
    "Cf-Access-Jwt-Assertion":jwt,"Content-Type":"application/json",Origin:from},body:JSON.stringify({plan,revision})});
  assert.equal((await get()).status,403);
  await db.prepare("UPDATE projects SET active=1").run();
  assert.equal((await get("")).status,401);
  assert.equal((await get(jwt+"broken")).status,401);
  for(const claims of [{exp:1},{aud:"different"},{iss:"https://other.invalid"},{type:"org"},{nbf:4102444800}])
    assert.equal((await get(await sign(claims))).status,401);
  assert.equal((await get(await sign({email:"someone@example.org"}))).status,403);
  assert.equal((await get(jwt,origin+"/projects/other")).status,403);
  assert.equal((await get(jwt,url.replace(host,"another.example.com"))).status,404);
  assert.equal((await get(jwt,url+"?draft=yes")).status,404);
  const response=await get();
  assert.equal(response.status,200);
  assert.match(response.headers.get("cache-control"),/no-store/);
  const html=await response.text();
  assert.match(html,/data-project-host="cloudflare"/);
  assert.doesNotMatch(html,/id="exampleData"|Cedar Bay Supply|id="exampleNav"/);
  const baseline=JSON.parse(html.split('id="baseline">')[1].split("</script>")[0]);
  assert.deepEqual(baseline.plan,listed(input));
  const [first]=input.library.items.filter(item=>item.data);
  const contents=async(token=jwt)=>get(token,url+"/files/"+first.id);
  assert.equal(Buffer.from(await (await contents()).arrayBuffer()).toString("base64"),first.data);
  assert.equal((await contents("")).status,401);
  assert.equal((await contents(await sign({email:"someone@example.org"}))).status,403);
  assert.equal((await post(input,"initial","https://not.example.org")).status,403);
  assert.equal((await post({...input,name:""})).status,400);
  const edited=structuredClone(input);
  edited.name="New name";
  edited.library.items[0].data=btoa("Edited document");
  const attempts=await Promise.all([post(edited),post(edited)]);
  assert.deepEqual(attempts.map(r=>r.status).sort(),[200,409]);
  const {revision}=await attempts.find(r=>r.ok).json();
  assert.equal((await db.prepare("SELECT count(*) AS n FROM edits").first()).n,1);
  const updated=await (await get()).text();
  assert.equal(await (await get(jwt,url+"/files/"+edited.library.items[0].id)).text(),"Edited document");
  assert.ok(updated.includes(revision));
  await db.prepare("UPDATE members SET enabled=0").run();
  assert.equal((await get()).status,403);
  assert.equal((await post(input,revision)).status,403);
  await db.prepare("UPDATE members SET enabled=1,role='viewer'").run();
  assert.equal((await get()).status,roles==="pilot"?403:200);
  assert.equal((await post(input,revision)).status,403);
  await db.prepare("UPDATE members SET role='contributor'").run();
  assert.equal((await post(input,revision)).status,403);
  if(roles==="v1"){
    assert.match(await (await get()).text(),/data-project-role="contributor"/);
    const change=structuredClone(edited);
    change.tasks[0].notes="Confirmed by a contributor";
    assert.equal((await post({...change,team:[...change.team,{name:"New lead",role:"Owner",type:"human"}]},revision)).status,403);
    assert.equal((await post({...change,library:input.library},revision)).status,403);
    assert.equal((await post(change,revision)).status,200);
    assert.match(await (await get()).text(),/Confirmed by a contributor/);
  }
  await db.prepare("UPDATE members SET role='owner'").run();
  // A missing file stops only that file.
  await bucket.delete([...files.keys()][1]);
  assert.equal((await get()).status,200);
  assert.equal((await get(jwt,url+"/files/"+input.library.items.filter(item=>item.data)[1].id)).status,503);
});
