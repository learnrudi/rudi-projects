import {signature} from "./client-access.mjs";
import {query} from "./provision.mjs";
import {requireVersion} from "./release-version.mjs";
import {portalSchema,missingSchema} from "./portal-directory-release.mjs";

const schema=portalSchema("portal-memberships.sql");
const loginColumns="id,client,email,audience,enabled,revision,approved_by,approved_at";
const grantColumns="project,viewer_id,email,member,snapshot,version,approved_by,approved_at";
const pack=(columns,sql)=>`(SELECT json_group_array(json_array(${columns})) FROM (${sql}))`;
const grants=table=>pack(grantColumns,"SELECT * FROM "+table+" ORDER BY project,viewer_id");
const accounts=pack(loginColumns,"SELECT * FROM portal_memberships ORDER BY id");
const original=pack(loginColumns,`SELECT 0 AS id,? AS client,? AS email,'owner' AS audience,1 AS enabled,
  1 AS revision,NULL AS approved_by,NULL AS approved_at
  UNION ALL SELECT v.id,p.client,v.email,CASE WHEN a.viewer_id IS NULL THEN 'viewer' ELSE 'guest' END,
    1,v.revision,a.approved_by,a.approved_at FROM viewer_access v JOIN projects p ON p.slug=v.project
    LEFT JOIN portal_approvals a ON a.viewer_id=v.id WHERE p.client=? AND v.project=? ORDER BY id`);
// Pin the original grants as well as the identities. No raw login, grant or
// profile payload is written to a file, embedded in the release or logged.
const primary=pack("id,email,tabs,revision,member,changed_by,changed_at","SELECT * FROM viewer_access ORDER BY id");
const legacy=grants("portal_initiative_access"),current=grants("portal_member_grants");

export async function membershipPlan(entry){
  const {client,slug}=entry.target,{email,api}=entry.operator;
  const run=(sql,params=[])=>query(api,entry.receipt.db,sql,params);
  const missing=await missingSchema(run,schema);
  const rows=missing.some(s=>s.name==="portal_organizations")?[]:await run("SELECT * FROM portal_organizations");
  const active=rows.length>0;
  if(active&&(rows.length!==1||rows[0].client!==client||rows[0].owner!==email||missing.length))
    throw Error("Review organization enrollment");
  const params=[client,email,client,slug];
  const [state]=await run(`SELECT ${active?accounts:original} AS logins,${active?current:legacy} AS grants,
    ${primary} AS primary_grants`,active?[]:params);
  const logins=JSON.parse(state.logins),links=JSON.parse(state.grants);
  if(logins[0]?.[2]!==email||logins[0][3]!=="owner"||logins[0][4]!==1||
    logins.some(r=>r[1]!==client||r[3]==="guest"&&(!r[6]||!r[7]))||
    !active&&logins.length!==JSON.parse(state.primary_grants).length+1||
    links.some(g=>!logins.some(r=>r[0]===g[1]&&r[2]===g[2]&&r[3]!=="owner")))
    throw Error("Review organization sign-ins");
  const count=audience=>logins.filter(r=>r[3]===audience).length;
  const report={status:active?"current":"planned",owners:count("owner"),viewers:count("viewer"),
    guests:count("guest"),grants:links.length,inventory:signature(state)};
  return {proof:signature([schema,missing,rows,report]),report,async migrate(live){
    if(active)return;
    await requireVersion(live,live.previous);
    for(const {sql} of missing)await run(sql);
    if((await missingSchema(run,schema)).length)throw Error("Incomplete membership schema");
    await requireVersion(live,live.previous);
    // The trigger copies all accounts and moves the independent grants in the
    // same D1 statement that enables org reads. No half-enrolled state.
    await run(`INSERT INTO portal_organizations(client,owner,enrolled_at)
      SELECT ?,?,? WHERE ${original}=? AND ${legacy}=? AND ${primary}=?
        AND NOT EXISTS(SELECT 1 FROM portal_organizations)
        AND NOT EXISTS(SELECT 1 FROM portal_memberships)
        AND NOT EXISTS(SELECT 1 FROM portal_member_grants)
        AND NOT EXISTS(SELECT 1 FROM members WHERE email<>? OR enabled<>1 OR role<>'owner')`,
      [client,email,new Date().toISOString(),...params,state.logins,state.grants,state.primary_grants,email]);
    const saved=await membershipPlan(live);
    if(saved.report.status!=="current"||saved.report.inventory!==report.inventory)
      throw Error("Organization membership changed during migration");
  }};
}
