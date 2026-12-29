// Content writes and replays retain their narrower scope, independent of portfolio visibility.
const owned=` FROM projects p JOIN plan_ids i ON i.project=p.slug
  JOIN members m ON m.project=p.slug AND m.email=? AND m.enabled=1 AND m.role='owner'
  LEFT JOIN project_signin_links s ON s.project=p.slug AND s.email=m.email
  WHERE p.active=1`;
export const scope=owned+` AND p.client='rudi-online'
  AND NOT EXISTS (SELECT 1 FROM workspace_client_plans c WHERE c.project=p.slug AND c.client_id IS NOT NULL)`;

// Portfolio metadata belongs to the RUDI owner even for originals and filed
// plans. Match validPortfolioSlug in SQL on lookup, receipt and atomic save.
export const portfolioOwner=owned+` AND (
  (p.client='rudi' AND length(p.slug) BETWEEN 2 AND 80 AND p.slug GLOB '[a-z0-9]*[a-z0-9]'
    AND p.slug NOT GLOB '*[^a-z0-9-]*')
  OR (p.client='rudi-online' AND length(p.slug)=66 AND substr(p.slug,1,2)='w-'
    AND substr(p.slug,3) NOT GLOB '*[^a-f0-9]*'))`;

export function metadataOnly(name,args){
  if(name!=="initiatives_update")return false;
  const allowed=args.status!==undefined?["status"]:
    args.businessUnitId!==undefined?["businessUnitId","businessUnitRevision","businessUnitAssignmentRevision"]:[];
  return allowed.length>0&&Object.keys(args).every(k=>k==="id"||k==="revision"||allowed.includes(k));
}
