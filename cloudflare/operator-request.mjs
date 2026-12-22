// Keep transient networking failures separate from rejected access checks.
// Only GETs interrupted by a network or gateway failure get one more attempt.
const transient=new Set(["ECONNRESET","ETIMEDOUT","EAI_AGAIN","UND_ERR_CONNECT_TIMEOUT","UND_ERR_SOCKET"]);

export async function operatorRequest(url,options,request=fetch){
  const upload=options.body instanceof FormData;
  const timeout=upload?180000:30000;
  const send=async()=>{
    try{return await request(url,{...options,signal:AbortSignal.timeout(timeout)})}
    catch(error){
      if(error.name!=="TimeoutError")throw error;
      const kind=upload?"Worker upload":options.redirect==="manual"?"Sign-in check":"Cloudflare API "+(options.method??"GET");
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
