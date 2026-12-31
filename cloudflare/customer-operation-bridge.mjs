// Browser checks speak only to the two in-process Workers.
import {createInterface} from "node:readline";
import {customerOperations,path} from "./customer-operation-fixture.mjs";

const cleanup=[];
try{
  const {stores}=await customerOperations({after:fn=>cleanup.unshift(fn)});
  console.log(JSON.stringify(stores.map(store=>store.origin+path)));
  for await(const line of createInterface({input:process.stdin})){
    const {site,body,endpoint,revoke}=JSON.parse(line);
    const store=stores.find(({origin})=>site===origin);
    if(revoke){
      await store.db.prepare("UPDATE workspace_owners SET enabled=0").run();
      console.log("true");
      continue;
    }
    const response=await store.send(body,{endpoint});
    console.log(JSON.stringify({status:response.status,headers:Object.fromEntries(response.headers),body:await response.text()}));
  }
}finally{
  for(const fn of cleanup)await fn();
}
