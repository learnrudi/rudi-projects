# Workspace change and release checks

The app owns the portable model, editor and CLI/MCP contract. The
[registry package](https://github.com/learnrudi/registry/tree/main/catalog/stacks/rudi-projects)
distributes the local stack. Keep schema changes and package updates in the
same release review. The application and catalog have independent Git histories.

For interface changes, compare the affected screens with the
[design guidelines](design-system.md) and include the interaction and
viewport checks in the review. For shared work views, run
`python3 -B test/work_views.py` on the rebuilt editor. Compare the distance
from the tabs to the first content row in Gantt, Tasks, Calendar, Library
and Deliverables at desktop, tablet and phone widths. Verify that Month and
Week use the full width. Open a populated and an empty day, check the
selected date on new tasks and meetings, and verify return focus, unsaved
draft protection and read-only access. After Escape returns focus to a
date, click a task title and the overflow button on that date. Confirm the
title opens the task and the overflow button opens the full day list.
Run `python3 -B test/task_review.py` and check the bottom action row on short
tasks, long subtasks and open Comments. Verify that every button remains
reachable while scrolling and that the last field can scroll above the row.

Run `python3 -B test/initiative_settings.py` in Chrome and WebKit. Check
return focus, browser Back, Escape, canceled discards, failed validation,
the Branding preview and direct shortcuts. Reload immediately after saving
and verify the saved change. Repeated visits should reuse one history entry. Verify that the Activity log hint
appears only for hosted owners with the log enabled.

Run `python3 -B test/tabs.py` for all three initiative types. Verify that
Overview and Team can move or hide, Open first follows visible tabs, an empty
navigation is rejected and personal choices leave shared records intact.
Check fresh opens, direct links, unavailable storage and restricted previews.

Run `python3 -B test/initiative_permissions.py` for two independent Manager
assignments, scoped permission changes, Calendar and Board opening views,
a Gantt-only Viewer, Contributor edits, stale changes and revocation. Run
`python3 -B test/local_workspace.py` for the isolated staging previews.

## Independent review

Before introducing real customer data, follow the [independent review brief](independent-review.md)
and run `node cloudflare/review-baseline.mjs` with the locked Worker dependencies.
Keep the synthetic report separate from the reviewer's findings and the owner's release decision.

## D1 upgrade checks

Follow the [migration rehearsal](d1-migrations.md#rehearse-locally). Verify
one fresh store and two different installed versions. Stop between steps,
review the new state, retry once, and check the other store, access grants,
audit history and file bytes. Confirm a previous Worker can still save and
that a restore across version boundaries is refused.

For the RUDI base, rehearse the [supervised migration](rudi-upgrade.md) and
[private custody checks](recovery-custody.md). Include the interrupted
upgrade, lost writer hold, missing receipt and repeat verification cases.

## Save recovery and diagnostics

Run `python3 -B test/save_recovery.py` against the loopback Worker and
`node --test cloudflare/checks/save-recovery.mjs cloudflare/checks/diagnostics.mjs`.
Check the [private reference and alert procedure](../CLOUDFLARE.md#investigate-a-failed-save)
on the approved target separately from local simulation.

Run the [local monitoring integration](monitoring-readiness.md) with the four
compiled Workers. Verify the captured alert and recovery for each service,
including a slow request, a restart and expiry. Run the [signed capture
rehearsal](staging-alert-drill.md) locally. Verify a no-mail package, an
atomic six-event import, simulated delivery, replay suppression and rollback.
Record hosted delivery and
private retention separately after approval.

## Hosted web builds

For changes to organization storage, run the [Relationships upgrade and prior
Worker checks](relationships-foundation.md#rehearse-an-upgrade) and the
[second-operator rehearsal](relationships-rehearsal.md). Verify the active
Worker bytes, matching D1 history, restored file hashes, withdrawn grants and
unchanged peer. Keep migration and feature activation separate from release
of the Worker.

Follow [localhost, automatic staging and production approval](web-staging.md).
A merge starts verification. A passing main build can update the isolated
web staging host. Releasing that exact build to production requires a
separate decision. Keep the owner MCP, portals and registry on their own
release paths.

## Before integration

1. Check the app and registry worktrees for concurrent changes. Update the
   contract, both manifests, package version and affected skills. Match each
   CLI action to its preferred MCP name and its `projects_*` alias. Verify
   identical validation, error behavior and read-only hints. The restricted
   report-only session must expose only `projects_report`.
2. Run `node src/tool-reference.mjs --write` in the app and in the registry’s
   `catalog/stacks/rudi-projects` folder. Review the rendered change. The
   command without flags checks the existing reference.
3. In the app with Node 24, run `node --test`, `node scripts/configure-brand.mjs --check`
   and `node scripts/package.mjs`. Review any generated HTML differences.
   Run `npm test --prefix cloudflare` and `npm run build --prefix cloudflare`
   with the locked dependencies. Run the relevant browser checks from the
   [development guide](../README.md#development) for affected journeys.
4. In the registry, run `npm test --prefix catalog/stacks/rudi-projects`
   and `python3 -B tests/test_initiative_manager.py`. Follow the registry
   AGENTS.md gates, including index generation and consistency checks.
   From the app run `node scripts/check-workspace-stack.mjs <registry-checkout>`
   after index generation. This compares code, tool metadata, docs and versions.
   For a draft before index sync, run the check with `--compiled` after
   `npm run build` in the registry. Make sure new catalog files are visible to
   `git ls-files` before compiling. Repeat without the flag for release.
5. Check fresh and stale writes, report-only isolation, saved file versions,
   unknown IDs, duplicate links, owner scope and preservation of unrelated fields.
   Use disposable examples. Run the engineering debt scan on every changed JS file.

## Agent activity

Use the [activity pilot runbook](agent-activity.md) for isolated enrollment,
delivery, approval and rollback checks. Keep device and review identities
separate. Verify the release fingerprint against the independently reviewed
Owner bundle before any rollout.

## Remote MCP and progress checks

For the collaborative campaign route run
`node --test cloudflare/checks/remote-mcp-outreach.mjs` with the existing
Owner and release checks. Verify reader and writer isolation, no change to
portal grants, visible tabs, current owner, immutable IDs, recovery blocks,
reviewed Worker digest, stage history, retries and the editor's encoded
revision. Check both transition baselines independently before release.
Only the approved campaign can use the hosted outreach actions. The local
stack and registry contracts stay unchanged.

Run these checks from the app root with the locked Cloudflare dependencies.
The Worker fixture uses local synthetic records.

```sh
python3 -IB tools/codex-progress/test_adapter.py
node --test cloudflare/checks/remote-mcp*.mjs cloudflare/checks/codex-progress.mjs cloudflare/checks/workspace-channels.mjs
python3 -B test/codex_progress.py
python3 -B test/mcp_identity.py
```

Confirm that a checkpoint leaves the hosted revision unchanged, a real edit
changes it, and replaying either request produces no second change. Check that
revoked membership blocks both paths. A reporting source needs a separate
grant to edit status. The foreground relay only reports progress.

For identity changes, verify primary and alternate sign-ins, revocation,
identical IDs in separate stores, denied portal writes, and mobile and desktop
linking. Keep portal enrollment and live verification separately scoped.

Run the hosted Workforce management fixture with
`node --test cloudflare/checks/remote-mcp-resources.mjs`. Verify the scoped
migration plan, reviewed bundle and retained build before updating the Owner
Worker. Confirm the catalog, a supervised recommendation, deny-by-default
access check and unchanged Team on production. Use synthetic data for apply,
withdrawal, rollback and merge cases. Keep real provider actions separate.

For an owner MCP release, check the retained version and candidate digest,
then exercise the [guarded update and recovery procedure](remote-mcp.md#save-and-verify).
In an approved private sample, verify profile creation and editing, direct
and shared assignments, reassignment, clearing and completion in both clients.
Check task IDs and revisions against both named inboxes. Preserve sign-in
links, manager setup, existing tasks and access.

Verify the [owner MCP service](remote-mcp.md) and the
[Codex connection](../tools/codex-progress/README.md) separately. Publishing
the base app does not pair a plan or grant a reporting source.

For a Team directory release, run `cloudflare/checks/remote-mcp-profile-merge.mjs`
with the other Worker checks. Exercise existing and distinct profiles on
import, archive filtering in `test/workspace_directory.py`, retry, rollback,
sign-in conflicts, stale reviews and membership revocation. After deployment,
compare exact placement counts with the connected owner and the Team screen.
Inspect merge previews only until the owner confirms exact matches.

For an Owner portfolio release, run the synthetic original and client-label cases
in `cloudflare/checks/remote-mcp{,-units}.mjs`. Compare owner assignment counts
with Settings, including paused and archived assignments. Check previews for
both metadata actions, stale revisions, denied mixed edits and revoked access.
After release, verify both action flags, preview without saving and read back
the same revisions in the connected client.

Run `python3 -B test/operation_mcp.py` against the application. Repeat with
the registry stack’s `src/projects.mjs` path as its argument to exercise the
packaged stdio server and CLI. The property records in this check are synthetic.
Run `python3 -B test/operation_workflows.py` on the built editor and isolated
Worker. Check desktop, tablet, split view and phone. Exercise five inputs,
a competing claim, interrupted work, human review, replay, revoked membership
and R2 recovery. Confirm that a Project, Campaign and report-only MCP session
cannot start a run. Recheck the connected client tool inventory after release.

For the [dedicated Operations view](architecture.md#customer-operations-in-the-browser),
run `node --test cloudflare/checks/customer-operations.mjs` and
`python3 -B test/customer_operations.py`. Verify the two synthetic stores
with overlapping IDs, browser and Owner MCP retries, human decisions,
revocation during a write, recovery holds and phone and desktop reopening.
Check explicit enrollment and Access audiences separately before any
customer activation. When reviewing an integration with activity tracking,
run the customer suite with the activity schema and real Owner tools present.
Check that the same sign-in can log and preview an outcome only in RUDI,
including when the customer uses the same initiative ID and revision.
Verify both customer stores remain isolated after a grant is withdrawn.

Run `node --test cloudflare/checks/remote-mcp-workforce.mjs` and
`python3 -B test/workforce_setup.py` for synthetic owner isolation, stale
versions, interrupted transactions, scope changes, active runs, shared Team
identities and reopening the receipt links in the web app. Repeat from
Codex to Claude and in reverse on an approved, provisioned sample before
claiming client adoption. SDK fixture names alone cannot verify installed hosts.

### Check the 0.9.54 Owner recovery operator

Run `node --test cloudflare/checks/owner-recovery.mjs cloudflare/checks/remote-mcp-release.mjs cloudflare/checks/retained-release.mjs`.
These tests use the real candidate bundle, synthetic retained bytes and a
simulated provider. Check fresh promotion, interrupted upload and explicit
resume, automatic and manual recovery, drift during inspection and refusal
to replay. Verify both modules by version even when the latest upload
differs from the active version. Independently rehearse with the exact
retained artifact before any [approved transition](remote-mcp.md#customer-operations-release-boundary-for-0954).
Leave customer activation on hold.

### Verify the Owner tool fields

Follow the [host verification guide](remote-mcp.md#check-the-loaded-tools-in-codex-and-claude-code).
Run `node --test cloudflare/checks/remote-mcp-management.mjs` for the
synthetic two-client check. Separately record the actual fields loaded in
Codex and Claude, successful calls, failures and cross-host readback.
A fresh server version in the response does not prove a host refreshed its
tool schema.

For 0.9.36, run `node --test cloudflare/checks/remote-mcp-task-parity.mjs`.
Use disposable records in both installed clients. Preview a section, save it,
create an estimate and a milestone, add and inspect an external prerequisite,
and compare the detailed report with the other client's readback. Verify
stale edits, access loss and cycles fail safely. Compare with the browser
journeys in `test/interactive.py` and `test/prerequisites.py`.

### Verify RUDI campaign actions in 0.9.51

Run `node --test cloudflare/checks/remote-mcp-{owner-campaign,outreach,management}.mjs`
and the full Worker suite. Check 55 tool names, 38 management field groups,
the nested prospect and sequence inputs and all stage options. Compare the
34 preferred local names with the hosted inventory. Use disposable data in
both installed clients. Preview and save a prospect, a linked draft and a
pipeline move, then use both clients to check records, counts and revisions
in both directions. Compare Analytics with the local calculation. Exercise
hidden tabs, disabled capabilities, revoked ownership, failed receipts,
stale changes and safe retries. Keep the separately enrolled campaign limited
to its approved views. Leave delivery, scheduling and production data alone.

Before a subsequent release, reconcile the version and the current retained
build. Verify existing reader and writer bindings, including any campaign
enrollment, against the new release and rollback plans. A version string
alone cannot distinguish the earlier campaign-only contract.

### Verify Owner assignment changes in 0.9.39

Run `cloudflare/checks/remote-mcp-assignment.mjs` with the Worker suite.
Compare two assignments on one profile and separate shared labels. Confirm
that unrelated profile queries, withdrawn access and portal lookups reveal
no assignment detail. Preview a supervised specialist rename, check the ID
and task count, and verify conflict, policy, rollback and replay behavior.
Use synthetic data for writes unless the owner approved the live operation.
Check the live version, labels, profile ID, inbox and Team after delivery.

### Verify Owner content edits in 0.9.38

Run `node --test cloudflare/checks/remote-mcp-content.mjs` with the locked
Worker dependencies. In separate disposable projects, have both installed
hosts discover 48 tools, preview and save a Library reference, link the item
to a task, create a deliverable, save an Overview link, update connection
labels and update a supervised agent's private fields. Check both clients'
own and opposite records by ID and revision. Verify preview immutability,
stale revisions, retry receipts, member revocation, hidden tabs, metadata
redaction and preserved file digests. Use no production records or runs.

## Viewer layout checks

Run the portal, initiative and permissions Worker checks and the browser journeys in test/portal_workspace.py, test/online_workspace.py and test/work_views.py. Check old five-tab grants, independent Board and Calendar grants, combined Tasks and Board, hidden links, approved documents and denied writes. Compare owner previews with the corresponding viewer. Review the static demo and both company pages separately.

## Initiative versions

Run `node --test cloudflare/checks/initiative-versions.mjs cloudflare/checks/remote-mcp-versions.mjs` and
`python3 -B test/initiative_versions.py`. Use synthetic Projects, Campaigns and
Operations. Check the history icon and sidebar, one current row, named filtering,
a routine edit, saved-to-saved switching, subtasks and dependencies. Verify private
copies, reversible Trash, a comparison, cancellation and a confirmed restore
without redundant checkpoints. Verify automatic baselines, grouped section
edits, direct section saves, quiet routine edits and a failed snapshot or
receipt. Exercise proposal preview, approval with edits, decline, stale
review and duplicate retries. Check direct links after permission loss. Verify historical
pages contain only saved scope and cannot write. Confirm the independent Owner
Worker reports the live revision and latest version, rejects stale guarded
writes and accepts an exact retry once. Preserve retired work and current
priorities when reviewing an earlier scope. Verify that a competing edit,
revoked access, a missing migration and a failed activity receipt leave no
partial restore. Rerun the [D1 migration checks](d1-migrations.md) and the full
Worker suite. Confirm the prior release can still edit the unchanged plan
format before an approved rollout. A private roadmap baseline and any subsequent
realignment need their own review.

## Delivery evidence

Record the accepted commit for each repository and the exact installed versions
on each authorized machine separately. Check `rudi-workspace --help initiatives create`, `rudi-workspace --help documents`
and the host’s MCP tool list after installation. Confirm the current plan finder
recognizes formats 1 through 6, 8 and 10 and that it rejects unknown and demo-only formats. Confirm the
four operator skills and any host-specific wrappers separately. For a host
finder limited to formats 1–5, review the [format 6 compatibility patch](../tools/plan-finder-format-6.patch)
against that host's `locate.py` before installation. Verify a synthetic
Operation with workflows and runs, an incompatible type and an unknown version.
For a finder supporting format 6, review the [task sources patch](../tools/plan-finder-format-8.patch)
before installing a writer that saves format 8. Test Settings-only and
Library-only selections, workflows with selections, empty selections and
rejection of formats 7 and 9. Keep unmodified finders away from format 8 files.
For a format 8 finder, review the [task planning patch](../tools/plan-finder-format-10.patch).
Check priority, retired history, restore and workflow round trips. Verify
that demo-only versions 7, 9 and 11 remain rejected. Use a synthetic plan
with `test/task_review.py` and the Owner task parity checks before rollout.
Retain all existing ownership and folder checks. Keep the
original-workspace check, legacy aliases and private routing rules intact.

For an authorized hosted release follow [Cloudflare deployment and recovery](../CLOUDFLARE.md).
Verify the approved environments, account roles and protected routes independently.
A merged PR, an installed CLI and a verified hosted release are distinct facts.
