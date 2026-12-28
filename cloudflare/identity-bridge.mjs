import {createInterface} from "node:readline";
import {identityFixture,alternate} from "./identity-fixture.mjs";
import {owner} from "./mcp-fixture.mjs";

let close;
const {visit}=await identityFixture({after:fn=>{close=fn}});
try{
  for await(const line of createInterface({input:process.stdin})){
    const {second,body,headers}=JSON.parse(line);
    const res=await visit(second?alternate:owner,body,headers);
    console.log(JSON.stringify({status:res.status,body:await res.text(),headers:Object.fromEntries(res.headers)}));
  }
}finally{await close()}
