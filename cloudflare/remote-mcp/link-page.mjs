const copy={
  start:["Link a second sign-in","Start a ten-minute verification. Then open this page in another browser profile and sign in with the second address.","Start verification"],
  confirm:["Confirm your second sign-in","The primary owner started this request. Confirm only if you control both inboxes and requested the link.","Confirm owner access"],
  cancel:["Waiting for verification","Open this page in another browser profile with the second address within ten minutes. Reload here after confirmation.","Cancel request"],
  revoke:["Both sign-ins are linked","Removing the second sign-in stops its next MCP request. The primary sign-in keeps its access.","Remove second sign-in"],
  waiting:["No active request","Start verification from the primary sign-in first. An expired request needs a fresh start."]
};
const escape=value=>value.replaceAll("&","&amp;").replaceAll("<","&lt;").replaceAll(">","&gt;").replaceAll('"',"&quot;");

export function linkPage(env,user,step,row){
  const [heading,message,button]=copy[step??"waiting"];
  const form=button?`<form method="post" action="/identity">
    <input type="hidden" name="attempt" value="${escape(row?.attempt??"")}">
    <button name="step" value="${step}">${button}</button></form>`:"";
  return new Response(`<!doctype html><html lang="en"><meta charset="utf-8">
    <meta name="viewport" content="width=device-width,initial-scale=1"><title>Owner sign-in · RUDI Workspace</title>
    <style>*{box-sizing:border-box}body{margin:0;background:#f4f6f9;color:#172941;font:1rem/1.55 system-ui}
    main{max-width:34rem;margin:7vh auto;padding:clamp(1.25rem,5vw,2.5rem);background:white;border:1px solid #dae2eb;border-radius:1rem;overflow-wrap:anywhere}
    strong{color:#086859}h1{line-height:1.15;font-size:1.8rem}aside{background:#edf5f4;padding:1rem;border-radius:.65rem}
    button{background:#07584c;color:white;border:0;padding:.8rem 1.2rem;font:inherit;font-weight:600;border-radius:.5rem;cursor:pointer}
    button[value=revoke]{background:#9b3029}button:focus-visible{outline:3px solid #3474bb;outline-offset:3px}</style>
    <main><strong>RUDI Workspace · Owner MCP</strong><h1>${heading}</h1>
    <p>Signed in as <b>${escape(user.email)}</b></p><aside>Primary · ${escape(env.MCP_OWNER)}<br>Second · ${escape(env.MCP_ALTERNATE)}</aside>
    <p>${message}</p><p>Both addresses will have the same MCP owner rights, including edits in RUDI. Cloudflare administration and project grants stay unchanged.</p>${form}</main></html>`,
  {headers:{"Content-Type":"text/html; charset=utf-8","Cache-Control":"private, no-store","Referrer-Policy":"same-origin",
    "Content-Security-Policy":"default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
    "X-Content-Type-Options":"nosniff","X-Frame-Options":"DENY"}});
}
