// Writes and replays retain their narrower scope, independent of Portfolio visibility.
export const scope=` FROM projects p JOIN plan_ids i ON i.project=p.slug
  JOIN members m ON m.project=p.slug AND m.email=? AND m.enabled=1 AND m.role='owner'
  LEFT JOIN project_signin_links s ON s.project=p.slug AND s.email=m.email
  WHERE p.active=1 AND p.client='rudi-online'
  AND NOT EXISTS (SELECT 1 FROM workspace_client_plans c WHERE c.project=p.slug AND c.client_id IS NOT NULL)`;
