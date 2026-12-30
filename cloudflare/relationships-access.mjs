import {baseWorkspace} from "./library-shares.mjs";

// Vocabulary for future policy checks. These names confer no access.
export const relationshipPermissionsV1=Object.freeze([
  "relationships.capabilities.read",
  "relationships.prospects.view",
  "relationships.prospects.manage",
  "relationships.sequences.manage",
  "relationships.outreach.approve", // Reserved for human approval.
  "relationships.sends.record",
  "relationships.followups.manage",
  "relationships.opportunities.manage",
  "relationships.permissions.manage"
]);

const organizationId=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

// The Worker supplies both the signed principal and the configured destination.
export function relationshipOwner(env,actor,scope){
  if(!actor?.email||!actor.sub||!scope||env.sample)return;
  if(scope.organization==="rudi"){
    if(!baseWorkspace(env)||scope.client!=="rudi-online"||
      (env.ORGANIZATION&&env.ORGANIZATION!=="rudi")||actor.email!==env.WORKSPACE_OWNER)return;
    return {sql:`EXISTS (SELECT 1 FROM organization_accounts
      WHERE organization='rudi' AND email=? AND enabled=1)`,values:[actor.email]};
  }
  if(typeof scope.organization!=="string"||!organizationId.test(scope.organization)||
    !scope.client||env.ORGANIZATION!==scope.organization||env.CLIENT!==scope.client||!env.ACCESS_ISSUER)return;
  return {sql:`EXISTS (SELECT 1 FROM workspace_owners
    WHERE organization=? AND issuer=? AND subject=? AND email=? AND enabled=1)`,
    values:[scope.organization,env.ACCESS_ISSUER,actor.sub,actor.email]};
}

const identityObject="SELECT 1 FROM sqlite_schema WHERE name='client_workspace_identity' COLLATE NOCASE";

// Dedicated databases must still hold their registered identity at the point
// of use. The RUDI base partition has no dedicated client identity.
export function relationshipStore({organization,client}){
  if(organization==="rudi")return {sql:`NOT EXISTS (${identityObject})`,values:[]};
  return {sql:`EXISTS (${identityObject} AND type='table')
    AND (SELECT count(*) FROM client_workspace_identity)=1
    AND EXISTS (SELECT 1 FROM client_workspace_identity WHERE singleton=1 AND organization=? AND client=?)`,
    values:[organization,client]};
}

export function relationshipFixtureScope(actor,scope,owner,store){
  // Old campaigns without explicit layout or capabilities use visible Prospects.
  return {sql:`SELECT p.slug FROM projects p
    JOIN members m ON m.project=p.slug AND m.email=? AND m.role='owner' AND m.enabled=1
    JOIN relationship_settings s ON s.organization=? AND s.singleton=1 AND s.enabled=1
    WHERE p.slug=? AND p.client=? AND p.active=1 AND p.document->>'$.type'='campaign'
      AND (p.document->>'$.capabilities' IS NULL OR EXISTS (
        SELECT 1 FROM json_each(p.document,'$.capabilities') WHERE type='text' AND value='outreach'))
      AND (p.document->>'$.tabs' IS NULL OR EXISTS (
        SELECT 1 FROM json_each(p.document,'$.tabs') t WHERE t.type='object'
          AND p.document ->> (t.fullkey||'.id')='prospects'
          AND p.document -> (t.fullkey||'.visible')='true'))
      AND ${owner.sql} AND ${store.sql}`,
    values:[actor.email,scope.organization,scope.project,scope.client,...owner.values,...store.values]};
}
