// Node operator for an already verified, private RUDI storage pair.
// Never accepts a project name as a restore target or exposes raw rollback to a Worker.
import {capturePoint,recover,finishRecovery,verifyRetainedCopy} from "./recovery.mjs";
import {query} from "./provision.mjs";
import {permissions} from "./recovery-access.mjs";

const objectName=/^(?:recovery\/v1\/(?:current|verified|runs\/[a-f0-9-]{36}\.json|files\/[a-f0-9]{64})|projects\/[a-z0-9-]+\/(?:files|runs\/[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12})\/[a-f0-9]{64})$/;

function storage(api,bucket){
  function path(key){
    if(!objectName.test(key))throw Error("Unexpected recovery key");
    return "/r2/buckets/"+bucket+"/objects/"+key;
  }
  return {
    async read(key){
      try{return await api(path(key),{binary:true})}
      catch(error){if(error.status===404)return null;throw error}
    },
    async put(key,body){
      if(!(body instanceof Uint8Array))throw Error("Invalid recovery object");
      await api(path(key),{method:"PUT",body,binary:true});
    }
  };
}

export function recoveryOperator({account,api},approved,{drain,retain}){
  const {database,uuid,bucket,created}=approved;
  if(!account||approved.account!==account||!database||!created||!/^[a-f0-9-]{36}$/.test(uuid)||
      !/^[a-z0-9-]{3,63}$/.test(bucket)||typeof drain!=="function"||typeof retain!=="function")
    throw Error("Incomplete recovery authorization");
  const root="/d1/database/"+uuid,files="/r2/buckets/"+bucket;
  async function verify(){
    const [current,store,managed,custom]=await Promise.all([
      api(root),api(files),api(files+"/domains/managed"),api(files+"/domains/custom")
    ]);
    if(current.uuid!==uuid||current.name!==database||store.name!==bucket||
        store.creation_date!==created||managed.enabled!==false||custom.domains.length)
      throw Error("Recovery target changed or bucket exposed");
  }
  const io={
    scope:JSON.stringify([account,uuid,bucket,created]),drain,retain,
    organization:approved.organization,client:approved.client,
    ...storage(api,bucket),
    query:(sql,params)=>query(api,uuid,sql,params),
    async bookmark(){
      const result=await api(root+"/time_travel/bookmark");
      return result.bookmark;
    },
    async restore(bookmark){
      await verify();
      const restored=await api(root+"/time_travel/restore?bookmark="+encodeURIComponent(bookmark),{method:"POST"});
      if(!restored?.bookmark||!restored.previous_bookmark)throw Error("Unconfirmed restore");
      await verify();
    }
  };
  return {
    async capture(){
      await verify();
      // Refuse an unsupported grant schema before the first archive write.
      await permissions(io.query);
      return capturePoint(io);
    },
    async restorePoint(point){await verify();return recover(io,point)},
    async verifyCopy(receipt,approval,manifest,bytes){
      await verify();
      return verifyRetainedCopy(io,receipt,approval,manifest,bytes);
    },
    async resume(receipt){await verify();return finishRecovery(io,receipt)}
  };
}
