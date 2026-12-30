// Log only product-defined values. Never forward exceptions, URLs, headers,
// account identifiers, plan data or caller-supplied correlation IDs.
export const release="__WORKSPACE_BUILD_DIGEST__";
export function category(request){
  const {pathname}=new URL(request.url);
  if(pathname==="/mcp")return "mcp";
  if(/^\/(?:projects\/[\w-]+|(?:workspace|shared)\/plans\/w-[a-f0-9]{64})$/.test(pathname))
    return request.method==="POST"?"save":"plan";
  if(pathname.endsWith("/workflows"))return "workflow";
  if(pathname.includes("/files/")||pathname.endsWith("/uploads"))return "file";
  if(pathname==="/workspace/api")return "workspace-api";
  return "other";
}
function errorClass(error){
  if(error instanceof TypeError)return "type";
  if(error instanceof SyntaxError)return "syntax";
  if(error instanceof RangeError)return "range";
  return "unexpected";
}
export function rejection(status){
  if(status===409||status===412)return "conflict";
  if(status===413)return "size";
  if([401,403,404,410].includes(status))return "access";
  if(status===400||status===422)return "validation";
  return "rejected";
}

// One trace per fetch, including a tool failure returned inside an HTTP 200.
// A broken log sink must never turn a committed write into an error.
export function observed(service,handle,unavailable){
  return async function fetch(request,env,ctx){
    const started=Date.now(),route=category(request);
    let reference;
    function record(status,kind){
      if(reference)return reference;
      reference=crypto.randomUUID().replaceAll("-","");
      const event={event:"workspace.failure",time:started,service,release,route,status,kind,reference,
        durationMs:Math.max(0,Date.now()-started)};
      try{
        if(status>=500)console.error(event);
        else console.warn(event);
      }catch{ /* Diagnostics are best effort. */ }
      return reference;
    }
    let response;
    try{
      response=await handle(request,env,ctx,error=>record(500,errorClass(error)));
    }catch(error){
      response=unavailable(record(503,errorClass(error)));
    }
    if(response.status>=500)record(response.status,"unavailable");
    else if(route==="save"&&response.status>=400)record(response.status,rejection(response.status));
    if(!reference)return response;
    const headers=new Headers(response.headers);
    headers.set("X-Workspace-Reference",reference);
    return new Response(response.body,{status:response.status,statusText:response.statusText,headers});
  };
}
