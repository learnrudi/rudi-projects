# RUDI Workspace Owner MCP coverage

Owner Worker 0.9.57 adds two [activity tools](agent-activity.md) for enrolled
RUDI initiatives. Use `activity_list` for recent events and `log_activity` for
one safe report. New supervised work uses `tasks_save.activityOutcome`.
On this build there are 58 tools, including 22 writes. The installed local
stack and other organizations keep their existing contracts.

All 34 preferred local MCP
names have hosted counterparts, including [outreach and analytics](remote-mcp.md#rudi-outreach-and-analytics).
The other 34 local names are compatibility aliases. For example,
`projects_prospect` and `outreach_prospect` select the same local action.
Hosted actions use explicit organization scope, hosted IDs and the current
owner's permissions. The CLI's folder commands and HTML export stay local.

The local build adds `initiatives_propose_version` for owner review and
`sectionEdits` on `initiatives_update` for one grouped structural save.
Approval and decline stay in the owner web editor.

Owner Worker 0.9.55 adds [version context](remote-mcp.md#initiative-versions)
on eligible RUDI reads. Supported edits can check the latest saved version
alongside the live revision. It adds no new tool or historical write path.

Owner Worker 0.9.42 adds selected Settings labels on exact task reads and
source relationships on authorized Library reads. The 54 tools, write
permissions and provider access are unchanged.

Owner Worker 0.9.41 checks [specialist reuse before creation](remote-mcp.md#staff-an-initiative)
and supports shared capabilities for agents on RUDI-owned originals. The
54-tool contract and original initiative content permissions are unchanged.

Owner Worker 0.9.40 adds [collaborative campaign outreach](remote-mcp.md#collaborative-campaign-enrollment)
for an independently enrolled campaign owner. It supports prospects, draft
sequences and pipeline moves. Only a separately approved writer can edit.
The historical checklist below predates this route.

Owner Worker 0.9.39 supports [assignment connector comparisons and single-project agent renames](remote-mcp.md#compare-connectors-and-rename-a-specialist).
Both actions use existing tool inputs. The portable CLI and registry package have a separate release cycle.

For 0.9.38 and later, follow the [per-host field check](remote-mcp.md#check-the-loaded-tools-in-codex-and-claude-code).
The RUDI Owner context reports server version and management inputs. Use the
selected initiative's permissions for access and check readiness separately.
A preview with local task dependencies returns the proposed prerequisite IDs,
outstanding work and readiness. No task changes until the confirmed save.

## 0.9.36 task management

On the 0.9.36 RUDI Owner connection, read `sections` with `initiatives_read`
and use `initiatives_section` to create or rename a section. A task can move
under another work parent or detach with an empty `parentId`. Use `kind`
for work, meetings, estimates and milestones. A milestone reads back as
`decision`. For external dependencies use `tasks_prerequisites` to check
both directions and `tasks_prerequisite` with a source initiative UUID and
task ID to change a link. Check `initiatives_report` with `detail: true`
for blockers, decisions, readiness and supervision. Preview authorized
edits at the latest revision, then verify the saved result from a fresh read.

See the [hosted task examples](remote-mcp.md#manage-sections-task-types-and-external-prerequisites). The historical checklist below predates these changes.

## Historical comparison

The connected Owner MCP covered **26 of 62 actions** in this December 28, 2026
review. The combined candidate covers **36 of 62**, counting the setup actions identified below. For day-to-day tasks
alone the candidate covers **9 of 10**. Deletion still requires the editor.

Each bullet below counts once. Related choices, such as the three initiative
types, count as one action. This checklist gives each action equal weight.
It excludes display preferences and infrastructure administration. It measures
the ability to perform an action directly with a tool. A client can also
calculate summaries from the records it can read.

| Area | Connected | With candidate | Actions checked |
| --- | ---: | ---: | ---: |
| Workspace navigation | 5 | 5 | 5 |
| Initiatives and units | 4 | 7 | 8 |
| Day-to-day tasks | 8 | 9 | 10 |
| Hierarchy and scheduling | 2 | 5 | 9 |
| Team and access | 5 | 5 | 8 |
| Library | 2 | 4 | 10 |
| Campaigns, operations and reporting | 0 | 1 | 6 |
| Customization and publishing | 0 | 0 | 6 |
| **Total** | **26** | **36** | **62** |

## Business unit cleanup candidate

The 0.9.32 Owner Worker adds `business_units_preview` and `business_units_apply`
for RUDI and extends `business_units_list` with writable assignment counts and
an archive filter. It supports creating, renaming, merging, retiring, restoring
and deleting empty archived labels. The original comparison above predates
these controls. Verify availability in the connected session before editing.
See the [review and approval process](remote-mcp.md#manage-rudi-business-units).

The Owner MCP now counts all assignments visible to the RUDI owner, including
originals and client-labeled RUDI plans. Check `canAssignBusinessUnit` and
`canChangeStatus` for these two actions. `writable` continues to govern
content edits. A client label never grants access to another organization.

RUDI Team management includes `directory_merge_preview` and
`directory_merge_apply` for an owner-reviewed identity. Directory search
supports exact skill and connector labels, archived membership and explicit
profile ID reuse. Verify both merge tools and the new directory fields in the
connected client before relying on them.

## Which tools to check

The connected baseline advertised 16 tools. The 0.9.31 candidate has 29 tools with 21 reads and 8 writes.
It adds `business_units_list`, nine Operations tools and three setup tools.
The 62-action comparison keeps the same denominator. It excludes new
workflow and run controls, multi-initiative preview and receipt recovery.
Partial support counts where the listed creation or attachment is possible. Check
`initiatives_create` and `initiatives_update` for `businessUnitId`, and
`tasks_save` for `task.parentId` and `task.comment`. A deployment or a
client refresh may change the available schema. Check the actual tool list
and the selected organization's write access before acting.

Use the [Owner MCP guide](remote-mcp.md#owner-connection) for examples.
The [server registrations](../cloudflare/remote-mcp/owner.mjs),
[edit fields](../cloudflare/remote-mcp/owner-changes.mjs) and
[read projections](../cloudflare/remote-mcp/reads.mjs) define the hosted contract.
This comparison assumes an owner with access to a writable RUDI initiative.
Other memberships, portals, tabs and initiative types can narrow the options.

## Documents

In 0.9.38, writable RUDI initiatives support direct HTTPS Library references,
metadata edits and task link or unlink by stable IDs. File bytes stay in place.
Use the [private content guide](remote-mcp.md#manage-private-library-items-deliverables-and-links)
for the inputs, portal boundaries, deliverables, Overview links, connection
labels and placement fields. Use the web Library for RUDI uploads and removal.

## Historical action checklist

### Workspace navigation

**Existing support**

- Choose a configured organization
- List and filter initiatives
- Read an initiative brief
- Count tasks by status
- Find my assigned and supervised work

### Initiatives and units

**Existing support**

- Create a project, campaign or operation
- Edit the brief and dates
- Choose campaign tools
- Pause, archive or restore automatic status

**Added in the candidate**

- List business units
- Assign, change or clear a business unit
- Enable and name approved units during setup

**Outside the Owner MCP**

- File an initiative under a client

### Day-to-day tasks

**Existing support**

- Search and inspect tasks
- Create a task
- Edit its name, dates or section
- Assign, share or unassign work
- Change status or mark Done
- Replace notes
- Append to notes
- Read comment history

**Added in the candidate**

- Post a comment directly

**Outside the Owner MCP**

- Delete a task

### Hierarchy and scheduling

**Existing support**

- Edit an existing subtask
- Check dependencies and readiness

**Added in the candidate**

- Create a subtask under a parent
- Edit local dependencies and add cross-initiative prerequisites on setup tasks
- Create milestones or meetings in setup

**Outside the Owner MCP**

- Move or detach a subtask
- Manage sections independently
- Set recurring schedules
- Record completion dates and review outcomes

### Team and access

**Existing support**

- List teammates
- Search the directory
- Create or edit a profile
- Reuse a directory profile
- Read a teammate’s inbox
- Review skills and suggested teammates with `workforce_catalog` and `teams_recommend`
- Preview and apply [Workforce management](remote-mcp.md#workforce-management-for-the-rudi-owner) with explicit review
- Group related initiatives into Programs
- Check assignment policies, source lifetimes and withdrawal history

**Outside the Owner MCP**

- Invite or grant sign-in or provider access
- Change tab permissions
- Revoke a provider login

### Library

**Existing support**

- Search document metadata
- See task attachments

**Added in the candidate**

- Add an HTTPS link during setup
- Link new or existing Library items to tasks during setup

**Outside the Owner MCP**

- Read contents or retrieve a URL
- Upload a file
- Organize folders
- Edit document metadata
- Remove a document
- Share a file

### Campaigns, operations and reporting

**Added in the candidate**

- Create deliverables during setup and read their criteria

**Outside the Owner MCP**

- Manage prospects
- Edit outreach sequences
- Move pipeline stages
- Get detailed analytics
- Set operation data sources

### Customization and publishing

**Outside the Owner MCP**

- Change branding
- Customize tabs
- Manage Overview links
- Read the activity log
- Export a plan
- Publish a reviewed timeline
