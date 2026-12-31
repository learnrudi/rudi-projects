# Retire and restore a hosted initiative

Use the owner Portfolio for the guided review. An initiative can leave
Current without completing its open tasks. Retiring an initiative preserves
its task history, Library, members, links and access. It does not revoke
permissions. The existing direct status operation remains available to
authorized integrations and does not perform the guided review.

## Hand off work

1. Identify the source and successor by ID. Check the owner, organization
   and schedule. For a consolidation, verify each destination task, its
   dependencies, human decisions and acceptance criteria before selecting
   **Transferred**. More than one task may map to the same destination.
   Preserve evidence and replace active references in other initiatives.
2. Clear incoming dependencies by reviewing the dependent plans. Finish or
   resolve open runs. Review external schedules, runbooks, agent placements,
   shared files, external links and saved directories with their owners.
   The Worker can check only records in this workspace. A checkbox records
   the operator's review. It grants no access and runs no external command.
3. Check the preview. Confirm the archive, find it under **Archived** and
   inspect the owner's Activity log. A stale revision, revoked membership,
   missing destination task, new incoming dependency or active run holds
   the save. Reload and reconcile a conflict. After an interrupted response,
   check the current status and log before retrying.
4. To restore, choose **Restore** from the archived row's status menu.
   Check the new status against current tasks. Review transferred work with
   its owners to prevent duplicate execution. Restore local navigation
   separately. Human approvals and schedules require their own review.

## Local instructions-only folders

Use the optional Python 3 helper after verifying the hosted archive and
obtaining approval for the exact local path. Run it in a trusted local
workspace. Inspect host references and other machines first. Leave Git
checkouts, records, agents, credentials and synchronized folders alone.
Review any active consumer before moving a directory. Use the saved host's
own controls to move its sidebar entry out of active navigation.

```sh
python3 -B scripts/retire-entry.py "$ENTRY" "$ID" "$YEAR" --successor "$NEXT_ID"
```

Use the original absolute directory path and four-digit archive year.
Omit the successor argument if none exists. Review the preview and original
checksum, then repeat with `--apply REVIEWED_DIGEST` from that exact preview.
The helper accepts only an owned physical directory containing one regular
AGENTS.md with the matching initiative ID. It moves that entry under
`_Archived/YEAR/`, preserves the original as AGENTS.original.md and installs
an archive notice. A physical folder with only a pointer in AGENTS.md
keeps the host’s old path usable while its chats still refer to it. Codex
rejects symlinked writable roots. The notice asks agents to keep the entry
read-only. Filesystem permissions remain unchanged on original instructions.
Review the pointer when the host no longer uses it. Do not remove it automatically.

For an approved restore, run the same preview with `--restore` after
checking hosted status. Repeat with `--restore --apply REVIEWED_DIGEST`
using the new preview. This replaces the matching pointer
with the original instructions and removes only the generated notice and
empty archive directory.
Check the checksum, chat access and host placement. If the path, marker,
ownership or contents have changed, keep both locations for manual review.

## Regression checks

Run `node --test cloudflare/checks/workspace-overview.mjs`,
`python3 -B test/workspace_overview.py` and `python3 -B test/retire_entry.py`.
The browser checks use a synthetic Worker in Chrome and touch WebKit.
