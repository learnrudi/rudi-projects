# RUDI Workspace file tree

Use one existing private directory per workspace. An initiative is a Project, Campaign or Operation. The workspace owns IDs and dependencies across its three categories. Local folders are separate from browser drafts, cloud storage and registered folders.

## Client Workspace Standard v2

In an adopted client directory, point `--workspace-tree --direct --dir` at the existing **workspace/initiatives** directory. The layout below begins at that directory. Keep earlier roots where they are until explicitly adopted. The client root, its parent and business units are never search roots.

- `organization/` describes the company, objectives, strategy, brand, people, teams and business units. Reference stable unit IDs as attributes. Reorganizing a team does not move its initiatives.
- `relationship/` holds private engagement material. `apps/` and `managed-ai/` retain their own source, access and lifecycle.
- `workspace/programs/` groups initiatives by reference. `workspace/resources/` is for reusable material. Keep each initiative once in `projects/`, `campaigns/` or `operations/` below `workspace/initiatives/`.
- A local initiative has a single `initiative.rudi.json`. An operator-verified hosted project or campaign has a `hosted.json` reference and a README linking to the signed-in editor. The reference reserves its ID across categories. Local lists skip it and local writes cannot replace it. The CLI never follows the link. A conflict with a local plan requires review.
- Supporting documents, research, deliverables and activity remain private. Creating a directory or following a link does not upload files, enroll an MCP connection, copy a plan, grant access or move any historical material.

The operator writes `hosted.json` as one compact JSON line with a final newline. The fields, in order, are `version`, `client`, `slug`, `type`, `registration` and `url`. Only the verified operator may create the reference. A slug identifies a route within its registration. Operations that need a hosted plan UUID or an enrolled connection must resolve those independently. A pre-existing initiative folder with neither authority marker needs review, even when empty.

## Layout

```text
workspace/
├── projects/
│   └── library-redesign/
│       ├── initiative.rudi.json
│       ├── README.md
│       ├── documents/
│       ├── research/
│       ├── deliverables/
│       └── activity/
│           ├── handoffs/
│           ├── reviews/
│           └── evidence/
├── campaigns/
│   └── spring-outreach/
│       ├── initiative.rudi.json
│       ├── README.md
│       ├── documents/
│       ├── research/
│       ├── deliverables/
│       └── activity/
│           ├── handoffs/
│           ├── reviews/
│           └── evidence/
└── operations/
    └── weekly-support/
        ├── initiative.rudi.json
        ├── README.md
        ├── documents/
        ├── research/
        ├── deliverables/
        └── activity/
            ├── handoffs/
            ├── reviews/
            └── evidence/
```

| Initiative | Directory | Create with | Saved `plan.type` | Default manager |
| --- | --- | --- | --- | --- |
| Project | `projects/` | `project` | `project` | Project Manager |
| Campaign | `campaigns/` | `campaign` | `campaign` | Campaign Manager |
| Operation | `operations/` | `operation` or `role` | `role` | Operations Manager |

Use a stable lowercase ID such as `weekly-support` for each folder. The ID starts with a letter or digit and contains 1–64 ASCII lowercase letters, digits or hyphens. Use single hyphens between words. Keep the same ID in the JSON envelope's `edition` field. Change a display name through the editor without renaming the folder. An ID is unique across all three categories.

The plan, team, schedule, tasks, structured deliverables and Library are saved in **initiative.rudi.json**. Use the README for orientation, documents for source files, research for findings and deliverables for outputs. Activity holds handoffs, reviews and evidence. These supporting files are private working material. The app never scans them, imports them into the Library or publishes them automatically. Add approved items explicitly in Library. A folder alone grants no access.

## Try it with fictional data

Run from the application checkout with Node 24. The example uses a fresh temporary folder. An installed CLI that lists `--workspace-tree` in its help can replace `node scripts/projects.mjs` with `rudi-workspace`.

```sh
root="$(mktemp -d)"
node scripts/projects.mjs create '{"id":"library-redesign","type":"project","name":"Library redesign","month":"2027-01"}' --workspace-tree --direct --dir "$root"
node scripts/projects.mjs create '{"id":"spring-outreach","type":"campaign","name":"Spring outreach","month":"2027-01","capabilities":["deliverables","outreach"]}' --workspace-tree --direct --dir "$root"
node scripts/projects.mjs create '{"id":"weekly-support","type":"operation","name":"Weekly support","month":"2027-01"}' --workspace-tree --direct --dir "$root"
node scripts/projects.mjs list --workspace-tree --direct --dir "$root"
node scripts/projects.mjs read '{"id":"weekly-support"}' --workspace-tree --direct --dir "$root"
node scripts/projects.mjs serve weekly-support --workspace-tree --direct --dir "$root"
```

Open the printed loopback URL locally. Stop the editor with Ctrl+C. In another command, use the same root and flags for `report`, `portfolio`, `mcp` and every edit. Pass the latest revision, reopen after a conflict and verify the saved result. A report-only MCP session stays limited to its bound initiative. Creation takes a verified human supervisor when supplied. Otherwise supervision stays pending.

Only `create` builds a new initiative. It creates missing category directories and the full set of supporting folders, then writes the plan last. Listing, reading and opening a missing ID never create it. Inspect any interrupted creation before retrying. Never replace an existing directory, clear a lock or create a second plan to work around an error. Reopen the workspace if a parent changes. Stop on duplicate IDs, invalid types, links, missing records or an unsupported file.

## Existing workspaces

| Selected directory | Flags in addition to `--direct --dir <directory>` | Behavior |
| --- | --- | --- |
| Workspace containing the three categories | `--workspace-tree` | Create, list, read and update categorized initiatives |
| Original owner folder with `<id>/initiative.rudi.json` | `--initiative-tree` | Open existing one-level and flat plans with the original folder identity |
| Original folder with `<id>.rudi.json` | None | Use the existing flat workflow |

Choose one layout per call. Neither tree mode follows registrations, uses the default MCP profile or falls back to another directory. Keep the root fixed for dependencies. Opening one category as an independent workspace can change which prerequisites are available. Use the `rudi-workspace` CLI and `$rudi-workspace` skill. The `rudi-projects` executable, `projects_*` tools, `$rudi-workforce` shortcut, existing links and saved `role` type remain compatible. In the interface **Role** still describes a person's job or assignment.

Keep existing files where they are. This feature makes no automatic migration. A move across roots can break links, revisions, access checks and writer coordination. Before any separately approved migration, verify independent recovery, pause writers, check the folder identity and registrations, rehearse rollback and compare the reopened plan, team, dependencies, documents and revision in every consumer. Preserve `.rudi-workspace.json` and any permanent `<id>.rudi.json.lock/` reservations. The [earlier one-level migration procedure](k12-initiative-tree.md#guarded-migrations) applies only inside its original owner folder.

## File compatibility

Folder layout is independent of the JSON version. On save, the first matching row wins.

| Feature present | File format |
| --- | --- |
| Initiative connections | 5 |
| Library items linked to tasks | 4 |
| Cross-initiative prerequisites | 3 |
| Explicit finish date | 2 |
| None of the above | 1 |

Use writers supporting the chosen layout and every saved feature. Format 5 requires at least 0.9.19, task links at least 0.9.16. Verify the installed CLI advertises `--workspace-tree` before opening a categorized workspace. Never downgrade a record by editing its JSON version.
