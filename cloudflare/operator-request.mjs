// Keep transient networking failures separate from rejected access checks.
// Only GETs interrupted by a network or gateway failure get one more attempt.
const transient=new Set(["ECONNRESET","ETIMEDOUT","EAI_AGAIN","UND_ERR_CONNECT_TIMEOUT","UND_ERR_SOCKET"]);

// Reading a Worker may take as long as uploading it. The signal also
// covers the body stream after fetch has returned the response headers.
function workerDownload(url,options){
  if((options.method??"GET")!=="GET"||options.redirect!=="error")return false;
  const {origin,pathname,search}=new URL(url);
  if(origin!=="https://api.cloudflare.com")return false;
  const prefix=/^\/client\/v4\/accounts\/[^/]+\/workers\//;
  if(!prefix.test(pathname))return false;
  const path=pathname.replace(prefix,"");
  return !search&&/^scripts\/[^/]+$/.test(path)||
    search==="?include=modules"&&/^workers\/[^/]+\/versions\/[^/]+$/.test(path);
}

export async function operatorRequest(url,options,request=fetch){
  const upload=options.body instanceof FormData;
  const download=workerDownload(url,options);
  const timeout=upload||download?180000:30000;
  const send=async()=>{
    try{return await request(url,{...options,signal:AbortSignal.timeout(timeout)})}
    catch(error){
      if(error.name!=="TimeoutError")throw error;
      const kind=upload?"Worker upload":download?"Worker download":options.redirect==="manual"?"Sign-in check":"Cloudflare API "+(options.method??"GET");
      throw new DOMException(kind+" timed out after "+timeout/1000+" seconds","TimeoutError");
    }
  };
  if((options.method??"GET")!=="GET")return send();
  let response;
  try{response=await send()}
  catch(error){
    if(error.name!=="TimeoutError"&&!transient.has(error.cause?.code))throw error;
    return send();
  }
  if(![502,503,504].includes(response.status))return response;
  await response.body?.cancel();
  return send();
}
