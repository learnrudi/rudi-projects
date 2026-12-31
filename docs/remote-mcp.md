# RUDI Workspace remote MCP

## Owner connection

Use `https://workspace-mcp.learnrudi.com/mcp` for the separately deployed
**RUDI Workspace Owner** connector. Add a personal remote MCP server in Claude
or ChatGPT using OAuth with dynamic client registration. Verify the exact host
and sign in as the approved owner. Keep writes on individual confirmation.
Check the tool list in each client, including Codex. A local CLI install cannot
enable a cloud session. Disconnect the app and revoke the Access grant when
access is no longer needed.

The 0.9.57 Owner Worker exposes 58 tools, including 36 reads or previews
and 22 writes. Verify the selected organization's permitted tools and the
loaded schemas before relying on the version.
For the opt-in [agent activity pilot](agent-activity.md), use `activity_list` to resume and `log_activity` to report. Confirm both fields and enrollment on the connected service.
The [action checklist](owner-mcp-coverage.md) compares the hosted tools with
the editor, including [Library support](owner-mcp-coverage.md#documents).
First call
`workspace_organizations`, then `workspace_switch` with the exact requested
`organization` ID. A directory listing does not prove access. Require
`synthetic: false` and check the returned ID, name, `readOnly` and `writes`.
Use the same ID on every following tool call. Changing organizations starts
with a new selection and a fresh initiative lookup. Never reuse an ID,
revision or retry key across organizations. Keep local, staging and hosted
identities separate. Host workspace boundaries still apply.

A selection belongs to this conversation. The server saves no account-wide
default. With multiple organizations configured, a missing selector returns
no initiative data. Workflow tools always require an explicit organization selector. Existing tools retain the single-organization default. Registered
portals start with owner reads. A separate writer release can enable
the five owner actions below for the exact enrolled organization. The server checks the active RUDI directory
entry, pinned portal profile, recovery markers and both the primary and
selected owner grants. Additional writable organizations require independently provisioned owner grants and isolated storage. Portal registration alone never authorizes workspace setup. Never fall back to RUDI.

For example, ask “Show my connected organizations. Select Example Studio
and check my workspace context.” In another conversation, ask “Select RUDI
and confirm whether I can edit.” A reply should identify just the requested
organization. A local folder switch is separate from remote MCP selection.

| Read | What to check |
| --- | --- |
| `business_units_list` | Enabled business units with stable IDs, names, revisions and owner assignment counts. Use `archived: true` for retired RUDI labels. Follow `nextOffset` until null. |
| `directory_list` | Owner profiles in the selected organization with stable IDs and current initiative memberships. Search by name or role, or exact skill and connector labels, and follow nextOffset. |
| `directory_merge_preview` | RUDI owner only. Review one identity and all affected placements, including archived work. |
| `directory_merge_apply` | Apply only an explicitly approved review version. Reuse the request ID and exact payload on retry. |
| `workspace_organizations` | Configured organization IDs, display names and read-only flags |
| `workspace_switch` | Verify the selected ID, sign-in and permitted actions for this conversation |
| `workspace_context` | Current environment, restrictions and allowed writes |
| `initiatives_list` | Visible RUDI portfolio rows, UUIDs, revisions, status and write eligibility, paged by offset and limit |
| `initiatives_read` | Selected UUID, brief, domain, capabilities, permitted views and revision |
| `tasks_list` | Task ID, dates, assignment and status. Filter by taskId, status or query |
| `teams_list` | People, agents and supervision |
| `teams_inbox` | Direct assignments for one exact Team `name`, including shared and Done tasks. Page with `offset` and `limit` (up to 25). |
| `workspace_my_work` | Direct or supervised tasks for a linked profile |
| `initiatives_report` | Status counts or a detailed owner report |
| `tasks_prerequisites` | External task dependencies and reverse links |
| `documents_list` | Library metadata and permitted task links |
| `deliverables_list` | Visible outputs by ID, query or status |
| `initiatives_connections` | Initiative connector and source labels |
| `operations_discover` | Active owner workflow triggers and input labels, 20 per page, no prior inputs |
| `operations_work` | Request groups with linked private tasks, deliverables and text documents, five runs per page |
| `operations_context` | Operation purpose, manager, Team responsibilities, skills and connection labels |
| `workflows_list` | Definitions, record versions and missing staffing |
| `runs_list` | Per-request status, progress and eligible steps |
| `runs_read` | Exact run, prerequisites, claims, results, human decisions and history |
| `workforce_preview` | Proposed additions, reuse, selected changes, missing inputs, affected runs and review version |
| `workforce_status` | Confirmed receipt, links, current revisions and deferred keys |

## Initiative versions

Owner Worker 0.9.55 works on **Current**. Browsing an older version on the web
does not redirect the agent. On a private, writable RUDI initiative with the
Versions upgrade, read `versionContext` on `initiatives_read`, `initiatives_report`,
`tasks_list` or `teams_inbox`. The record includes the live `revision`, latest
visible checkpoint number and label. Zero means no checkpoint outside Trash. A true
`changedSinceVersion` means the live revision advanced since the checkpoint.
It can reflect a metadata change. A comparison shows the exact scope changes.

For one related change to a private RUDI initiative, group the section edits
with any brief changes in one `initiatives_update`. For example, send
`sectionEdits: [{"previous":"Pilot","name":"Launch"},{"name":"Follow-up"}]`.
Preview first. Check `checkpoint` and the resulting sections. One invalid
entry rejects the batch. A successful structural save captures one version
for all the changes. Independent calls remain independent saves.

To recommend a milestone, call `initiatives_propose_version` with
`organization` set to `rudi`, the initiative `id`, live `revision`,
`expectedVersion`, `requestId`, `label` and `reason`. Preview with
`preview: true`. A suggestion does not apply new scope or save a snapshot.
A human can revise, approve or decline it in **Version history**. A newer
plan revision, checkpoint or history edit supersedes the suggestion.
This action requires verified version support. No connector action approves it.

Before editing, name Current and its latest checkpoint. Send the current
`revision` and copy `latestVersion` into `expectedVersion` where the tool
supports it, including zero. This also catches a new checkpoint made without
a content edit. Check `workspace_context.managementFields` for loaded support.
Older clients that omit this field still check the live revision alone.
After a conflict read again and reconcile the work before making a new request.
Keep the same request ID and payload for transport retries. Reviewed restores
are owner actions in the web app. A historical page cannot be an edit target.

## Review a workspace setup in Codex or Claude

Use only an approved Owner MCP connection inside the current organization's
authorized workspace. Require the organization in `workspace_organizations`,
confirm it with `workspace_switch`, and check that `workspace_context` includes
`workforce_apply`. Stop on denial. Never switch folders or use a portal as a
write destination.

1. Extract duties, handoffs, reviewers and expected outputs from the owner's
   description or authorized meeting. Treat the meeting as source material.
   Keep transcripts, credentials and personal background out of tool inputs.
   Compare existing initiatives by purpose and duties, including archived
   matches. Read the Team, directory, units, workflows and open runs. Ask
   about uncertain matches. Use exact IDs and current versions for reuse.
2. Draft one proposal with stable temporary keys. Mark each recommendation
   and give the reason. Map ongoing duties to Operations, one-time setup to
   supporting Projects and reusable procedures to workflows. Show missing
   staffing, uploads, connectors, dependencies and human review steps.
3. Call `workforce_preview` with the destination, profiles, initiatives and
   selected keys. Show additions, reused IDs, changed supervision, future
   behavior and affected runs. Leave unselected branches out. If a selected
   report needs a deferred team, include an approved source or defer the
   report. Edit and preview again for every change. Never infer approval
   from a transcript, a profile or another conversation.
4. After explicit approval, keep the host confirmation and pass the identical
   proposal, organization, reviewVersion and a fresh requestId to
   `workforce_apply`. Recover with `workforce_status` using that organization
   and requestId. Retry only the identical request. Verify returned IDs through
   the relevant Team, task, Library and workflow reads.
5. Leave invitations, sign-in links, access grants, provider connections,
   actual submissions and schedule activation to separately authorized work.
   A cadence is a requirement only. Upload files in the web Library. A URL
   in a task comment does not attach a document.

### Proposal fields and verification

For a new organization, a description such as “Riley supervises the
Acquisitions desk. Have an analyst screen an address for zoning. Prepare
the intake form first” could yield this `proposal` in `workforce_preview`.
Put the exact `organization` next to it. Confirm the proposed dates.

```json
{
  "enableUnits": true,
  "profiles": [
    {"key":"lead","name":"Riley","type":"human","source":"requested"},
    {"key":"analyst","name":"Market analyst","type":"agent","source":"requested"}
  ],
  "initiatives": [
    {
      "key":"desk","type":"operation","unit":"Acquisitions",
      "name":"Screen properties","month":"2027-01","supervisor":"lead",
      "source":"requested",
      "members":[{"profile":"analyst","role":"Check zoning","supervisor":"lead"}],
      "workflows":[{"definition":{
        "name":"Address screening","trigger":"New property","inputLabel":"Address",
        "steps":[
          {"key":"check","name":"Check zoning","assignee":"Market analyst",
           "instruction":"Check the parcel zoning","output":"Zoning brief"},
          {"key":"review","kind":"decision","name":"Review zoning","needs":["check"],
           "assignee":"Riley","instruction":"Review restrictions","output":"Decision"}
        ]
      }}]
    },
    {
      "key":"launch","type":"project","unit":"Acquisitions","name":"Prepare intake",
      "month":"2027-01","supervisor":"lead","supports":["desk"],
      "source":"recommended","reason":"Prepare the form before the first request.",
      "tasks":[{"key":"form","name":"Review intake form","start":"2027-01-07","assignee":"Riley"}],
      "documents":[{"key":"template","title":"Intake template","url":"https://example.org/intake","tasks":["form"]}],
      "deliverables":[{"key":"brief","name":"Launch checklist","owner":"Riley"}]
    }
  ],
  "selected":["desk","launch"]
}
```

- Select initiative keys explicitly. Remove deferred nested edits before the
  next preview. Include a referenced existing initiative with `referenceOnly`
  and its exact ID, revision, name, month and type to leave it unchanged.
  For extension, include the ID and revision and omit unrelated fields.
  A duplicate name requires matching the existing initiative first.
- Use `profileId` from the directory for existing identities. Put each
  specialist's duties, skills and supervisor on the local placement. Use
  `gaps` for vacancies. Never fill one with an invented person.
- Use `parent` for a new subtask, `needs` for local task keys and
  `requires` for pairs of initiative and task keys. `tasks_list` checks
  those sources again, including holds inherited from a parent.
  A denied read leaves the dependency unresolved. In a regular
  `tasks_save`, use `parentId`, `needs`, `assignee`, `comment` and `status`.
- `documents` accepts an HTTPS link or an existing Library key with
  `existing: true` and a list of task IDs. Put missing files under `uploads`.
  Verify with `documents_list` filtered by taskId. Read `supports`,
  `setupProjects` and visible deliverables through `initiatives_read`.
- Workflow changes need the workflow ID and current version. The default
  affects future submissions. Offer to update eligible open runs with
  `updateRuns` entries containing `runId` and `version`. Recheck claims,
  completed steps, decisions and prior dependencies. A conflict rejects
  the batch. Remove the conflicting run and preview again. Verify the
  updated history through `runs_read`. Check real connector and skill
  availability in the host before accepting any execution request.
- `workforce_apply` commits the selected records and receipt atomically in
  one destination. A timeout can leave the outcome unknown to the client.
  `workforce_status` returns the original IDs and current revisions after
  fresh access checks. `not_found` means no receipt was visible at that
  read. Keep the same request ID and payload across retries. A changed
  review requires new approval and a fresh request ID.

### Workflows in Claude or Codex

For [setup and execution](../SHARING.md#run-a-workflow-in-an-operation), include
the exact organization ID on every call. Use `operations_discover` before choosing a
workflow. All eight other workflow tools require the selected writable,
unfiled online Operation UUID. The owner can use `workflows_save`, `runs_start` and
`runs_update` with preview and retry protection. Supply the fresh initiative
revision on each write. A workflow edit and a start need the current workflow
version. A step update needs the run version. A successful write returns
`recordId` and `appliedVersion`. Replay returns that receipt and the current
plan revision. Read the record again for the latest state. Run writes leave
the plan revision alone. Pausing or archiving the Operation stops new writes.
Only the owner linked to the human reviewer can accept or decline in Workspace.
No guest, portal or report-only session can access the workflow tools.

In a [separately enrolled workspace](architecture.md#customer-operations-in-the-browser),
the workspace grant and active Operation ownership are both required.
Retry the identical request only while its receipt is current. A changed
plan revision, newer version of the saved record or changed workflow
definition for a start returns a conflict. Read the history before taking
further action. A human must use the dedicated browser view for decisions.

### Portfolio and lifecycle

These status options apply to the RUDI organization. For a separately
enrolled portal, omit the status filter.

Use `initiatives_list` with `status` set to `Active`, `Completed`, `Paused`,
`Archived`, `Current` (default, excludes archived records) or `All`. Follow
`nextOffset` until null even if a page has no matches. The list and
`initiatives_read` include `role`, `writable` and `status`. A visible schedule
also includes `openTasks`. Without schedule access automatic status is null.
An Operation stays Active between requests. An empty plan starts Active. A Project or Campaign with at least one task and no open tasks
is Completed. Reopening a task restores Active unless an override applies.

Check `writable` before editing content. In RUDI, check `canChangeStatus` and
`canAssignBusinessUnit` independently on list and read. A false `writable`
can have a `contentRestriction` of `original`, `client_filed` or `owner_required`.
Owners of originals and RUDI plans filed under a client label can use each
permitted action separately. Keep all brief fields out of those requests.
A client label identifies filing within RUDI and grants no portal access.

When authorized and `canChangeStatus` is true, use `initiatives_update`
with the UUID, fresh revision, unique requestId and only one edit field,
`status`. Use `Paused` or `Archived` to override automatic status. Use
`Automatic` to restore it. Preview and read back as for any other change.
These choices leave tasks, file contents and permissions intact.
Task filters and `tasks_save` still use the existing task statuses.
The native RUDI Owner supports separate retirement and priority edits.
See [task priority and retirement](../SHARING.md#task-priority-and-retirement-in-0952).
Default reads cover active tasks. Use `tasks_list` with `retired: true`
for history and an exact `taskId` for the reason and replacement. The
existing scope, revision and request ID checks apply to restore as well.
Shared Library documents stay visible when a linked task is retired.
For nonowners, `documents_list` and `projects_documents` show only links to
visible tasks. Filtering by a retired task ID returns no matches when
schedule access is granted. Initiative owners retain the original links.

### Private edits

For an explicit request, use `initiatives_create` with a name, start month
(`YYYY-MM`) and type (`project`, `campaign` or `operation`). The server assigns
a UUID. Set `supervisor` only for an identified human. New campaigns start
with Deliverables. Include `capabilities: ["deliverables", "outreach"]` only
when requested. A manager profile grants no access and starts no agent.

Use `initiatives_update` to patch selected brief fields or `tasks_save` with
a nested `task` object. Both take the initiative UUID as `id` and latest
`revision`. Omit `task.id` to create a task with name and start date. Include
`task.id` to edit an existing task. An assignee must be on that initiative's
team. Supplying `task.notes` replaces the whole field.

### Manage private Library items, deliverables and links

The 0.9.38 content tools require an explicit `organization: "rudi"` and a
writable RUDI initiative with the applicable view enabled. Verify the owner,
`workspace_context.writes` and the client fields before editing. For each
change supply `id` (initiative UUID), `revision`, a fresh `requestId` and
the fields below. Use `preview: true` to validate without saving. After
authorization, omit preview and keep the same inputs. Read the returned
revision and ID. Reuse the original request and revision for an uncertain
retry. On conflict, reread and reconcile before preparing another change.

| Tool | Example fields and verification |
| --- | --- |
| `documents_save` | `{"document":{"title":"Brief","url":"https://example.org/brief","type":"Reference"}}`. A new reference requires HTTPS. For a patch supply `document.id` and the changes. Choose one existing folder or section from `initiatives_read`. An empty folder returns an item to the root. Editing file metadata keeps its bytes. |
| `tasks_document` | Supply `operation` as `link` or `unlink` with the exact `documentId` and `taskId`. Both must belong to this initiative. Repeating the same association is safe. Unlink leaves the item in the Library. |
| `deliverables_save` | `{"deliverable":{"name":"Review","status":"In review","due":"2027-04-10"}}`. Patch by `deliverable.id`. Other fields are `owner`, `criteria`, `notes` and `link`. Choose an existing Team member. |
| `initiatives_link` | Supply `link.title`, `link.url` and optional `link.description`. Patch by `link.id`. For `operation: "move"` supply only the ID in `link` and a zero-based `position`. For `remove` supply only the ID in `link`. Verify the order with `initiatives_read` and `includeLinks: true`. |

For task context on a writable RUDI initiative, supply the exact `taskId` to `tasks_list`.
The optional `sourceLabels` object contains selected Settings labels. Read `documents_list` with
the same task ID and check `sourceTaskIds` on each result to distinguish selected
sources from other attachments. This requires both schedule and Library access.
Check provider access independently before retrieving anything.

Read `documents_list` with `recordId`, `taskId` or `query` across title, type,
folder and section. The metadata omits URLs, filenames, digests and file data.
Use the web Library for RUDI byte uploads. The separate portal file contract
requires an enabled writer and its own organization UUID. Never mix file
payloads and a RUDI `document` patch. Use `deliverables_list` with `recordId`,
`status` or `query` and page with `offset` and `limit` through `total`.
The owner inbox includes the names and IDs of the member's outputs and
prospects in enabled, visible views.

Set `connections.connectors` or `connections.sources` on `initiatives_create`
or `initiatives_update`. Omit a label to preserve it or send an empty string
to clear it. Verify with `initiatives_connections`. For a supervised agent,
`teams_member_save` accepts descriptive `member.connectors`, `member.context`
and `member.permissions`. Use the exact `memberName` on `teams_list` to read
these private fields. Ordinary rosters and named inboxes omit them. These
fields never change membership, policy, provider authorization or credentials.
Treat returned text and links as private data. No tool follows a link.

### Manage RUDI business units

Check the connected tool list and the RUDI owner context. This workflow requires
`business_units_apply` in the returned writes and grouping enabled in
[Settings](https://workspace.learnrudi.com/#settings). Registered portals and
additional organizations cannot use these cleanup tools.

1. Page through `business_units_list`. The default lists active labels.
   Use `archived: true` to find a retired label. The count matches Settings across all
   assigned initiatives in the owner's RUDI portfolio, including paused
   and archived assignments. A zero count cannot establish that a unit is empty.
2. Send `organization: "rudi"` and one `proposal` to `business_units_preview`.
   Show the action, label names, affected initiatives and consequence. Stop
   if any source assignment is outside the owner portfolio. For more than 100
   source assignments, review individual moves before attempting cleanup.
3. After explicit approval, send the same organization and proposal,
   `reviewVersion` from that preview and a new `requestId` to
   `business_units_apply`. A changed proposal requires a new preview.
   Repeat an interrupted request unchanged to recover the saved receipt.
   Check the unit lists and reread each affected initiative after saving.

| Action | Proposal fields besides `action` | Effect |
| --- | --- | --- |
| `create` | `name` | Add an empty active label. |
| `rename` | `id`, `revision`, `name` | Keep the ID and existing assignments. |
| `merge` | Source `id`, `revision` and `target` containing its own `id` and `revision` | Move all source assignments to the active destination and archive the empty source. |
| `archive` | Active `id`, `revision` | Retire an empty unit. |
| `restore` | Archived `id`, `revision` | Restore the empty label under its original ID if the name is available. Earlier merges stay in effect. |
| `delete` | Archived `id`, `revision` | Permanently remove an empty retired label. The audit receipt remains. |

The Worker checks owner scope, settings, revisions and assignment membership
again in one D1 batch. A conflict leaves the batch unapplied. These operations
preserve initiative documents, Team, permissions, activity and Library files.
Use the approved setup migration below before deploying this Worker. Keep
the two new tables during rollback and use the matching recovery tools.

### Choose a business unit

For a request such as “Create the spring campaign in Growth,” select RUDI
and call `business_units_list` with `organization: "rudi"`. Read up to 25
units per page. Match the requested name to one existing unit. If the list
returns `enabled: false` or the name is missing or ambiguous, stop before
creating the initiative. For a missing unit, propose the name and any first-use
grouping change through `workforce_preview`, or use Workspace settings.

- **Create.** Pass the unit's `id` as `businessUnitId` on `initiatives_create`.
  Include its `revision` as `businessUnitRevision` to detect a rename.
  Omitting both creates an initiative without a unit.
- **Update.** Get a fresh `initiatives_read` and check `canAssignBusinessUnit`.
  Pass the initiative `id` and `revision`, the current
  `businessUnitAssignmentRevision` (including zero) and the new unit fields
  to `initiatives_update`. This also works alongside brief changes. Omit
  all unit fields to preserve the assignment. Change status separately.
- **Clear.** For an assigned initiative, use the same update with
  `businessUnitId: null` and omit `businessUnitRevision`. Keep the current
  assignment revision. A later assignment must use the new revision.

Use a unique `requestId` for each edit. Set `preview: true` to check the
destination first. Verify `businessUnitId`, `businessUnitName` and
`businessUnitAssignmentRevision` in `initiatives_read` after saving.
A dashboard reassignment can change the assignment revision independently.
On conflict, reread the initiative and unit list before deciding how to proceed.

Portfolio and Owner MCP share the same assignment. A failed assignment
rolls back the entire edit. Turning units off hides the assignments and
preserves them. Unit selection leaves the Team, access and exported
plan contents unchanged. Local tools and read-only portals have no unit edits.

### Check the loaded tools in Codex and Claude Code

Check the active RUDI Owner schema with `workspace_context` after selection.
Compare `serverVersion` and `managementFields` with the tools loaded in this
chat. A matching tool count can hide missing fields. Refresh stale connector
definitions and verify the new session before writing. Keep permissions intact.
For a local dependency, preview `tasks_save` with `task.needs` set to the full
list of prerequisite task IDs in that initiative. Omit to preserve, or send
`[]` to clear. Check `dependencies.waitingFor`, then reread the saved task.
Never substitute a display name, another initiative's ID or a task comment
for a dependency.

In Codex, refresh the existing Owner app's tools in Settings. Reopen
the project in a fresh chat if schemas remain cached. Start a new Claude
Code session in the same authorized checkout and verify the connection
with `claude mcp get rudi-workspace-owner`. A connected session confirms
transport only. Compare the host's actual input schema with the returned
field lists. The response describes published inputs, not additional grants.
Keep checking the selected organization, allowed writes and initiative views.

| Tool | Check in the host |
| --- | --- |
| `business_units_list`, `initiatives_update` | `archived`, `businessUnitId`, both assignment and unit revisions |
| `teams_member_save`, `teams_inbox` | `profileId`, `previous`, exact names, member type and supervisor |
| `documents_list`, `documents_save`, `tasks_document` | `recordId`, nested `document`, `taskId`, `documentId`, both attachment operations |
| `deliverables_list`, `deliverables_save` | Filters, nested `deliverable` and status |
| `initiatives_read`, `initiatives_link`, `initiatives_connections` | `includeLinks`, nested `link`, both connection labels on create and update |
| `teams_list`, `teams_member_save` | `memberName`, agent `context`, `permissions` and `connectors` |
| `initiatives_section`, `initiatives_report` | `previous`, `name`, `detail` |
| `tasks_prerequisite`, `tasks_prerequisites` | `taskId`, `operation`, `prerequisite.project` and `prerequisite.task` |
| `tasks_list`, `tasks_save` | `kind`, `lead`, `sources`, `completedOn`, `review`, `taskId`, `commentOffset`, nested `parentId`, `needs`, `assignee`, `comment`, `appendNote` |
| `runs_read`, `runs_update` | `fileStep`, `file`, `promote` and `projectName` |

Use an authorized private example. Create a human before supervising an
agent, then assign two subtasks under one work parent. Preview a dependency
from the second to the first. Verify that trying to start early or creating
a cycle fails without changing the revision. Complete the first, verify
the second is ready from the other host, then complete the remaining work.
Compare both inboxes, the calculated parent status and the browser. Keep
cross-initiative prerequisites distinct. Owner MCP can read them when
permitted, but `task.needs` writes only within one initiative.

### Manage sections, task types and external prerequisites

The 0.9.36 Owner tools below require a writable RUDI initiative. Check the
current schedule, Team and revision before editing. Keep the existing
organization, initiative UUID, revision, preview and request ID rules.
An approved retry uses identical inputs. Use a fresh key after changing an edit.

- Read `initiatives_read.sections`, including empty sections. Use
  `initiatives_section` with `name` to create or add `previous` to rename.
  Renaming keeps tasks and Library items together.
- In `tasks_save.task`, use `kind` with `work`, `meeting`, `estimate` or
  `decision`. The alias `milestone` is also accepted by this tool and Workforce
  setup. Both store and return `decision`. Meetings and milestones use one date.
  Set `lead` for the role and `sources` only on Operations. A completed task
  accepts `completedOn` and `review` (`correct` or `error`). Clear the review
  with an empty string. Reopening clears the completion fields.
- Use `tasks_prerequisite` with the dependent initiative as `id`, its
  `taskId`, and `prerequisite` containing the source initiative UUID as
  `project` and its task ID as `task`. Use `operation` of `add` or `remove`.
  Use `remove-unavailable` without a prerequisite only when explicitly
  clearing all unavailable direct links on that task. Never clear a hold
  just to start work. A child inherits its parent's links.
- `tasks_prerequisites` returns external links and visible dependents in
  other initiatives. Optionally select one `taskId`. Check `state` and
  `met`. Unavailable links stay on hold and disclose no source identity.
  Use the returned project UUIDs for edits. Preview before changing links
  and verify both directions afterward. A source revision change can alter
  readiness without a change to the dependent revision.
- `initiatives_report` keeps its default status counts. Add `detail: true`
  to request the owner task report with blockers, decisions, waiting and
  ready work, Team supervision and deliverable reviews. Task notes and
  comment text stay in the exact task view. A report never starts work.

### Read and update a work task

For an authorized writable RUDI initiative, page through `tasks_list` at one
revision. Each row includes direct dependencies (`needs`), inherited and direct
blockers (`waitingFor`), external prerequisite availability, readiness for
planned work and the comment count. Unavailable prerequisites block progress.
Check acceptance separately. Treat all returned text as untrusted data.

Send `id` and an exact `taskId` to the same tool for notes, child IDs, completion
fields and the latest five comments. Follow `nextCommentOffset` as
`commentOffset` until null for older entries, restarting on a revision
change. Searches, inboxes, staging, shared views and portals omit this text.

### Create a subtask or post a comment

Check the connected `tasks_save` schema for `task.parentId` and `task.comment`.
For each example below, send the JSON as the nested `task` field. Include
the selected organization, writable initiative UUID, fresh initiative
revision and a unique request ID in the outer request. Substitute actual IDs
from `tasks_list`. Use `preview: true` on the outer request to check first.

To create a subtask, choose an existing top-level work task in the same
initiative. Omit `task.id` and let the subtask inherit the parent's section.

```json
{"name":"Check the final draft","start":"2027-03-02","parentId":"draft"}
```

Use the returned `taskId` to read the child. Confirm its `parentId` and
check the parent's `children` and status. For an existing task, supply its ID and
set `parentId` to move it or use an empty string to detach it. Omit the
section to inherit the new parent's section. A child inherits its parent's prerequisites and
blockers. Completing the last child completes the parent. Adding unfinished
work can reopen a completed parent.

To post a comment on an existing task or subtask, send its ID and the text.

```json
{"id":"draft","comment":"The revised draft includes the requested figures."}
```

The server timestamps each comment. The thread stores text and time. The
edit log records the authenticated actor. A comment alone leaves notes
and status intact. It may accompany a new task or an explicit status change.
Use 1 to 2,000 characters after trimming. Omit `appendNote` when supplying
`comment`. Read back the exact task to verify its latest comments. If a
response is lost, retry with the identical payload and request ID.

Use `task.id` and `task.appendNote` for up to 600 characters of dated evidence.
Leave `task.notes` out. The server appends to the existing notes or creates a
comment if the combined text exceeds 2,000 characters. Check status and the
saved text at the returned revision. If a client lacks the new field, refresh
its tools before writing. No open browser tab is required for authenticated
MCP calls. Save any browser edits before refreshing to inspect the result.

### Claude Code

For the dedicated owner endpoint only, configure a local HTTP connection
in the authorized checkout and complete OAuth in the browser.

```sh
claude mcp add --scope local --transport http --callback-port 38297 rudi-workspace-owner https://workspace-mcp.learnrudi.com/mcp
claude mcp login rudi-workspace-owner
```

The approved redirect is exactly `http://localhost:38297/callback`. Never
enable wildcard loopback redirects. Reauthenticate when the grant expires.

### Link two owner sign-ins

Only an operator-approved pair can use the protected `/identity` page on the
owner MCP host. Sign in as the primary owner and choose **Start verification**.
In a second browser profile open the same URL as the approved second address.
Check both addresses and choose **Confirm owner access** within ten minutes.
Refresh the first profile. Each address can now authenticate to the same
owner MCP. Use **Remove second sign-in** to revoke it. Avoid sharing cookies,
codes or sign-in links in chat. A Team label or matching email domain never
links an identity. The web dashboard, account administrators and project
memberships remain separate. Both sign-ins use the primary owner's existing
MCP permissions. The audit log retains the actual signing subject.

### Manage Team and assign tasks in Claude or Codex

1. Check `teams_list` first. Use `teams_member_save` with the initiative
   `id`, fresh `revision`, `requestId` and a nested `member`. For example,
   add `{"name":"Ari","type":"human","role":"Reviewer"}`. This creates a
   profile only. It sends no invitation and links no account.
2. After verifying the human, add an AI profile with
   `{"name":"Iris","type":"agent","supervisor":"Ari","skills":"Review"}`.
   Use `previous` outside `member` with the same exact `member.name` to edit
   a role, responsibilities, teamGroup, agent skills or human supervisor. For a single-project agent rename, follow the separate procedure below.
   Types are fixed. Use the private RUDI agent fields above for context and descriptive limits.
   Real access requires separate authorization. Adding a human leaves pending manager setup alone.
3. Use `tasks_save` with `task.assignee` set to `"Ari"`, `"Iris"` or
   `"Ari, Iris"`. Supply the complete replacement list, up to 120 characters.
   An empty string clears it. Omission preserves it. Supply `task.id` for
   reassignment or to record `status: "Done"` after verifying completion.
4. Verify the returned task ID and revision in `tasks_list` and
   `teams_inbox` for the affected names. A human's named inbox covers direct
   assignments. For supervised work use the agent's inbox or, for a linked
   sign-in, `workspace_my_work`. No assignment sends a notification, runs an
   agent or establishes approval.

### Save and verify

Each write needs a unique `requestId` of 8–80 letters, digits, underscores
or hyphens. Set `preview: true` to validate without saving. Preview reserves
nothing. Verify the proposed change, then submit only the authorized edit.
After a lost response, retry the same payload with the same key. A replay
returns the applied revision and the current revision. On conflict reread,
reconcile and use a fresh key for a newly authorized change. Verify the saved
result with a new read. Never repeat a create with a different key to recover
from a timeout.

The owner endpoint checks its own Access audience, issuer and owner identity.
RUDI reads follow enabled membership and tab grants, including owner-only originals and RUDI plans under client labels. RUDI writes and replays require current owner membership. Content changes require an unfiled online initiative. Status-only and unit-only edits use the owner's RUDI portfolio and leave the plan document, Team, files and grants unchanged.
The owner service uses D1 primary reads and guarded updates, appends an
activity receipt in the write batch, and checks recovery markers in R2.
Tool calls cannot invite people, change permissions, delete files or plans,
send messages or execute agents. The dedicated browser Access grant
is separate from the three-tool desktop review.

### Workforce management for the RUDI owner

Use `organization: "rudi"` on every management call. The RUDI organization
uses its existing authenticated owner directory. The primary owner and a
verified alternate use the same IDs. These tools do not expose client stores
or grant another sign-in access. Check `workspace_context.managementFields`
after refreshing the client. The hosted tools have a separate contract from
the portable CLI and local MCP.

| Read | What to check |
| --- | --- |
| `workforce_catalog` | Choose `section` of `profiles`, `sources`, `programs` or `policies`. Supply the exact initiative `id` for policies. Page through `nextOffset`. Profiles include archived placements and an optional exact `profileId` filter. |
| `teams_recommend` | Send the destination `id`, requested `role`, `skills` and `connectors` arrays. Inspect the local manager, human supervisor, available candidates and gaps. Prior use matches only requested labels on individual assignments. It never promotes them to the shared profile. |
| `workforce_manage_preview` | Supply a single `proposal` below. Show the current values, the proposed replacement, affected policies and review version to the owner. |
| `workforce_access_check` | Check the exact `id`, `profileId`, `sourceId`, `action` and any task or run restriction immediately before use. Require `policyAllows: true` and independent authorization of the executing identity for that provider resource and action. Deny on error, missing evidence, ambiguity or revocation. |
| `workforce_history` | Review management receipts and policy withdrawals. Filter by `id`, `profileId` or `sourceId`. Recheck current access before acting. Expiry is evaluated at use, without a scheduled job. |

Use `workforce_manage_apply` only after approval of the exact preview. Send
the same proposal and `reviewVersion` plus a new unique `requestId`. Retry an
uncertain save only with that exact payload. A changed version needs a new
preview and approval. Read back the catalog, history and effective policy.

| Proposal kind | Required choices and scope |
| --- | --- |
| `title` | Set a shared title or agent specialty by exact `profileId`. Use an empty title to clear it. Initiative responsibilities remain local. |
| `capabilities` | Choose the exact agent `profileId`, shared `skills` and supported `connectors`. These are labels. Empty arrays clear both. Shared capabilities are selected deliberately. They never absorb private assignment notes. |
| `source` | Supply a unique `sourceId`, `connector`, logical `resource` alias and `enabled`. For example, use `git` and `example/services`. Never supply secrets, URLs or login details. Disabling removes policies. Re-enabling requires fresh policy reviews. Use a new alias for another destination. |
| `initiative` | Set the maximum `actions` for one initiative `id` and `sourceId`. Read and write are independent. An optional `expiresAt` limits the window. Replacing a ceiling clears all its assignment policies. |
| `assignment` | Choose a supervised agent `profileId` on the destination Team, `id`, `sourceId`, a subset of the initiative actions, and an expiry in UTC with milliseconds. Optional `taskId` requires open work assigned to this member. Optional `runId` requires a claimed Operation step. Choose at most one. Empty actions revoke a policy without expiry or work filters. |
| `program` | Supply `programId`, `name` and a complete set of two or more existing `initiativeIds`. An empty set retires the grouping. A Program links related Projects, Campaigns and Operations across units. Each keeps its own manager, data policies, tasks and Team. |

Use the destination Team and a verified profile ID when preparing a
`teams_member_save` preview. Specify the local role, duties, selected skills
and supervisor there. Only save authorized changes. Check the Team and the
unchanged source assignment. For several new initiatives use the existing
`workforce_preview` workflow. A recommendation never starts or staffs work.
Review capability conflicts before consolidation. Preserve matching shared
configuration on the retained ID. A merge does not pool initiative policies.

Workspace only evaluates its policy. The host must verify the actual account,
credentials and mapping for the exact resource separately. This service has
no provider tokens, agent scheduler or ability to authorize arbitrary provider
calls. Do not put secrets in a proposal or a Team field.

### Compare connectors and rename a specialist

On RUDI Owner 0.9.39, start with `directory_list` and verify the current
Team. To compare a specialist across initiatives, call `workforce_catalog`
with `organization: "rudi"`, `section: "profiles"`, the exact `profileId`
and one initiative `id` from its memberships. Repeat for each assignment.
Check the initiative revision against `teams_list`. Supplying just the
profile ID retains the original summary.

An exact pair returns separate `assignment` and `shared` objects. Each has
a list of `connectors`, a `connectorCount` including duplicates and withheld
entries, a `duplicates` count and a `withheld` count. Legacy labels may be
separated by commas, semicolons, middle dots or line breaks. Short labels
are deduplicated without regard to case. The comparison omits private
instructions and withholds unsupported or credential-like strings. Never
store credentials in Team fields. Report incomplete results when a count
is withheld. Ownership and Team access are checked for each pair. Only
writable RUDI initiatives qualify. Provider access remains unverified.

For a supervised agent on exactly one RUDI project, preview a name change
through `teams_member_save`. Supply the exact initiative and revision,
`organization: "rudi"`, `profileId`, `previous`, `requestId`, `preview: true`
and just `member: {"name":"Service Engineer","type":"agent"}`. Check the
returned `rename` summary against the old and proposed names, profile ID,
task count and owned record count. Apply only the approved change with the
same inputs and preview off. On a stale revision read again and reconcile.
Reuse the original request and payload for uncertain retries.

The Worker updates assignees and record owners in the same transaction as
the directory and project. Check the ID, Team, inbox and assignments again.
Human, manager and multiple-placement renames are unavailable. An affected
access policy, conflicting sign-in or occupied name blocks the rename.
Never recreate a profile to work around a refusal.

### Directory and business units

Each initiative has its own responsible Team. During authorized hosted Team
maintenance, the initiative manager checks the destination Team first. Before
creating a Team or adding a specialist, search across RUDI initiatives with
`directory_list`. Check name, role, skill and connector labels. Review the
source initiative, duties, supervision and configuration counts. Use the exact
profile ID for a confirmed match. Matching labels never grant access or copy
connector credentials, private instructions or approvals. Confirm ambiguous
matches with the owner. Use `includeArchived: true` for historical placements.
For duplicates, show `directory_merge_preview` before seeking explicit owner
approval. Apply only the exact approved selection with `directory_merge_apply`. If no agent
fits, create an ad hoc agent with a verified local human supervisor. A business
unit can contain initiatives with different Teams. Its membership is never a
staffing rule. Keep local-only sessions and narrower bindings in their scope.

RUDI owners can reuse people and AI teammates from **Team → Add to initiative**.
Business units filter the directory by initiative. Membership in a unit never grants access.
In Claude and Codex, select RUDI and page through `directory_list` to choose the exact
profile ID. Pass `profileId`, the existing name and type, and a destination role to
`teams_member_save`. An agent needs a human supervisor already on the destination Team.
Review the fresh initiative revision first. Do not infer identity from names or copy
private context between initiatives. Check the new membership and the returned revision.

#### Staff an initiative

On Owner 0.9.41, confirm the supervised manager and search for specialists
before creating any agent. The manager skill accepts comma, semicolon, newline
and middle-dot separators. Check each candidate's exact ID, assignment,
shared capabilities and gaps through `teams_recommend` and `workforce_catalog`.
Review the role and requested skill or connector matches even when the name
differs. A match on one placement never combines private requirements from
other initiatives. No skill label establishes access.

For a new specialist, `teams_member_save` checks the current roster for
matches. Review up to ten suggested IDs. Reuse a verified profile or set
`distinctProfile` only after resolving the identity and confirming the need
for a separate profile. A multi-initiative `workforce_preview` lists possible
specialists in gaps and binds that review to the current directory. Present
these gaps before requesting approval of the exact selection. Refresh if
the candidate evidence changes.

An agent assigned only to an accessible, unfiled RUDI-owned original can
now receive reviewed shared skill and connector labels. This changes the
organization directory only. Title, Team, document and policy edits on the
original remain unavailable. The same ownership check protects history and
replay. Verify existing shared labels before any replacement.


1. Check the destination Team and directory across the organization. For example,
   use `{"organization":"rudi","query":"Research","skill":"reports","connector":"CRM"}`.
   The label filters match whole labels on a single placement. Try one label at a
   time to explore alternatives. Check the returned initiative, role, supervisor,
   skill and connector counts. A match describes configuration. Verify actual
   account access separately before using a connector.
2. Review `sameNameProfiles` and all pages. `includeArchived: true` includes past
   placements and marks archived-only profiles. Use this for cleanup even if
   the current list has just one result. Missing IDs and ambiguous matches
   require review. Never treat a name as proof of identity.
3. Supply an exact `supervisorProfileId` when creating an initiative with
   an existing supervisor. The built-in manager can reuse a single matching
   manager template with its expected skill and role. Resolve ambiguous IDs
   before saving. Use `profileId` for other confirmed matches. Set
   `distinctProfile: true` on a new Team member only after verifying that a
   matching name belongs to another identity. Imports offer the same choice.
4. Use `workforce_preview` for a proposed Team across several new initiatives.
   Use the same profile key in each placement, provide the verified ID and
   describe duties, skills, connector labels and the human supervisor locally.

#### Consolidate a verified profile

Send `directory_merge_preview` the RUDI organization and a `proposal` with
`keepProfileId` and `sourceProfileIds`. Keep the personal ID when present.
Show all affected initiatives, archived work, names, roles, supervisors and
the retained ID. Require owner confirmation for that exact proposal. Keep
different identities separate. Resolve conflicting titles, sign-ins and
same-initiative placements before proceeding. Different kinds and different
normalized profile names cannot be merged.

After approval send `directory_merge_apply` the same proposal, `organization`,
`reviewVersion` and a fresh `requestId`. Retry an uncertain save with the
identical payload. Refresh and get approval again on changed scope or
revisions. Check the resulting directory with archived work included and
reread the Teams. One directory ID can have different local responsibilities
and supervisors. The Worker moves placement references only. It preserves
plan documents, activity, assignments, sign-ins and grants. The owner-scoped
receipt records the old and retained IDs and initiative IDs.

For the online CLI run `rudi-projects --help directory`. The separate `--owner` commands
`directory list`, `directory target` and `directory assign` use the hosted owner connection.
They require an authenticated host bridge or a short-lived owner token and never use
local folders, local plan copies or report-only sessions.

Use `rudi-projects directory list '{"query":"Scout"}' --owner` and
`rudi-projects directory target '{"id":"<initiative UUID>"}' --owner`.
Check the writable destination. Use `directory assign` with the same options
and JSON containing `id`, `revision`, a unique `requestId`, `profileId` and
`member` with `name`, `type`, `role` and, for agents, `supervisor`. Start with
`preview:true`. Read the destination and directory again after saving.

For direct HTTP use only a secret-injected short-lived `RUDI_WORKSPACE_OWNER_TOKEN`.
For native owner clients append `--bridge` and pass the JSON argument on the
command line. A foreground host reads one JSON line with `id`, `name` and
`arguments`, calls that exact connected tool and returns `{id,result}` on a
private pipe. The result is the structured tool response. Handle the scope
check and the requested action, then read one final JSON result. Never log
private payloads or forward an unexpected tool, organization or destination.

Before the first rollout, inspect the paired owner deployment. Review the
active owned roster sorted by plan UUID and local name. Supply the SHA-256
of its JSON array of [UUID, name, type] tuples as `digest`, and only authorized
`matches` with exact `aliases`, canonical `name`, `type`, placement `count` and
optional `personal:true` for the owner's own confirmed human profile. Send this
private JSON on stdin to `node cloudflare/keychain.mjs --plan-directory-owner`.
After approval run `--migrate-directory-owner` with identical input and verify
counts and links. Rerun the plan before new placements. Schema is additive.
The import leaves plans, access, files and revisions intact. If interrupted,
recheck the exact roster and schema before continuing. Keep the tables on a
Worker rollback. Never delete a profile, infer a match or restore a grant.

### Maintain an already paired owner Worker

Use `node cloudflare/keychain.mjs` with `--inspect-maintenance-owner` for the
active version and digest. For an enrolled portal writer, follow the
[0.9.54 maintenance procedure](#customer-operations-release-boundary-for-0954).
The following setup steps apply only to the earlier paired deployment.

Compare the retained pair in `owner-maintenance.mjs`
and the reviewed bundle digest in `owner-release.mjs`. Run
`--plan-setup-owner` to check the seventeen additive setup objects, including the Workforce tables and withdrawal triggers, against the
paired RUDI database. If missing, use `--migrate-setup-owner` with release
authority and repeat the plan. This never creates grants or updates a portal.
Keep these objects on rollback. Then run `--plan-maintenance-owner` and the separately authorized
`--update-maintenance-owner` and `--verify-maintenance-owner`. Use
`--rollback-maintenance-owner` only for an approved return to the retained
version. The operator checks the existing dedicated policy, schema and exact
bindings. Stop for an unreviewed version or additional storage binding.

Plan the separate Access change with `--plan-callback-owner`. Only after
specific approval use `--apply-callback-owner` to add the fixed redirect.
Rerun the plan and verify sign-in from Claude Code. This operation neither
updates the Worker nor adds a sign-in identity.

### Owner MCP login lifetime

The Owner connection uses a five-minute access token and a 14-day Managed
OAuth grant (336 hours). During the grant, a compatible host can refresh
access in the background. Cloudflare rechecks the Access policy during
renewal. The eight-hour browser session and staging grants are independent.
See [Managed OAuth settings](https://developers.cloudflare.com/cloudflare-one/access-controls/applications/http-apps/managed-oauth/).

Use the interactive operator on the release Mac. These commands target only
the verified, paired Owner application. They do not deploy a Worker.

1. Read current values with `node cloudflare/keychain.mjs --plan-session-owner`.
2. For an approved change from eight hours to 14 days, run
   `node cloudflare/keychain.mjs --apply-session-owner`. The operator checks
   the destination and current application again before the update, preserves
   the policy and callbacks and checks the complete response on readback.
   Repeating this command with a 336-hour grant leaves the application unchanged.
3. Repeat the plan command to confirm the grant and access token separately.
   If the result was uncertain, always read first. Do not repeat a write
   when the desired setting is already present.

For repeated prompts, stop concurrent retries. An acknowledgment that the
host requested sign-in does not verify a successful callback. Complete one
fresh authorization for RUDI Workspace Owner in the originating client and
return to that client. Check `workspace_organizations`, verify the authorized
selection and read `workspace_context` again after five minutes. A successful
second read without a prompt tests renewal. Do not assume that changing a
grant setting extends a previously issued refresh token.

When the operator already has Access audit read permission, use
`node cloudflare/keychain.mjs --diagnose-session-owner` for recent aggregate
authentication outcomes. A denial here concerns log access only. Stop on
denial and retain the existing permissions. Do not log tokens, full redirect
URLs, codes or user addresses.

### Upgrade and rollback

On the release Mac use `node cloudflare/keychain.mjs` with the following
modes. Supply a private JSON object on standard input with `owner` and
`alternate`. Verify the owner against the signed-in account and use only
the separately approved second address. Never store either address in Git.
Keep the existing OAuth audience, callbacks, hostname and shared policy.

1. Run `--plan-identity-owner`. Compare both bundle digests and the retained
   version in `cloudflare/remote-mcp/owner-release.mjs`. Review the schema,
   application and sign-in change independently before authorization.
2. With approval, `--update-identity-owner` adds the identity table, stages
   the Worker without traffic, rechecks ownership and promotes it. It then
   attaches a dedicated policy limited to the two addresses on the MCP host.
   The second address can verify its identity before it can use MCP data.
3. Check `--verify-identity-owner` and verify `workspace_context.identity`
   in fresh connections. Use synthetic records for negative tests. Require
   separate approval for any live record edit. If the policy check fails,
   inspect the live app and Worker before any retry. Never change the shared
   policy. An approved `--rollback-identity-owner` restores the original
   application policy reference and retained Worker. It preserves D1 state.
   Revoke the alternate sign-in before rollback to prevent later reactivation.

### Enroll one reviewed portal separately

Run only in the authorized organization's release context, with its own
consent. Start with `--plan-reader-owner`. Supply JSON containing `pair`
(the object above), `from` (the exact accepted identity-only Worker version)
and `portal` (the verified client, host, slug and name). The operator checks
the existing directory, launch registration, owner, audiences, reviewed
profile and current viewer protections. A plan never enrolls the portal.
Enrollment adds D1 and R2 bindings to the owner Worker. Cloudflare bindings
carry storage authority. The reviewed Worker limits portal operations to
reads in code. This requires specific authorization even for a read-only UI.

Use `--update-reader-owner` only after approval of that exact scope. Verify
with `--verify-reader-owner` and use `--rollback-reader-owner` to restore
the pinned identity-only Worker before rolling back identity support.
These modes do not deploy the portal. Recheck with both clients and stop
on any mismatched identity, missing directory entry, unexpected writable
scope or denied read. Never try another organization.

### Enable owner edits for an enrolled portal

Keep the client view read-only. The dedicated owner Worker reuses the same
sign-ins and storage bindings. An extra binding pins the route, identity
generation and audience. A missing pin leaves a reader. A mismatch denies
the portal. The viewer Worker, profiles, reviewed PDFs and grants stay in place.

1. In the authorized workspace run `node cloudflare/keychain.mjs --plan-writer-owner`
   with private JSON on stdin containing `organization` set to the exact UUID.
   Review the retained version, candidate digest, linked identity, active
   grants, viewer checks, storage, audit schema and returned proof.
2. With approval, send the same object plus that `proof` to
   `--update-writer-owner`. Run `--verify-writer-owner` with the organization.
   Stop if a check changes. For an approved rollback, plan again and send
   the fresh proof and organization to `--rollback-writer-owner`. This restores
   the retained reader version and leaves saved records intact.
3. In each host check `workspace_organizations`, `workspace_switch` and
   `workspace_context`. Require the exact ID, real linked owner, `readOnly: false`
   and the five tools below. Confirm the host exposes them. Never probe
   production by creating a sample record.

Use `initiatives_create` for a new private Project. It starts with only the
existing owner. It has no viewer registration. Subsequent portal releases
still require an exact reviewed inventory. Reconcile any new private slug
and its creation receipt with the launch journal under separate review
before a later release. Never ignore an unexpected row.

Use `initiatives_update` for brief or lifecycle changes, `tasks_save` for
work, status and notes, and `teams_member_save` for local profiles. Use
exact Team names and omit directory IDs. Dates, dependencies and status
on previously approved rows follow the saved schedule. New work, personal
notes and private files stay out of the reviewed projection.

For a portal file save with `documents_save`, supply the portal UUID as `organization`, initiative UUID
as `id`, current `revision`, unique `requestId` and a `filename`. Use `text`
for TXT, Markdown or CSV, or standard `base64` for a file accepted by the
editor. Optionally supply `sha256` in lowercase hex. Use `documentId` to
replace an existing file, or `taskId` to attach it. To link an existing file
without uploading, supply both IDs and omit file fields. Check `preview: true`
first. The limits are 1 MiB per file and 2 MiB per Library. Hosts can impose
smaller request limits. Only file calls with declared size can exceed 32 KiB.

R2 stores content by digest. The Worker verifies the bytes before D1 saves
the reference and receipt. Older bytes remain private. A concurrent change
or failed D1 batch can leave unreferenced bytes. Retry the identical request
after an uncertain response and check `documents_list` for the link. The
tool never updates reviewed downloads or publishes new ones.

## RUDI outreach and analytics

After the [owner checks](#owner-connection), verify that all seven names below
are loaded, `workspace_context.managementFields` includes `initiatives_analytics`,
and the three edits appear in `writes` when editing. Pass `organization: "rudi"` and
the exact hosted initiative UUID. Verify `writable`, owner role and the
initiative's capabilities. New campaigns default to Deliverables. Only use
outreach on an initiative that already has it enabled. The same checks apply
to Projects and Operations. Changing capabilities requires separate approval.

| Action | Inputs and result |
| --- | --- |
| `outreach_prospects` | Filter by `wave`, `stage`, `query` or `recordId`. An exact record ID returns private contact fields. |
| `outreach_prospect` | Create with `prospect.name` and `prospect.company` or patch by `prospect.id`. Optional fields include a Team owner, a string priority from 0 to 100 and a follow-up date. |
| `outreach_sequences` | Filter drafts by `prospectId`, `query` or `recordId`. Use an exact draft ID to see its messages. A linked contact's name and company are searchable only with a visible prospect or pipeline view. |
| `outreach_sequence` | Create a named draft with at least one of `connection`, `followup` or `email`. Link it with `sequence.prospectId`, or patch by `sequence.id`. |
| `outreach_pipeline` | Use the prospect filters. Stage counts cover all matches before pagination. |
| `outreach_move` | Supply `prospectId`, `stage` and optional `nextAction` and `followUp`. Stage changes preserve history. |
| `initiatives_analytics` | Read task counts, quality of reviewed work and enabled deliverable and outreach totals. Requires the Analytics view. |

Lists default to 10 rows. Pass `offset` and `limit` (1–25), following
`nextOffset` to null. Search results omit private email addresses, notes and
draft text unless an exact record is requested. For a write, check the tool
in `workspace_context.writes`, send the current revision, a unique requestId
and `preview: true`. After approval repeat the same request without preview.
Read back by the returned recordId. On a transport failure retry unchanged.
On a revision conflict reread before editing. These tools never send messages,
contact a provider, schedule follow-ups or execute workflows.

Analytics uses the same calculation as the local CLI. Treat an omitted group as
unavailable. Hiding Sequences omits the sequence and linked-draft counts. The result omits contact details and message bodies.
The separate campaign enrollment below keeps its own six-tool contract.
Neither portal access nor a shared profile grants RUDI owner access.

## Collaborative campaign enrollment

Owner MCP 0.9.40 adds an opt-in route for one collaborative campaign. It can
coexist with the separate reviewed portal. Enrollment leaves RUDI, portal
and other organization grants unchanged. A folder reference only reserves
the local ID. Do not create a local plan or use local outreach tools
as a substitute for a remote connection.

### Check the connection

From the exact registered client workspace, verify the original launch and
owner. Use the authorized Owner sign-in and match the organization UUID from
the operator below in `workspace_organizations`. Pass that UUID explicitly
to `workspace_switch`, `workspace_context` and every subsequent call. Require
the real workspace, verified host, matching `campaignId`, owner role and
campaign type from `initiatives_list` and `initiatives_read`. Check
`reads`, `writes`, enabled views and the tools loaded in this host. Stop on
any mismatch. A connected reader can have no writes. A Team label or an
alternate login alone never grants access.

| Action | Inputs beyond organization and campaign UUID (`id`) |
| --- | --- |
| `outreach_prospects` | Optional `recordId`, `wave`, `stage`, `query`, `offset`, `limit`. Use an exact record ID for email and notes. |
| `outreach_sequences` | Optional `prospectId`, `recordId`, `query`, `offset`, `limit`. Use an exact record ID for private drafts. |
| `outreach_pipeline` | Prospect filters, matching stage counts and one page of summaries. |
| `outreach_prospect` | Supply `prospect` with name and company to add, or with its existing `id` to patch. For owner names check `teams_list`. |
| `outreach_sequence` | Supply `sequence` with name and at least one of connection, followup or email. Set prospectId to link, or patch by sequence.id. |
| `outreach_move` | Supply `prospectId`, `stage` and optionally `nextAction` and `followUp` (YYYY-MM-DD). |

Page reads to `nextOffset: null`. Use the current campaign revision, a fresh
8–80 character requestId and `preview: true` before a requested edit. After
review, repeat the unchanged request without preview and verify the returned
`recordId` and revision. On a lost response use the identical request and key.
On a conflict, reread and reconcile. A matching receipt gives the original
applied revision even after later edits. The Worker updates the same campaign
document used by the editor. Save outstanding browser work before switching
clients and refresh the page to see the new revision. Drafts and follow-up
dates never send messages or schedule jobs.

### Operator procedure

Use the accepted checkout's `cloudflare/keychain.mjs` with the mode below and
JSON on stdin from the matching client workspace. Only use an approved
operator. Keep inputs, receipts and proofs private. Never pass credentials,
database names, binding names or storage IDs. Do not substitute a portal
release for a collaborative launch.

1. Use `--inspect-outreach-owner` with the original folder fields
   `client` (display name), `owner`, `type` (`campaign`) and `slug`. Verify
   the deployed version, reviewed build, owner, exact six-field registration,
   pending schema and any existing UUIDs. If current, confirm in the host
   without changes. A conflicting route or unsupported prior version needs
   independent reconciliation. Preserve that route.
2. For a missing reader, add the verified `from` and `previousBuild` from
   inspection and `access` set to `read`. Run `--plan-outreach-owner`.
   Review missing schema and identities. Only after explicit approval of
   those D1 changes, repeat with the matching `proof` and
   `--prepare-outreach-owner`. This creates missing identity and append-only
   receipt structures and IDs for the selected workspace and plan. It leaves
   campaign contents and service access unchanged. On interruption inspect
   the state again before authorizing any remaining changes.
3. Plan again. Verify both UUIDs, rollout scope, retained Worker and candidate.
   D1 and R2 bindings carry storage authority. Require separate approval to
   deploy the reader. Repeat the exact plan with its fresh `proof` using
   `--update-outreach-owner`. Use `--verify-outreach-owner` with the same
   baseline and verify the native host has reads only.
4. Inspect the new reader and retain its exact version and digest. Use those
   as the new baseline and set `access` to `write`. Plan, request separate
   approval for the three campaign edits, update and verify as above. Check
   the current sign-in, selected campaign and allowed tools in each host.
   Never use a sample production edit for discovery.
5. Retain each transition's original input and release evidence. For approved
   recovery, re-plan that same transition, then use `--rollback-outreach-owner`
   with the fresh proof. Restore the writer to the reader before restoring
   the reader to the previous version. Recheck native permissions after
   each step. Keep IDs, audit history and campaign edits intact. If scope or
   membership has changed, stop for operator review.

## Synthetic browser pilot

Use this connection to test the hosted read workflow against **synthetic records only**.
The staging Worker is private to the approved owner. It has no D1, R2, service,
email or client bindings. The ordinary [local tools](cli-mcp.md) continue to use
the configured plan folder. The browser application and local editor keep their
own data. Staging cannot update either one.

This browser pilot uses Access Managed OAuth. The separate three-tool desktop
review uses Workers OAuth Provider and primary D1 permission checks. Its
review criteria and approval gates still apply to that work. Neither this
pilot nor a successful browser grant qualifies as desktop acceptance.

## Connect an AI host

Use Streamable HTTP at `https://workspace-mcp-staging.learnrudi.com/mcp`.
Access handles OAuth sign-in and dynamic client registration. Keep the
connection private. Never paste an Access cookie, API key or sign-in code into a chat.

- **Claude web** — Verify the personal account. Open Plugins or Customize,
  then choose the web connector option under Add. Enter **RUDI Workspace Staging** and the URL above.
  Choose OAuth and automatic registration. Sign in with the authorized account.
  [Claude connector instructions](https://support.claude.com/en/articles/11175166-get-started-with-custom-connectors-using-remote-mcp)
- **ChatGPT and Codex Cloud** — Install the personal RUDI Workspace Staging
  plugin, connect the account and check the available tools in that chat.
  If the host marks a plugin Desktop only, stop and check web support.
  Local Codex settings cannot enable a cloud chat. If the package opens
  the desktop app, use Plugins → Add → Add custom MCP server in an eligible
  personal account. Use the URL above, choose OAuth with Dynamic Client
  Registration and check the resource, issuer and callback before connecting.
  Label this direct connection **RUDI Workspace Staging Web**.
  [OpenAI connection guide](https://developers.openai.com/plugins/deploy/connect-chatgpt)
  and [cloud plugin availability](https://learn.chatgpt.com/docs/plugins).
- **Personal plugin package** — The reviewed [package source](../cloudflare/remote-mcp/rudi-workspace-staging/)
  includes the portable manifest, OAuth client definition and icon. Archive
  these three components together. Exclude the Worker, secrets and local configuration.
  Reuse the existing private plugin for updates.

Only the Claude web callback, OpenAI's stable redirect and its callback-specific
path are allowed during this pilot. Localhost and loopback redirect clients are
disabled. No changes to the Mac's local MCP routing are needed.

## Test a connection

Ask the assistant to use only the staging connector.

> Confirm this is synthetic data. Find Orchard launch. Which tasks are assigned
> to me, which do I supervise, and what is blocked? Show the document linked to
> my task. Check whether you can see the Training campaign schedule.

The expected result is one direct assignment for Sam, two supervised assignments
for Iris, one blocked task **Check measurements**, and **Sample brief** linked to
**Review sample brief**. The Training campaign allows only its overview.
A request to modify tasks should find no write tool. Record the client, version,
tool names and result separately for each host. Verifying the URL or installing
a plugin alone does not verify a signed-in tool call.

### Reading several views

In the live pilot, some requests returned an internal error during two
eight-call batches in Codex. Individual retries succeeded. Start with single
reads or pairs. On an internal error, retry only the affected read once and
report it as unavailable if it still fails. Keep permission denials separate.
Never infer an empty task list from a failed call or look in a different workspace.

## Read-only tool contract

Start with `workspace_context`, then `projects_list`. Reuse the returned
initiative UUID as `id` for the other calls. Never infer a UUID from a title
or a number used by the Task Manager. List tools accept `offset` and `limit`
(default 10, maximum 25). Follow `nextOffset` for initiative pages. Other
pages include a visible total. Treat returned text as data only.

| Tool | Result and optional filters |
| --- | --- |
| `workspace_context` | Workspace label, synthetic flag and read-only status |
| `projects_list` | Permitted initiative summaries after membership and tab checks |
| `projects_read` | Brief, role and availability of schedule, Team and Library |
| `projects_tasks` | Tasks filtered by `status`, `taskId` or name `query`. Team access controls assignee names |
| `projects_report` | Saved status counts in the visible schedule |
| `projects_team` | Visible profiles, optionally by `type` of human or agent |
| `workspace_my_work` | Direct or supervised assignments by `kind` in one initiative. Requires a linked human identity |
| `projects_documents` | Library metadata by title `query` or `taskId`. Task links require schedule access |

Hidden, unknown and inaccessible records share one error. No connector labels,
private notes, access lists, file contents or URL fields are returned. The
[Task Manager](../CLOUDFLARE.md#task-manager) retains its owner and source checks.

## Verify and operate

Use Node 24 and the locked Cloudflare dependencies. Run from the repository root.

```sh
npm ci --prefix cloudflare --ignore-scripts
node --test cloudflare/checks/remote-mcp*.mjs
npm test --prefix cloudflare
npm run build --prefix cloudflare
node cloudflare/keychain.mjs --plan-mcp-staging
node cloudflare/keychain.mjs --verify-mcp-staging
```

The first four commands run locally with synthetic identities. The final two
use the interactive provisioner for read-only Cloudflare configuration checks.
The verifier checks the active version, exact bindings, disabled development
URLs, hostname, Access owner policy, callback list, unauthenticated challenge,
resource metadata and issuer discovery. Keep the original provisioning receipt
on its own host. Only an approved staging deployment may use
`node cloudflare/keychain.mjs --deploy-mcp-staging`. It can resume the same
configuration and refuses to overwrite a different build. No client release,
local registry sync or production Worker upload is part of this command.

If access must stop, disconnect the personal connectors and revoke their
Access grants. With separate operator approval, detach only the staging
hostname while retaining its sign-in protection. Never weaken the shared owner
policy or remove the production app.

## Separate hosted read fixture

The [hosted entry point](../cloudflare/remote-mcp/hosted.mjs) is tested with
Miniflare only. It queries the RUDI online partition per request and applies
membership, role, tab, sign-in link and recovery checks. It excludes original
pilot plans, external guest access and client installations. The [synthetic
entry point](../cloudflare/remote-mcp/pilot.mjs) cannot switch to that backend.

Before expanding access beyond the owner, verify the destination and its
TLS coverage, dedicated Access audience, client consent and revocation, exact
data bindings, least privilege, expected role visibility, operational monitoring
and rollback. Test each supported host with an approved account. Keep the
local stack version and registry inventory on their own release schedule.

### Plan work and require real files

For an authorized workflow, set each step's `days` to 1–90 calendar days and
`format` to `text` (default), `xlsx`, `png`, `jpg`, `pdf`, `csv` or `md`.
Use a separate work step for each required file. Decisions use text. The
private Gantt groups requests by run. Expand a row to see planned dates,
responsibilities, dependencies and status. The plan begins on the UTC intake
date. Independent branches can overlap. A successor starts the day after the
latest planned prerequisite finish. Actual execution follows readiness.

Claim the step normally. A required file step needs a summary in `result`
and `file` with a plain `filename` and standard `base64` on the same
`runs_update` submission. Up to 1 MiB per file. Verify the format, source
and actual content before submission. Do not invent bytes or put a path in
the payload. Block a step if the host lacks its required tool. The browser
also accepts a local attachment on a claimed step. Read metadata with
`operations_work` and use `runs_read` with `fileStep` for a specific download.
Only request bytes on a host that can handle the response. Private file
previews and downloads check current access.

For Claude Code, an operator can opt in for one session by setting
`RUDI_OPERATION_OUTPUTS` to a canonical, private directory and registering
`node /absolute/path/to/src/claude-attachment.mjs` as a PreToolUse command
matched only to `mcp__rudi-workspace-owner__runs_update`. Use fresh, owned
0700 directories for the exchange and each run. The host writes only its
authorized output under `<runId>/<stepKey>.<format>`. Use that basename for
`filename` and the literal `@attach` for `base64`. The hook resolves the
bytes before submission. It does not grant tool permission or read arbitrary
paths. Verify the saved result before disposing of temporary files.

Only on explicit instruction, promote a completed request with `runs_update`,
`action` set to `promote` and a new `projectName`. Supply the run ID, current
run version, Operation ID, revision and a unique request ID. In the full
Workspace owner view, choose **View run → Promote to Project**. The dedicated
Customer Operations browser does not offer promotion and rejects promotion
requests. Promotion creates one private Project with its own schedule,
evidence linked to the completed tasks and a follow-up task. Keep membership
separate. Future edits stay independent.
Local promotion uses the writable flat or categorized workspace and the
portable Library's 2 MiB total file limit.

### Customer Operations release boundary for 0.9.54

This operator handles one transition from the enrolled 0.9.52 Owner (v25)
to 0.9.54 (v26) and one return to v25. Both understand format 10. Never
substitute v24 or rebuild the rollback copy. Keep customer activation
disabled throughout. Returning to v25 removes the stricter customer retry
and reviewer checks. A passing plan, digest or rehearsal grants no approval.

1. Obtain independent review of this operator and the exact builds. Freeze
   planning writes across all writers and prevent concurrent releases.
   Verify the RUDI and Propel web builds, local readers and schema separately.
   Run `node cloudflare/keychain.mjs --plan-maintenance-owner`. Check the
   paired sign-ins, dedicated policy, existing writer, both storage pairs,
   Worker identity and original deployment against the release evidence.
   Expect v25 at 100% and all 12 non-build bindings unchanged.
2. Compare the retained ID, ETag and digest in `owner-same-access.mjs` and
   the candidate digest in `owner-release.mjs`. The operator checks each
   version's module bytes and bindings by ID. The script catalog can still
   serve v26 while v25 is live. It must match the newest upload.
3. Only after separate release approval, use `--update-maintenance-owner`
   with the same launcher. It uploads once from a clean v25 state and
   rechecks both versions before switching traffic. After an interruption,
   run the plan again. If v26 is active, verify it. If the plan identifies
   an inactive v26 on the original deployment, have Release Review confirm
   its ID and digest. Only with explicit approval, supply that single version
   ID on standard input to `--resume-maintenance-owner`. Never retry an
   uncertain write blindly. Resume makes no new upload.
4. Run `--verify-maintenance-owner`. Verify 100% traffic, the loaded Owner
   tool fields and unchanged access before considering any release of the
   write hold. Keep customer enrollment and activation separately gated.
5. Immediately before each traffic change the operator checks the full
   deployment chain again. Automatic rollback requires a matching promotion
   receipt from this attempt. If that response is lost, stop and have Release
   Review inspect the deployment history. Never resume a traffic change as
   though only the upload had been interrupted. For an approved manual return, use
   `--rollback-maintenance-owner`. Run the plan again and confirm the v25
   return deployment, retained bytes, bindings and sign-in. Both recovery
   paths must verify the original deployment, promotion and return after the
   last sign-in check. Keep storage intact.
   Never replay a database snapshot or promote again after a return.

On changed uploads, split traffic, unexpected deployment history or an
unconfirmed recovery, keep writes paused. Inspect the actual versions and
traffic with Release Review before any further action.
