import {owner} from "./portal-fixture.mjs";
import {releaseReviewedPortfolio} from "./portfolio-release.mjs";

// Run the real release planner against the disposable Worker database.
export function directoryFixture({db,client,slug},matches=[],membership=false){
  async function api(path,options){
    if(path==="/workers/scripts/sample/deployments?per_page=100")
      return {deployments:[{versions:[{version_id:"stable"}]}]};
    if(path!=="/d1/database/fixture/query")throw Error("Unexpected fixture request");
    const {sql,params}=options.body;
    const q=db.prepare(sql);
    return [await (params.length?q.bind(...params):q).all()];
  }
  const entry={target:{client,slug,worker:"sample"},operator:{api,email:owner},
    receipt:{db:"fixture",privateProjects:["second"]},build:"sample",previous:"stable",change:false,before:{hash:"sample"}};
  const release=proof=>releaseReviewedPortfolio(async()=>entry,proof!==undefined,proof,{matches},membership);
  const migrate=async()=>release((await release()).proof);
  return {release,migrate,entry};
}
