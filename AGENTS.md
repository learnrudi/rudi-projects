# RUDI Workspace development

Start with [architecture](docs/architecture.md) and the [release checks](docs/release-checks.md).
Keep the public name **RUDI Workspace**. Use `rudi-workspace` for the CLI
and primary skill, `rudi-projects` for the stack slug and existing scripts, `initiatives_*` for initiative actions, `projects_*` for compatibility, `rudi-workforce` as the shortcut
and `role` for stored Operations. Use `scripts/product-brand.json` for brand settings.

- For UI changes, previews and reviews, read the [design guidelines](docs/design-system.md)
  first. Reuse the existing controls, tables and responsive layouts. Explain
  where an existing pattern falls short before adding a new one.
- Change shared initiative edits in `src/initiative-actions.mjs`, local storage in `src/workspace.mjs` and the tool schemas in
  `src/mcp.mjs`. Keep CLI and MCP validation, revision checks and local folder
  boundaries identical. Keep report-only sessions limited to their bound report.
- Test with synthetic plans. Check the original workspace and ownership before
  any authorized record lookup. A review, profile or assignment grants no new access.
- Keep hosted authorization in Cloudflare Workers. Check current membership and
  tab permissions. Never infer hosted authority from a local plan or AI label.
- Update the manifest, generated reference, relevant guides, regression tests
  and registry package together. Rebuild standalone HTML from its sources.
  Verify the app and registry revisions independently.
- Preserve other work. Publish, change live data, deploy or restart services
  only within explicit authorization. Keep private records, accounts and local
  paths out of source and generated examples.
