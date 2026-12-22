// The sender is fixed by the deployment. Never accept a domain or From address
// from a project, browser, or unverified journal entry.
const domain="notify.learnrudi.com";
export const inviteFrom="projects@"+domain;

export function inviteBindings(){
  return [
    {type:"plain_text",name:"INVITE_FROM",text:inviteFrom},
    {type:"send_email",name:"PROJECT_INVITES",allowed_sender_addresses:[inviteFrom]}
  ];
}

export async function verifySender(api,zoneId){
  const path="/zones/"+zoneId+"/email/sending/subdomains";
  const matches=(await api(path)).filter(entry=>entry.name===domain);
  const [sender]=matches;
  if(matches.length!==1||sender.enabled!==true||!(/^[a-z0-9-]+$/i.test(sender.id??"")))
    throw Error("Expected one active invitation sender domain");
  const dns=await api(path+"/"+sender.id+"/dns/status");
  if(dns.status!=="ready"||dns.errors?.length)throw Error("Invitation sender DNS is not ready");
  return inviteFrom;
}
