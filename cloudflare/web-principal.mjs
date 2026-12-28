// Call only after Access signature, expiry, issuer, audience and host checks.
// The canonical address selects existing memberships. Keep the signed subject
// for activity and edits. Public, reviewer, guest and MCP paths never opt in.
export function webPrincipal(env,actor,audience){
  const owner=env.WORKSPACE_OWNER,alternate=env.WEB_OWNER_ALTERNATE;
  if(!alternate||actor.email!==alternate||!actor.sub||!owner||owner===alternate)return actor;
  if(!audience||[env.SHARED_AUD,env.PORTAL_GUEST_AUD,env.VIEW_AUD].includes(audience))return actor;
  if(audience!==env.ACCESS_AUD&&audience!==env.WORKSPACE_AUD)return actor;
  return {...actor,email:owner};
}
