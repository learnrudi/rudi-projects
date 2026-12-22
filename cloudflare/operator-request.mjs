// Keep transient networking failures separate from rejected access checks.
// Only GETs interrupted by a network or gateway failure get one more attempt.
const transient=new Set(["ECONNRESET","ETIMEDOUT","EAI_AGAIN","UND_ERR_CONNECT_TIMEOUT","UND_ERR_SOCKET"]);

export async function operatorRequest(url,options,request=fetch){
  const send=()=>request(url,{...options,signal:AbortSignal.timeout(30000)});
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
