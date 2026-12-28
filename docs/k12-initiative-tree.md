# K–12 single-file rehearsal

This is the original one-level compatibility test. Use the [workspace tree](workspace-tree.md) for new categorized Projects, Campaigns and Operations. The commands below exercise existing one-level records only.

Use Node 24 from this checkout. The demo creates a new private OS temporary directory and serves the existing editor on loopback. The first line is the owner directory and the second is the private editor URL. Stop the foreground server with Ctrl+C. Restarting the demo creates a different sample.

```sh
node scripts/k12-tree-pilot.mjs --serve
```

The sample has 48 fictional tasks across eight sections, seven decision milestones, ten team profiles, nine deliverables and one embedded Library file. No district or survey data, live plan, user profile, registered project or agent session is used.

```text
<temporary owner folder>/
└── k12-ai-readiness/
    ├── initiative.rudi.json
    ├── README.md
    ├── documents/
    ├── research/
    ├── deliverables/
    └── activity/
        ├── handoffs/
        ├── reviews/
        └── evidence/
            └── example.txt
```

The directory name and JSON `edition` must match. The sample uses the existing version 2 plan. The sibling directories illustrate where work can live. Their contents stay private and are never imported into the Library or published automatically.

## Inspect or reopen one example

The following commands use one fresh temporary example. Supply its owner folder to every caller. To reopen an earlier example, use its printed folder in place of the first command.

```sh
root="$(node scripts/k12-tree-pilot.mjs)"
node scripts/projects.mjs list --initiative-tree --direct --dir "$root"
node scripts/projects.mjs report '{"id":"k12-ai-readiness"}' --initiative-tree --direct --dir "$root"
node scripts/projects.mjs serve k12-ai-readiness --initiative-tree --direct --dir "$root"
```

The same flags work with the local `mcp` command. Use only the disposable directory for these exercises. The pilot works on existing records and refuses creation. Without the flag, the normal loader continues to use flat files and refuses saves that would shadow a nested record. Keep old editors and writers away from nested directories.

1. Open the same editor URL in two tabs. In Tasks, change the notes on **Outline**. Save, reload and open the item from Gantt. The new notes should appear.
2. Use the stale tab to save a different note. Expect a conflict. Reopen the latest record and verify the first edit remains.
3. Check that the one JSON file is still nested, the evidence file is unchanged and no flat plan appeared.

## Automated checks

```sh
node --test test/initiative-tree.test.mjs
python3 -B test/initiative_tree.py
```

The Chrome test uses the repository's Playwright setup. It compares the complete saved object at desktop and phone widths. The Node suite moves only its own fictional file between flat and nested locations, checks the original ID and revision, edits it, moves the current bytes back and verifies the ordinary reader sees the latest update. It also exercises mixed plans, prerequisites, locks, duplicate IDs, missing files, redirects through links, directory replacement and data the writer cannot preserve.

## Guarded migrations

For a separately approved move, verify an independent restore and the exact current bytes first. Use Workspace 0.9.13 or later for guarded saves and a version compatible with every saved field. Keep the original marker bytes, including the legacy product name. While all writers are idle, reserve the old exclusive-create path by creating a new directory `<id>.rudi.json.lock/` in the owner folder. Stop if that path or `<id>.rudi.json.tree.lock` already exists. Put the exact UTF-8 `guardText` from `src/initiative-tree.mjs` in its `README.md`. Keep this directory permanently. It contains no plan data. Old writers that require the flat lock cannot create a second plan.

Recheck the revision, move the unchanged file into the ID folder without replacing anything and reopen with the tree flags. Guarded saves and prerequisite checks use the transient sibling `<id>.rudi.json.tree.lock`. Unguarded rehearsals keep their original lock. Never clear a reservation as a stale lock. A rollback requires all writers stopped, exclusive ownership of the active lock, a verified copy of the latest nested bytes and an absent flat destination. Move those bytes back first, then retire the reservation and reopen. Never restore an older copy over later work.

## Before any live migration

- Coordinate the Workspace loader, distributed stack, organization locator and K–12 enrollment and capture checks. Keep the current pilot binding in place until the replacement verifies the same approved organization, initiative, manager, supervisor and enrolled worktrees.
- This experiment keeps the existing JSON schema and frontend. Design a versioned transition before adding leadership, workspace or activity fields. The pilot rejects records it cannot round-trip, including noncanonical older files. Confirm compatibility for every writer on both Macs.
- Rehearse share loss, concurrent writers on different machines, recovery and rollback in an isolated environment. Preserve links, access and folder identity. Verify one result from each supported caller and compare all records against an independently restorable baseline.
- A live change requires separate approval. No migration command is included.
