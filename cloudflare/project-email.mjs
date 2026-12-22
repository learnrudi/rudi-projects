// Server-only. The sender and delivery binding are never selected by the browser.
export function individualEmail(email){
  if(typeof email!=="string"||email.length>254||email.includes("..")||/[\s\x00-\x1f\x7f]/.test(email))return false;
  const [local,domain,extra]=email.split("@");
  return extra===undefined&&!!domain?.includes(".")&&/^[a-z0-9][a-z0-9._+-]{0,63}$/.test(local)&&!local.endsWith(".")&&
    domain.split(".").every(part=>/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(part));
}

export function mailConfigured(env){
  return typeof env.PROJECT_INVITES?.send==="function"&&individualEmail(env.INVITE_FROM);
}

export async function sendProjectEmail(env,{to,subject,text}){
  if(!mailConfigured(env)||!individualEmail(to)||!subject||/[\r\n]/.test(subject)||!text)return "failed";
  try{
    const receipt=await env.PROJECT_INVITES.send({from:env.INVITE_FROM,to,subject,text});
    return receipt?.messageId?"sent":"failed";
  }catch{
    // Never expose provider errors or retry a potentially delivered message.
    return "failed";
  }
}
