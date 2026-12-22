import {fixture,owner} from './workspace-fixture.mjs';
import {examplePlans} from '../scripts/examples.mjs';
import {decompose,storeFiles} from './storage.mjs';
import {createInterface} from 'node:readline';
const test=await fixture();
for(const [slug,name] of [["building-rudi-projects","Building RUDI Projects"],["launch-verification","Launch verification"]]){
 const {document,files}=await decompose({...examplePlans()[0],name},slug);
 await storeFiles(test.bucket,files);
 await test.db.prepare("INSERT INTO projects(slug,client,revision,document,active,edited_at) VALUES(?,'rudi','r',?,1,'2026-12-19T12:00:00Z')")
   .bind(slug,document).run();
 await test.db.prepare("INSERT INTO members VALUES(?,?,'owner',1)").bind(slug,owner).run();
}
for await (const line of createInterface({input:process.stdin})){
 const {path,email,body,origin}=JSON.parse(line);
 const r=await test.send(path,email,body,origin,path.startsWith('/projects/')?'pilot':'online');
 console.log(JSON.stringify({status:r.status,headers:Object.fromEntries(r.headers),body:await r.text()}));
}
await test.dispose();
