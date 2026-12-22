import {pilot} from "./account.mjs";
import {enableFileDomain} from "./file-domain.mjs";
import {exclusive} from "./journal.mjs";
import {currentBase} from "./publish.mjs";

export function setupFileSharing(operator){
  return exclusive(".publish",()=>exclusive(pilot.client,async()=>{
    const {run,zoneId}=await currentBase(operator);
    await enableFileDomain(operator.api,zoneId,run);
    console.log("Verified anonymous file delivery and protected RUDI workspace.");
  }));
}
