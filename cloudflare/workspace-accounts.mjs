import {individualEmail} from "./project-email.mjs";

// Authentication still verifies the original Access audience. Membership
// never implies ownership, a project grant, a tab or an invitation acceptance.
export async function organizationAccess(db,email){
  const row=await db.prepare(`SELECT
    (SELECT enabled FROM organization_accounts WHERE organization='rudi' AND email=?1) AS enabled,
    EXISTS(SELECT 1 FROM members m JOIN projects p ON m.project=p.slug
      WHERE m.email=?1 AND m.enabled=1 AND p.client IN ('rudi','rudi-online')) AS granted`)
    .bind(email).first();
  // A first sign-in may still reach the empty workspace or accept an invitation.
  // The membership trigger enrolls the account in the grant transaction.
  return row.enabled===1||row.enabled===null&&!row.granted;
}

export const guestGrant=`a.tabs IS NOT NULL AND m.role IN ('viewer','contributor')
  AND EXISTS (SELECT 1 FROM workspace_invites i WHERE i.project=p.slug AND i.email=m.email
    AND i.state='accepted' AND i.role=m.role)`;

// Called only for the authenticated base owner. A saved address contributes
// no Access policy, invitation, initiative membership or profile link.
export async function organizationSignins(env,input){
  if(input.action==="organizationSignins"){
    const {results}=await env.DB.prepare(`SELECT email,enabled FROM organization_accounts
      WHERE organization='rudi' ORDER BY email`).all();
    return {status:200,data:results};
  }
  const email=typeof input.email==="string"?input.email.trim().toLowerCase():"";
  if(!individualEmail(email)||email===env.WEB_OWNER_ALTERNATE||
     Object.keys(input).some(key=>!["action","email"].includes(key)))return {status:400};
  const row=await env.DB.prepare(`INSERT INTO organization_accounts(organization,email)
    VALUES('rudi',?) ON CONFLICT(organization,email) DO NOTHING RETURNING id`).bind(email).first();
  return row?{status:200,data:row}:{status:409};
}
