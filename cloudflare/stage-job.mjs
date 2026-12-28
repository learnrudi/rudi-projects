import {update} from "./stage-sync.mjs";

// Only safe status reaches the per-user log. Do not echo command output or API payloads.
try{
  console.log(new Date().toISOString(),await update());
}catch(error){
  const reason=/^(Waiting for passing|Required CI|Unexpected commit|A merged main|Staging deployment|Previous Worker confirmed|Main changed|Release stopped|Expected one tested|Sign in to Wrangler)/.test(error.message)
    ?error.message.split(".")[0]:"Check GitHub and Cloudflare sessions, staging receipt and private host";
  console.error(new Date().toISOString(),"Staging held.",reason);
  process.exitCode=1;
}
