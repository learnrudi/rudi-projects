import {isDeepStrictEqual as same} from "node:util";
import {signature} from "./client-access.mjs";
import {checksum} from "./storage.mjs";
import {portalTabs,profileKey,decodeProfile,checkProfile} from "./portal-profile.mjs";
import {portalBundle} from "./portal-bundle.mjs";

const path=(target,digest)=>"/r2/buckets/"+target.bucket+"/objects/"+profileKey(digest);

export async function verifyProfile(api,{target,digest,pdf}){
  if(!/^[a-f0-9]{64}$/.test(digest))throw Error("Invalid portal profile digest");
  const bytes=await api(path(target,digest),{binary:true});
  const profile=await decodeProfile(bytes,digest);
  if(!["host","slug","client"].every(k=>profile[k]===target[k])||!same(profile.pdf,pdf))
    throw Error("Portal profile does not belong to this project");
  return profile;
}

// Write only the approved public fields under a content-addressed key.
// The previous Worker and previous files stay intact for rollback.
export async function storeProfile(api,target,profile){
  if(!["host","slug","client"].every(k=>profile[k]===target[k]))throw Error("Wrong project for profile");
  const body=new TextEncoder().encode(JSON.stringify(checkProfile(profile)));
  if(body.length>1800000)throw Error("Portal profile too large");
  const digest=await checksum(body);
  await api(path(target,digest),{method:"PUT",body,binary:true});
  const portal={target,digest,pdf:profile.pdf};
  await verifyProfile(api,portal);
  return portal;
}

export function portalSite(store,data,source){
  const {portal,resources:receipt}=data;
  const prior=receipt?.portalRelease;
  if(!receipt?.live||!receipt.key||!prior?.deployed||!prior.build||!portal.digest||
    receipt.portalContract!==signature(portal))throw Error("Unverified client portal launch");
  const registration=data.sharedAccess;
  const guests=registration?signature(registration):undefined;
  if(prior.guests&&prior.guests!==guests)throw Error("Portal guest registration changed");
  function save(changes,previous){
    if(!same(store.read(),data))throw Error("Portal receipt changed");
    const release={build:changes.build,workerTag:changes.workerTag,deployed:changes.releaseVersion,
      digest:portal.digest,previous,...(receipt.webOwner?{alternate:receipt.webOwner.alternate}:{}),...(guests?{guests}:{}),when:new Date().toISOString()};
    store.write({...data,resources:{...receipt,workerTag:release.workerTag,portalRelease:release,
      ...(changes.releaseD1?{releaseD1:changes.releaseD1}:{})}});
  }
  const inputs=guests?[source,portal.digest,guests]:[source,portal.digest];
  if(receipt.webOwner)inputs.push(receipt.webOwner);
  const build=signature(inputs);
  return {...portal,defaults:portalTabs,source,build,receipt,prior,registration,save};
}

export async function releaseInventory(clients,store){
  const standard=[],portals=[];
  let source;
  for(const client of clients){
    const record=store(client),data=record.read();
    if(!data?.portal){standard.push(client);continue}
    if(data.portal.target.client!==client||client==="rudi")throw Error("Portal registry mismatch");
    source??=await portalBundle();
    portals.push(portalSite(record,data,source));
  }
  return {standard,portals};
}
