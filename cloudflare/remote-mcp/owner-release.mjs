import {deployedWorker} from "../provision.mjs";
import {verifyBindings} from "../deploy.mjs";
import {stageVersion,promote,requireVersion} from "../release-version.mjs";
import {checksum} from "../storage.mjs";
import {bundleMcp} from "./bundle.mjs";
import {verifyWorker,discovery} from "./publish.mjs";

// Review both endpoints of this transition for each release. The retained
// version is the rollback artifact. Never rebuild it from the current tree.
export const prior="825cdbd4-76a3-4dcd-87f7-e1fbbc213492";
export const previousBuild="86d608b128075668e1564df3f9e24d1ab72404f8274244bac1a0209b29db7a52";
export const reviewedBuild="d85c07018941266abd70b4955dde84dee59819e84fbbcb2540347f27d5003463";

export async function releaseOwner({operator,target,bindings,recheck,mode,additions=[],prepare,restore,recovery,baseline={id:prior,digest:previousBuild}},probe=discovery){
  if(target.worker!=="rudi-workspace-mcp-owner"||target.host!=="workspace-mcp.learnrudi.com")
    throw Error("Unexpected owner destination.");
  const {api}=operator,root="/workers/scripts/"+target.worker;
  const source=await bundleMcp("owner");
  if(await checksum(new TextEncoder().encode(source))!==reviewedBuild)throw Error("Unreviewed owner bundle.");
  const configFor=(text,extra=[])=>({main_module:"worker.mjs",compatibility_date:"2026-08-01",
    bindings:[...bindings,...extra,{type:"plain_text",name:"MCP_BUILD",text}]});
  const config=configFor(reviewedBuild,additions),previousConfig=configFor(baseline.digest);
  const before=baseline.id;
  const live=await deployedWorker(api,target);
  const issuer=bindings.find(b=>b.name==="ACCESS_ISSUER").text;
  const verify=async(id,tag,expected)=>{
    await recheck();
    if(await verifyWorker(api,expected.bindings,tag,target)!==id)throw Error("Owner version changed.");
    await probe(issuer,fetch,"https://"+target.host);
  };
  const entry={operator,target,root,config,previousConfig,previous:before,state:{workerTag:live.tag},
    build:reviewedBuild,save:({releaseVersion,build})=>console.log("Verified owner release.",{releaseVersion,build})};
  if(recovery){
    entry.beforeRollback=recovery.beforeRollback;
    entry.afterRollback=()=>verify(before,live.tag,previousConfig);
  }
  if(live.id!==before){
    await verify(live.id,live.tag,config);
    if(!Buffer.from(await api(root,{binary:true})).includes(Buffer.from(source)))throw Error("Unexpected owner source.");
    if(mode!=="--rollback-mcp-owner"){
      console.log("Reviewed owner build already active.",{revision:live.id,digest:reviewedBuild});
      return;
    }
    const retained=await api(root+"/versions/"+before);
    if(retained.id!==before||!retained.resources?.script?.etag)throw Error("Missing prior owner version.");
    verifyBindings(retained.resources.bindings,previousConfig.bindings);
    await requireVersion(entry,live.id);
    if(restore)await restore();
    if(recovery)await recovery.beforeRollback();
    await requireVersion(entry,live.id);
    await api(root+"/deployments",{method:"POST",body:{strategy:"percentage",versions:[{version_id:before,percentage:100}]}});
    await verify(before,retained.resources.script.etag,previousConfig);
    console.log("Verified restored owner release.",{revision:before,digest:baseline.digest});
    return;
  }
  await verify(before,live.tag,previousConfig);
  console.log("Verified prior owner release.",{revision:before,digest:baseline.digest,candidate:reviewedBuild});
  if(mode==="--verify-mcp-owner")throw Error("Candidate is not active.");
  if(mode!=="--update-mcp-owner")return;
  if(prepare)await prepare();
  const upload=()=>stageVersion(entry,source);
  const version=recovery?await recovery.stage(upload):await upload();
  // A new upload changes the scripts catalog even before promotion. Recheck
  // the actual traffic target, policy, bindings and hostname after upload.
  await verify(before,live.tag,previousConfig);
  if(recovery)await recovery.beforePromotion(version);
  await promote(entry,source,version,tag=>verify(version,tag,config));
}
