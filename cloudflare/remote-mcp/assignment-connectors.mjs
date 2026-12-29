import {scope} from "./owner-scope.mjs";
import {requireSetup} from "./workforce-review.mjs";
import {availableTabs} from "../permissions.mjs";

// Legacy Team values are free text. Return short product labels only.
// Never split URLs, opaque values or credential-like text into displayable parts.
function labelList(raw){
  const labels=new Map();
  let withheld=0,connectorCount=0;
  for(const value of raw?.split(/[·,;\n]/)??[]){
    const text=value.normalize("NFKC").trim().replace(/ +/g," ");
    if(!text)continue;
    connectorCount++;
    if(!/^[\p{L}][\p{L}\p{N} .+#&()_-]{0,79}$/u.test(text)||
      /[a-z0-9_-]{24,}|[0-9]{7}|(?:secret|token|password|bearer|credential|private.key|api.key)|^(?:sk|ghp|xox.|AKIA)[_-]/i.test(text)){
      withheld++;
      continue;
    }
    if(!labels.has(text.toLowerCase()))labels.set(text.toLowerCase(),text);
  }
  return {connectors:[...labels.values()],connectorCount,withheld,duplicates:connectorCount-withheld-labels.size};
}

// Both IDs are intentional. The general directory and single-profile
// lookup stay count-only for assignments. An exact pair cannot reveal
// other Teams, assignment context, permissions or provider configuration.
export async function assignmentConnectors(ctx,{id,profileId,offset=0}){
  const row=await ctx.db.prepare(QUERY).bind(ctx.email,id,profileId).first();
  requireSetup(row&&availableTabs(JSON.parse(row.layout)).includes("team"),"Agent assignment unavailable.");
  const shared=JSON.parse(row.shared??"[]");
  const item={id,profileId,revision:row.revision,initiative:row.initiative,member:row.member,
    assignment:labelList(row.labels),shared:labelList(shared.join(" · ")),providerAccessVerified:false};
  return {items:offset?[]:[item],offset,total:1,nextOffset:null};
}

const QUERY=`WITH selected AS (
  SELECT p.slug,p.revision,p.document,m.email ${scope} AND i.plan_uuid=?
)
SELECT p.revision,p.document->>'$.name' AS initiative,
  json_object('type',p.document->>'$.type','tabs',p.document->'$.tabs','capabilities',p.document->'$.capabilities') AS layout,
  w.member,t.value->>'$.connectors' AS labels,c.connectors AS shared
FROM selected p JOIN workforce_members w ON w.project=p.slug AND w.owner=p.email AND w.kind='agent'
  JOIN workforce_profiles d ON d.id=w.profile_id AND d.owner=w.owner AND d.kind=w.kind
  JOIN json_each(p.document,'$.team') t ON t.value->>'$.name'=w.member AND t.value->>'$.type'=w.kind
  LEFT JOIN workforce_capabilities c ON c.owner=d.owner AND c.profile_id=d.id
WHERE d.id=?`;
