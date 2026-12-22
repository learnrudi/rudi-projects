import {fixture,owner} from './workspace-fixture.mjs';
import {examplePlans} from '../scripts/examples.mjs';
import {decompose,storeFiles} from './storage.mjs';
import {createInterface} from 'node:readline';
const test=await fixture(()=>({
  version:1,repo:"Example/Project",repoId:1234,branch:"main",merges:[]
}),{manager:true,shared:"guests",mail:["jordan@client.example"]});
for(const [slug,name] of [["building-rudi-projects","Building RUDI Projects"],["launch-verification","Launch verification"]]){
 const [project]=examplePlans();
 project.team.find(m=>m.type==="human").access={role:"owner",tabs:{}};
 const {document,files}=await decompose({...project,name},slug);
 await storeFiles(test.bucket,files);
 await test.db.prepare("INSERT INTO projects(slug,client,revision,document,active,edited_at) VALUES(?,'rudi','r',?,1,'2026-12-19T12:00:00Z')")
   .bind(slug,document).run();
 await test.db.prepare("INSERT INTO members VALUES(?,?,'owner',1)").bind(slug,owner).run();
}
await test.db.prepare("INSERT INTO plan_sources(plan_id,source) SELECT plan_id,'chat:pilot' FROM plan_ids WHERE project='building-rudi-projects'").run();
if(process.argv.includes("--files"))await test.db.prepare("INSERT INTO library_delivery VALUES(1,'local')").run();
for await (const line of createInterface({input:process.stdin})){
 const {path,email,body,origin,public:isPublic,upload}=JSON.parse(line);
 const r=isPublic?await test.visit(path,body,origin):await test.send(path,email,upload?Buffer.from(body,"base64"):body,origin,path.startsWith('/projects/')?'pilot':path.startsWith('/shared/')?'guests':'online',upload);
 const payload=r.headers.has("content-disposition")?{binary:Buffer.from(await r.arrayBuffer()).toString("base64")}:{body:await r.text()};
 console.log(JSON.stringify({status:r.status,headers:Object.fromEntries(r.headers),...payload}));
}
await test.dispose();
