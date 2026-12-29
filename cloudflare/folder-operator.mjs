import {primaryCheckout} from "./portal-home.mjs";
import {connect} from "./account.mjs";
import {activeClient,folderTarget,connectFolders} from "./client-folders.mjs";

export async function folderOperator(input,apply){
  const fields=["client","owner","slug","type",...(apply?["proof"]:[])];
  if(Object.keys(input).sort().join()!==fields.sort().join())
    throw Error("Use client, slug, type and owner. Add the current proof only when connecting.");
  const selection=folderTarget(input,activeClient());
  const primary=primaryCheckout();
  const {journal,exclusive}=await import(new URL("cloudflare/journal.mjs",primary));
  const {verifyPilot}=await import(new URL("cloudflare/verify.mjs",primary));
  const operator=connect();
  const {access}=await verifyPilot(operator);
  const run=()=>connectFolders({operator,store:journal(selection.client),selection,
    issuer:access.issuer,proof:input.proof,apply});
  return apply?exclusive(".publish",()=>exclusive(selection.client,run)):run();
}
