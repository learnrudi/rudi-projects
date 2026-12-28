import {workspaceUser} from "../invitations.mjs";
import {whileAvailable} from "../recovery-gate.mjs";
import {endpoint} from "./http.mjs";

// RUDI online only. Never read an original project, guest route or client database.
// Recompute visibility with the membership, tab choices and assignment identity from
// the same D1 statement as the saved plan. No cached grants or model-provided email.
const from=` FROM projects p JOIN plan_ids i ON i.project=p.slug
  JOIN members m ON m.project=p.slug AND m.email=? AND m.enabled=1
  LEFT JOIN project_tab_access a ON a.project=p.slug AND a.email=m.email
  LEFT JOIN original_tab_layouts l ON l.project=p.slug
  LEFT JOIN project_signin_links s ON s.project=p.slug AND s.email=m.email
  WHERE p.active=1 AND p.client='rudi-online' AND m.role IN ('owner','viewer','contributor')`;
const fields="SELECT i.plan_uuid AS id,m.role,a.tabs,l.layout AS originalLayout,";
const summary=`json_object('name',p.document->>'$.name','type',p.document->>'$.type',
  'month',p.document->>'$.month','endDate',p.document->>'$.endDate',
  'tabs',p.document->'$.tabs','capabilities',p.document->'$.capabilities') AS document`;

function authorized(db,email){
  return {name:"RUDI Workspace",synthetic:false,
    async list(offset,limit){
      const {results}=await db.prepare(fields+summary+from+" ORDER BY i.plan_id LIMIT ? OFFSET ?")
        .bind(email,limit+1,offset).all();
      return {rows:results.slice(0,limit),nextOffset:results.length>limit?offset+limit:null};
    },
    async get(id){
      return db.prepare(fields+"s.member AS linkedMember,p.document"+from+" AND i.plan_uuid=?")
        .bind(email,id).first();
    }};
}

// Kept out of the synthetic pilot bundle. Enabling this target requires a separate
// release and an Access audience dedicated to the hosted read-only application.
export default endpoint("mcp.workspace.learnrudi.com",
  (env,user)=>env.CLIENT==="rudi"&&env.WORKSPACE_DOMAIN==="learnrudi.com"&&
    !!env.WORKSPACE_OWNER&&!!env.WORKSPACE_AUD&&env.MCP_AUD!==env.WORKSPACE_AUD&&
    env.MCP_AUD!==env.ACCESS_AUD&&env.MCP_AUD!==env.SHARED_AUD&&workspaceUser(env,user),
  (env,user,run)=>whileAvailable(env,()=>run(authorized(env.DB,user.email))));
