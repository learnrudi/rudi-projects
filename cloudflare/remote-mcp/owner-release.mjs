import {deployedWorker} from "../provision.mjs";
import {verifyBindings} from "../deploy.mjs";
import {stageVersion,promote,requireVersion} from "../release-version.mjs";
import {checksum} from "../storage.mjs";
import {bundleMcp} from "./bundle.mjs";
import {verifyWorker,discovery} from "./publish.mjs";

// Review both endpoints of this transition for each release. The retained
// version is the rollback artifact. Never rebuild it from the current tree.
export const prior="76c058cf-0204-4c7e-ba4c-2b4df41d48ae";
export const previousBuild="cc34cdd702d10c3041d853231a7a111521f2abaa345c2858e861020b7def59e8";
export const reviewedBuild="86d608b128075668e1564df3f9e24d1ab72404f8274244bac1a0209b29db7a52";

export async function releaseOwner({operator,target,bindings,recheck,mode},probe=discovery){
  if(target.worker!=="rudi-workspace-mcp-owner"||target.host!=="workspace-mcp.learnrudi.com")
    throw Error("Unexpected owner destination.");
  const {api}=operator,root="/workers/scripts/"+target.worker;
  const source=await bundleMcp("owner");
  if(await checksum(new TextEncoder().encode(source))!==reviewedBuild)throw Error("Unreviewed owner bundle.");
  const configFor=text=>({main_module:"worker.mjs",compatibility_date:"2026-08-01",
    bindings:[...bindings,{type:"plain_text",name:"MCP_BUILD",text}]});
  const config=configFor(reviewedBuild),previousConfig=configFor(previousBuild);
  const live=await deployedWorker(api,target);
  const issuer=bindings.find(b=>b.name==="ACCESS_ISSUER").text;
  const verify=async(id,tag,expected)=>{
    await recheck();
    if(await verifyWorker(api,expected.bindings,tag,target)!==id)throw Error("Owner version changed.");
    await probe(issuer,fetch,"https://"+target.host);
  };
  const entry={operator,target,root,config,previousConfig,previous:prior,state:{workerTag:live.tag},
    build:reviewedBuild,save:({releaseVersion,build})=>console.log("Verified owner release.",{releaseVersion,build})};
  if(live.id!==prior){
    await verify(live.id,live.tag,config);
    if(!Buffer.from(await api(root,{binary:true})).includes(Buffer.from(source)))throw Error("Unexpected owner source.");
    if(mode!=="--rollback-mcp-owner"){
      console.log("Reviewed owner build already active.",{revision:live.id,digest:reviewedBuild});
      return;
    }
    const retained=await api(root+"/versions/"+prior);
    if(retained.id!==prior||!retained.resources?.script?.etag)throw Error("Missing prior owner version.");
    verifyBindings(retained.resources.bindings,previousConfig.bindings);
    await requireVersion(entry,live.id);
    await api(root+"/deployments",{method:"POST",body:{strategy:"percentage",versions:[{version_id:prior,percentage:100}]}});
    await verify(prior,retained.resources.script.etag,previousConfig);
    console.log("Verified restored owner release.",{revision:prior,digest:previousBuild});
    return;
  }
  await verify(prior,live.tag,previousConfig);
  console.log("Verified prior owner release.",{revision:prior,digest:previousBuild,candidate:reviewedBuild});
  if(mode!=="--update-mcp-owner")return;
  const version=await stageVersion(entry,source);
  // A new upload changes the scripts catalog even before promotion. Recheck
  // the actual traffic target, policy, bindings and hostname after upload.
  await verify(prior,live.tag,previousConfig);
  await promote(entry,source,version,tag=>verify(version,tag,config));
}
