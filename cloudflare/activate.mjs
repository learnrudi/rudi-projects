import {connect,checkpoint,pilot} from "./account.mjs";
import {inspect,provision} from "./provision.mjs";
import {setupAccess} from "./access.mjs";
import {upload,attach,release,address} from "./deploy.mjs";

async function main(){
  const mode=process.argv[2]??"--plan";
  if(process.argv.length>3||!["--plan","--stage","--apply"].includes(mode))
    throw Error("Expected --plan, --stage or --apply");
  const connection=connect();
  const receipt=await checkpoint(connection,mode!=="--plan");
  const zone=await inspect(connection,receipt);
  console.log(pilot.worker,pilot.database,pilot.bucket,address);
  if(mode==="--plan"){
    const {seeded,workerTag,app,domain,live}=receipt.state;
    console.log("Recorded checkpoints",{seeded:!!seeded,worker:!!workerTag,app:!!app,domain:!!domain,live:!!live});
    return;
  }
  await provision(connection,receipt);
  if(mode==="--stage")return upload(connection,receipt);
  const access=await setupAccess(connection,receipt);
  await upload(connection,receipt,access);
  await attach(connection,receipt,zone);
  const verified=await setupAccess(connection,receipt);
  if(verified.audience!==access.audience||verified.issuer!==access.issuer)throw Error("Access target changed");
  await release(connection,receipt,access);
}

main().catch(error=>{
  console.error("Activation paused.",error.message);
  process.exitCode=1;
});
