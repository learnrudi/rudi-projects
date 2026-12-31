# RUDI Workspace

**Where people and AI teammates get work done.** RUDI stands for Responsible Use of Digital Intelligence.

RUDI Workspace organizes work into three types of initiatives. Projects cover defined outcomes, Campaigns coordinate deliverables and outreach, and Operations handle recurring work. Operations retain the saved type `role` for compatibility. Existing URLs, the stack ID and compatibility calls remain supported.

[Open the private workspace](https://workspace.learnrudi.com/) · [Try the public demo](https://demo.workspace.learnrudi.com/) · [Read the architecture and capability guide](docs/architecture.md)

The hosted application runs on Cloudflare. For an offline plan, open `index.html` directly in a modern browser. This standalone editor needs no account or server. A hosted copy and a local draft have separate histories.

## Workspace tools

The [remote MCP guide](docs/remote-mcp.md) covers authenticated RUDI owner reads and edits, and a separate read-only staging pilot with synthetic data.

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

For the online CLI run `rudi-workspace --help directory`. The separate `--owner` commands
`directory list`, `directory target` and `directory assign` use the hosted owner connection.
They require an authenticated host bridge or a short-lived owner token and never use
local folders, local plan copies or report-only sessions.

For a separately configured remote Owner MCP, use
`workspace_organizations` and `workspace_switch` within the host's authorized
organization. Repeat the returned `organization` ID on every operation.
Verify the selected workspace, `readOnly` and `writes` before a save.
Never substitute another organization on failure. The local CLI and stdio
server keep their original folder boundaries and do not provide these tools.

For RUDI Owner 0.9.51 or later, check the loaded tools and
`workspace_context.managementFields` first. Require `organization: "rudi"`,
the hosted initiative UUID, owner role and `writable: true`. Read
`initiatives_analytics` for visible totals. An omitted group is unavailable.
For outreach, verify the initiative has the outreach capability and the
relevant view enabled. Use `outreach_prospects`, `outreach_sequences` and
`outreach_pipeline` for filtered reads. Request an exact `recordId` only
when private details are needed. For `outreach_prospect`, `outreach_sequence`
and `outreach_move`, check `writes` and use the current revision, a unique
`requestId` and `preview: true`. Save only when authorized, then read back
the returned record ID. These tools never send messages or schedule work.
Separate campaign enrollment keeps its own access rules.

For RUDI Owner 0.9.38 or later, verify `workspace_context` and the loaded fields before
using these edits on a writable initiative. Send `organization: "rudi"`, the
initiative UUID, current revision and a unique request ID. Preview first and
read back by ID. Reuse an unchanged request on retry.

- Use `documents_save` with `document` for an HTTPS Library reference or a
  metadata patch. Use `tasks_document` to link or unlink by task and document
  IDs. Read `documents_list` by `recordId` or `taskId`. Upload files in the web
  Library. Portal file saves require separate enrollment.
- Use `deliverables_list` and `deliverables_save` for enabled outputs. For
  Overview links use `initiatives_read` with `includeLinks` and `initiatives_link`.
- Read `initiatives_connections` and edit `connections` on create or update.
  Use `teams_list` with an exact `memberName` for private agent details. Keep
  `connectors`, `context` and `permissions` on the supervised placement.
  Labels confer no authority. Never copy private notes to another placement.

On RUDI Owner 0.9.38 or later, read `sections` with `initiatives_read`
and use `initiatives_section` to create or rename a section. A task can move
under another work parent or detach with an empty `parentId`. Use `kind`
for work, meetings, estimates and milestones. A milestone reads back as
`decision`. For external dependencies use `tasks_prerequisites` to check
both directions and `tasks_prerequisite` with a source initiative UUID and
task ID to change a link. Check `initiatives_report` with `detail: true`
for blockers, decisions, readiness and supervision. Preview authorized
edits at the latest revision, then verify the saved result from a fresh read.

Check the active RUDI Owner schema with `workspace_context` after selection.
Compare `serverVersion` and `managementFields` with the tools loaded in this
chat. A matching tool count can hide missing fields. Refresh stale connector
definitions and verify the new session before writing. Keep permissions intact.
For a local dependency, preview `tasks_save` with `task.needs` set to the full
list of prerequisite task IDs in that initiative. Omit to preserve, or send
`[]` to clear. Check `dependencies.waitingFor`, then reread the saved task.
Never substitute a display name, another initiative's ID or a task comment
for a dependency.

If the Owner MCP advertises `business_units_list`, match the requested RUDI
unit by name and pass its `businessUnitId` when creating or updating a private
initiative. For updates, copy the current assignment revision from
`initiatives_read`. See [Choose a business unit](docs/remote-mcp.md#choose-a-business-unit)
for previews, clearing and conflict handling.

For writable RUDI initiatives, page through `tasks_list` to check dependencies.
Pass the exact `taskId` for notes and comment history. On supporting
Owner MCP versions, use `tasks_save` with `task.parentId` when creating
a subtask or `task.comment` to post directly in the thread. Use
`task.appendNote` to append evidence to existing notes. Check the latest
revision and read back the saved task. See the [task examples](docs/remote-mcp.md#create-a-subtask-or-post-a-comment)
and [Owner MCP coverage](docs/owner-mcp-coverage.md).

The hosted **RUDI Workspace Owner** connector lists the signed-in RUDI portfolio.
Use `initiatives_list` with `status` set to `Current` (default, excludes archived),
`Active`, `Completed`, `Paused`, `Archived` or `All`. Follow `nextOffset` until null,
including empty pages. Check `writable` for content edits. On original projects
and client-labeled RUDI plans, owners can change status or assign a business
unit separately when `canChangeStatus` or `canAssignBusinessUnit` permits that
action. Shared views stay read-only.
The local CLI and stdio MCP keep their folder scope and existing arguments.

### Set up a workspace from a conversation

With the [Owner MCP setup tools](docs/remote-mcp.md#review-a-workspace-setup-in-codex-or-claude),
an authorized owner can review multiple Operations, setup Projects, shared
specialists, tasks, Library links and workflows in Codex or Claude. Revise
the selection in chat and confirm the exact preview before saving. No run,
invitation, schedule or provider connection starts from setup.

### Reuse a team for each new request

In an Operation, choose **Overview → Manage workflows** to define a repeatable
process. Start a run for each request. In **View runs**, check the results,
retry blocked work or review a decision. A connected host such as Claude
can run the same steps through MCP. The [workflow guide](SHARING.md#run-a-workflow-in-an-operation)
includes an address example, staffing checks and recovery instructions.
Local workflows use file format 6, or 8 when a task has selected sources.
Use an editor and plan finder that support format 8 before sharing those local files.
Hosted workflows stay in their original
workspace and are excluded from plan exports.

### Follow a request across Workspace

Use `operations_discover` before selecting a specialist for an incoming
request. Read every page of 20 active workflow summaries, match the trigger
and input label, then verify the selected Operation and workflow version.
Ask if ambiguous. Never route across owners. An unavailable catalog is not
an empty result. Intake is manual or host-driven. No timer watches an inbox.

Every run is a separate request. **Tasks** groups the assigned steps and
their states by request. **Deliverables** tracks the expected outputs and
shows submissions. **Library** opens and downloads submitted text. Select a
row to inspect its evidence or prerequisites. Use **Refresh requests** to
pick up host changes. These private sections span all weeks, including past
runs. The weekly schedule, its counts and shared files stay separate.

Use `operations_work` with the Operation ID and optional `query`, `runId`
or `offset`. Each page has up to five groups. Task IDs bind a run and step.
Each deliverable links to its task and each saved document links to both.
Read the full result with `runs_read` and the document's step key. Work is
derived from versioned run records, so retrying a step cannot create extra
tasks. Never copy private results into guest-visible fields automatically.

For example, marketing can draft copy and a budget in parallel before human
approval. An inbox team can classify a message, draft a response and wait
for review. A property workflow can add a supervised finance step after
parcel research and require both finance and zoning before the final brief.
Add a specialist once to Team and update the workflow for new requests.
Use a separate Project when a request needs its own timeline and membership.

### Local tools

The 0.9.54 CLI supports `rudi-workspace initiatives list`, `initiatives read`,
`initiatives create`, `initiatives update` and `tasks save`. Inspect grouped
commands with `rudi-workspace --help initiatives create`. Prefer MCP names
`initiatives_list`, `initiatives_read`, `initiatives_create`, `initiatives_update`
and `tasks_save`. The short CLI verbs and `projects_*` names are compatibility
aliases for the same actions. Use only one name per edit. The restricted
report-only session still exposes only `projects_report`.

Use `teams_member_save` (CLI `teams member_save`) for profiles and `teams_inbox` (CLI
`teams inbox`) for direct assignments. Set `task.assignee` in `tasks_save` to the
full list of exact Team names separated by commas. Omit it to keep the list
or send an empty string to clear it. Confirm a human supervisor before
assigning an AI teammate. Assignments never launch agents or grant access.

Use `project`, `campaign` or `operation` when creating an initiative.
An Operation is stored as `role`. New campaigns default to Deliverables.
Select `"capabilities":["deliverables","outreach"]` to add Prospects, Sequences
and Pipeline. Older campaign records without capabilities keep Outreach.
Changing the displayed tools preserves existing records. Tool visibility
does not change access. Local commands never select a hosted plan by name.

Use the [CLI and MCP reference](docs/cli-mcp.md) for the shared local commands. Read initiative labels, edit a connector or source description, group teammates, search the Library and link existing documents to tasks. The [worked example](SHARING.md#library-and-connection-tools) shows how to verify each edit. Use `rudi-workspace --help <command>` to inspect the exact input schema without opening a plan.

| Guide | Use it for |
| --- | --- |
| [Local plans and sharing](SHARING.md) | Local folders, CLI and MCP configuration, revisions and file compatibility |
| [Cloudflare](CLOUDFLARE.md) | Sign-in, permissions, hosted records, deployment and recovery |
| [Release checks](docs/release-checks.md) | App and registry consistency, tests and adoption |
| [Contributor instructions](AGENTS.md) | Shared development rules for Codex and Claude Code |

## Local workspace folders

For a client that has adopted v2, select `workspace/initiatives/` as the categorized root. A `hosted.json` folder reserves the ID for the signed-in web editor. Keep its documents private. Never create a local plan for that ID or use the link as authorization.

Use the [workspace file tree](docs/workspace-tree.md) to create, list and edit Projects, Campaigns and Operations in one private folder. Each initiative has one `initiative.rudi.json`, a README and folders for documents, research, deliverables and activity. Use `--workspace-tree --direct --dir <root>` for this layout. Existing plans keep their original paths. Browser drafts and online saves stay separate.

## Workspace 0.9.19

Campaigns and Operations use the Projects overview. Select progress to filter tasks, an avatar to open a teammate or a row to inspect the work. Campaigns include follow-ups and a pipeline shortcut. Operations use the selected week for progress, responsibilities, upcoming work and deliverables.

Open **Settings** to edit **Dates & brief**, **Customize tabs**, **Branding** or **Connectors and data sources**, or to read **Task Manager**. Use the back arrow, browser Back, Escape or Cancel to return to Settings. Confirm before discarding edits. Save applies the change and closes the dialog. The × closes Settings. Direct shortcuts still open just the selected screen.

**Branding** previews the name, logo, header and accent colors. **Task Manager** shows recorded progress, blockers and handoffs. Checks stop when you leave the report. Hosted owners can find saved changes under **More → Activity log** when enabled.

Open the initiative’s **Settings → Connectors and data sources** to record services and sources for this initiative. In **Team → AI teammate → Edit profile**, choose skills such as RUDI Router and select relevant sources as data context. You can search, add a label or edit existing text. Context is saved with the teammate. Editing initiative settings leaves those assignments intact. Older profile connector notes remain under Settings for reference.

Labels do not connect providers, grant permissions or run tools. The owner controls setup. Team viewers can see context included in a profile. Keep credentials out of these fields. Connection labels require at least format 5. Upgrade all editors and tools to 0.9.19 before adding these labels. Plans without them keep their original format.

## Workspace 0.9.18

[Open RUDI Workspace](https://workspace.learnrudi.com/) for the private dashboard. The sign-in screen identifies RUDI Workspace, the owner editor or shared guest access. Existing bookmarks still use their original sign-in rules. Use the [public demo](https://demo.workspace.learnrudi.com/) to try sample projects, campaigns and operations. The [earlier demo address](https://rudi-projects-demo.pages.dev/) keeps its own local drafts. New internal invitations use the workspace hostname. Guest invitations retain their separate protected address. Demo edits stay in the original browser until you choose **Save online** and confirm the copy.

## Workspace 0.9.17

The release settings live in `scripts/product-brand.json`. To propose a different product label, tagline or main subdomain, edit a copy of the JSON and run `node scripts/configure-brand.mjs path/to/copy.json`. The name follows the RUDI wordmark. Run `node scripts/configure-brand.mjs --check`, rebuild with `node scripts/package.mjs`, inspect the changes and run the tests. The command edits local source only. DNS, Access, registry distribution and organization domains require separate checks.

## Agent skills

For an enrolled working directory, the [Codex connection](tools/codex-progress/README.md) links authorized work to a Project, Campaign or Operation. The owner dashboard checks for changes in the background while Organization is visible. The activity feed stays off Overview. A checkpoint records an observation. Manager verification and separate permission are required to mirror a task status.

| Example in Codex | What the agent does |
| --- | --- |
| `$rudi-workspace` | Lists initiatives in the active organization and routes follow-up requests. |
| `$rudi-initiatives open Launch Plan` | Verifies the match before opening it. Also supports list, find, create and edit. |
| `$rudi-initiative-manager review the selected team` | Checks the adaptive team. Changes require authorized work and a verified selection. |
| `$rudi-task-manager what is blocked?` | Reports on the selected initiative without editing it. |

Workspace is the primary operator. Install companions with
`rudi install stack:rudi-projects --with-related-skills`. Use
`$rudi-workspace` or its shortcut `$rudi-workforce`. The older skill shortcuts
`$rudi-project` and `$rudi-projects` are retired.
The `rudi-workspace` CLI keeps `rudi-projects` available for existing scripts. Existing
`projects_*` calls still work through compatibility aliases.
The agent host runs these skills within the user's existing permissions.

## Adaptive teams in RUDI Workspace

Workspace organizes initiatives by type. Projects and Campaigns cover targeted work.
Operations keep `role` as their saved type for compatibility. For each authorized creation or implementation change,
use the **RUDI Initiative Manager** skill (`rudi-initiative-manager`) with
the selected initiative. Check the existing Team on startup, on material
changes and before finishing. Reuse one verified supervisor and manager.
Keep regular specialties as Core and occasional ones as On demand. Preserve
existing responsibilities. The delivery agent can combine roles freely.
A read-only request, an unrelated conversation or a missing binding must
never trigger roster edits.

New projects start with a Project Manager, campaigns with a Campaign Manager
and operations (stored as `role`) with an Operations Manager. All three use
`rudi-initiative-manager`. Reuse existing manager names and assignments.
When the human is confirmed,
`initiatives create` accepts `supervisor` as a display name on supporting writers. With
an older writer, verify the result and use revision-checked `member` edits.
Leave missing supervision at Setup required. Reconcile existing initiatives
only during authorized work. A profile grants no access or execution.

## Explore the examples

In [Personal](https://demo.workspace.learnrudi.com/workspace?personal), type a title under **My tasks** on the Overview and press Enter or **Add task**. Projects and routines are optional. Use **+ New** to start a task, project or daily routine. **My tasks** lists all tasks and routines, including completed ones. Daily routines reopen the next day. Personal entries stay in this browser profile, where anyone using it can see them. They are excluded from Work and **Save online**.

Open [Personal projects](https://demo.workspace.learnrudi.com/workspace?personal#projects) and select a project name or **Gantt** for its timeline. Select **Tasks** for the same project’s task list. Both views use the Work editor and share dates, sections, notes and completion with the browser copy. A new project starts with a Tasks section. For older project tasks without dates, the chart starts them on the current day. Drag a bar or edit its dates in Task details. Standalone tasks stay in My tasks until you choose a project.

Select **Work** to return to the previous view. In an editable sample’s **Tasks** list, check a task to complete it or uncheck it to restore its previous status. Select the title to open the task sidebar.

[Try the public demo](https://demo.workspace.learnrudi.com/) without signing in. The homepage and [Workspace Overview](https://demo.workspace.learnrudi.com/workspace) show the same sample organization. Switch to **My work** to see assigned tasks and supervised AI teammates. Change the sample profiles under **Settings**. Choose **Portfolio** to browse Projects, Campaigns and Operations, **Team** to open a profile or **+ New** to start a browser draft. New drafts appear in the current tab’s Portfolio. Keep the draft URL or export a copy before closing the tab.

| Plan | What to try |
| --- | --- |
| **Project** · Build RUDI Workspace | Open the active task in **Up next**. Select a workstream to see its timeline, or open the release checklist in **Library**. |
| **Campaign** · Reach hiring teams | In Pipeline find Avery Chen, then look at the draft invitation in Sequences. Avery’s opening is the basis for the Operations example. |
| **Operation** · Inbox Coordinator | Select **Triage Agent** to see its skills, context, supervisor and limits. Open **Resolve exceptions** on Overview to find the refund decision and the missing order. Compare the four messages in Library with the drafts in Deliverables. |

[Open the public Portfolio Gantt](https://demo.workspace.learnrudi.com/portfolio) to compare all three sample schedules, including edits saved in this browser. Select a workstream to see progress, dates and its work items in the sidebar. Choose a work item for its details or **Back to workstream** to return. Try **All tasks** or **Milestones**, then choose **Open Gantt** to edit one plan. Use the title or the arrow beside **Portfolio** to change plans. The menu also includes **Edit initiative brief and dates**. On phones, open **View options** for filters and scale.

Select the RUDI wordmark to return to Overview or **Portfolio** to switch initiatives. On smaller screens, open **More views** for tabs that do not fit. The [examples gallery](https://demo.workspace.learnrudi.com/?examples) is still available from Settings, and the standalone editor opens there. Existing inbox links keep the original `role` identifier.

The examples use fictional teams and illustrative dates and statuses. The Project Library also links to real, public pull requests. Edits stay in this browser, separately for each example. Choose **More → Reset this example** to restore the original sample. **More → Save copy** downloads just the selected plan and its files. Shared plan pages, saved copies, reviewed viewers and Cloud have no example gallery. The examples send no messages, connect to no inbox and run no agents.

### Open the RUDI workspace

Choose **Sign in** in the demo header, or **More → Sign in** while working on a draft. Cloudflare Access takes you to the [private workspace](https://workspace.learnrudi.com/). The workspace has four tabs.

- **Overview** opens on **Organization**. Review Needs attention, Active teams, Milestones and Portfolio. Switch between upcoming and recently completed milestones. A confirmed sign-in or shared directory ID can group assignments. Matching names alone never establish identity. Select a task or milestone to reveal it in Tasks or Gantt. Operations include saved work across all weeks. Choose **My work** for your assignments, decisions and the AI teammates you supervise. A task shared by two of your AI teammates appears once.
- **Portfolio** groups **All Initiatives**, **Projects**, **Campaigns** and **Operations**. Use the dropdown beside search to switch between **List**, **Gantt** and **Library**. Initiative type, name, status and business unit filters carry across views. Only initiatives with access to that view appear. In Library, search document titles within the selection and switch between grouping by initiative and **Title A–Z**. Long groups show five titles with **Show all** for the rest. Open an initiative’s Library for its files. Where available, **Open full portfolio Gantt** opens the detailed chart from the unfiltered Gantt view.
- **Team** lists People and AI teammates. In the owner directory, expand an initiative count or filter to one initiative. Select a role, group or eligible human supervisor for that assignment. Use **Undo** to reverse a quick change, or edit details to record longer responsibilities. **Add to initiative** reuses a profile. It leaves invitations and sign-in permissions unchanged. If the team has changed, refresh before editing.
- **Settings** groups business units, your profile and access in one list. In **Roles & groups**, owners can add reusable labels to the Team menus. Labels describe work and confer no permissions. Choose **People & permissions** to review access and use the available invitation controls for an initiative. Owners can link their sign-in to their own team profile separately in each initiative. Linking affects **My work** and leaves permissions unchanged. The workspace owner can enable, create and rename business units. Assign or clear a unit directly in Portfolio. Switching units off preserves those choices.

On phones, **+ New** also contains **Import plan**. The menu at the top right holds your account details. On compact Portfolio rows, select **⋯** for access, last update and available business unit controls. Use the filters button beside Search to choose a unit. Wider screens show details in the table.

Choose **Clients** in the account menu at the top right or use the **Workspace** menu at the top left. The switcher lists only connected organizations. Selecting a name opens that organization’s private site in the same tab. After it verifies access, you’ll see its portfolio or its only project. Use Back to return to RUDI. Search, team assignments and portfolio totals stay within the current organization.

Open the account menu at the top right of the workspace to view **My profile**, open **Workspace settings** or **Sign out**. Use **My profile** to save a private display name, job title and photo. Your sign-in and team roles stay separate. Save edits in other tabs first. Confirming sign-out ends your session across apps on RUDI’s Cloudflare Access account.

**New** starts a separate browser draft. Choose **Save online** to review and add it to the workspace. Signing in alone leaves drafts and examples in the browser.

### Manage initiative status in RUDI Workspace

Select a status on **Overview → Organization** to open the matching Portfolio.
On phones and tablets, tap **All initiatives** or the current view name to
choose the type, status and business unit. Tap **Show** to apply the filters
or **Close** to leave them unchanged. The same panel includes **Portfolio Gantt**
when available. The magnifying glass opens search in the same toolbar.
On desktop, use **Status** beside search and the business unit filter.
**Current** shows everything except archived initiatives. **All statuses** includes them.

A Project or Campaign starts **Active** and becomes **Completed** when all its saved tasks
are Done. An empty initiative stays Active. Adding or reopening work makes it
Active again. Operations stay Active between requests until paused or archived. If schedule access is missing,
task-derived status is unavailable.

In Portfolio, open the **Status** menu in an initiative’s row to choose
**Paused** or **Retire initiative…** as the owner. On smaller screens, the menu sits
below the initiative name, beside its details. Read-only rows show the
status without a menu. Pausing keeps open work visible. Archiving removes it from
default Portfolio and Overview totals. Neither action changes tasks, grants,
or existing links. Filter by **Paused** or **Archived** and choose **Restore**
to resume automatic status based on the current tasks. The activity log keeps
a record of each change.

### Retire an initiative

In the hosted owner Portfolio, select **Status → Retire initiative…** for
a Project, Campaign or Operation. Choose a reason and, for consolidation,
replacement or duplication, a successor. Resolve open dependent tasks and
unfinished runs first. For each open task, identify an existing destination
task or record an explicit deferral or cancellation. Resolve manual handoffs
and approval gates separately. Review the team, files, schedules and local
directories, then choose **Preview retirement**. **Back** keeps your choices.
Only **Confirm retirement** saves the archive and its private activity entry.

This review records the handoff. It leaves source tasks, evidence, permissions
and destinations unchanged. An archived Operation leaves discovery.
Check external schedulers separately. Restore automatic status from the
**Archived** filter. Recheck handoffs before restarting work.
See [local entries and recovery](docs/initiative-retirement.md).

### Organize work by client

Under **Settings → [Manage existing client labels](https://workspace.learnrudi.com/#clients)**, the RUDI owner can choose **New client → New project** to create a private online project immediately. A client can have many projects. Search by client or plan name. Use **Add existing** to file an unassigned project, campaign or operation. **Move** changes its placement, including back to **Unassigned**. Only empty clients can be removed.

Client labels group work that RUDI owns. To review initiatives owned by the client, enter that organization’s workspace. Client names are private to the workspace owner. They do not grant access. Each plan keeps its own URL, team, invitations, Library and file links when moved. Review existing permissions before reusing work for a different audience. [Client organization and dedicated portals](CLOUDFLARE.md#organize-work-by-client)

### Save a browser draft online

In the [public demo](https://demo.workspace.learnrudi.com/), create a plan or open an example without signing in. **Save online** opens a private sign-in tab. The RUDI pilot owner can review the plan and choose **Save private copy**. Open the online version for shared edits. The original draft stays in its browser and does not receive online updates. Closing the sign-in tab leaves the draft intact.

To recover a draft from another browser, choose **More → Export JSON** in that browser and use **Import plan** in [your workspace](https://workspace.learnrudi.com/). On a saved online project with guest access, **Team → Add person** lets the owner add someone and grant access in one step. To require acceptance first, use **Share project → Create link** and send that link yourself. Guests verify their own email without a client organization. See [Share a project by email](CLOUDFLARE.md#share-a-project-by-email) for roles, revocation and setup.

On hosted plans, new tabs are private to owners until someone shares them in **Team → Manage access**. A saved choice applies only to the selected project and sign-in. A [hosted release](CLOUDFLARE.md#publish-a-hosted-release) updates registered organizations together and preserves their branding and access settings.

### Plan recurring work

Choose **New operation** to plan ongoing work. Enter the job description, add a section for each responsibility, then assign work and name the data sources on each task. The week selector follows local Mondays. Use the arrows to move forward or back and the calendar button to jump to any date since the operation began. Selecting a past week keeps it open until you move on. Reopening the editor returns to the current week. **All weeks** summarizes saved records. Dated custom items follow the selected week. Team, responsibility names and Library stay with the operation.

Use **Repeat** on a standalone one-day task or dated deliverable for weekdays, weekly work or the last weekday of each month. Each occurrence is independently editable. Repeats have no quarterly end date. Opening a week reads the saved schedule and fills in any missing occurrences without duplicating edits. New copies keep assignments and sources or acceptance criteria. Notes, links, review results and approvals start empty. Existing one-off work and started exceptions carry forward until resolved. Untouched planned repeats stay in their scheduled weeks. Use **More → Save copy** for a portable backup of local work.

**Analytics** shows task status, completions by day or week (grouped into longer periods for multi-year histories), work by assignee, responsibility or team type, and deliverable outcomes. When marking work Done, check **Completed on** and choose a **Review outcome** if a review took place. **Review completed tasks** also lets you record or correct a review later. Error rate is the percentage of explicitly reviewed completed tasks marked **Error found**. An unreviewed queue displays a dash. Reopening a task clears its outcome. Older completions without a recorded date use the planned finish, identified under the chart.

## Try the editor

Run `node scripts/demo.mjs` and open the printed root address (`/`) for the complete Project, Campaign and Operation gallery. Open `/projects` for **Building RUDI Projects**. This editable snapshot tracks [merged pull requests](https://github.com/learnrudi/rudi-projects/pulls?q=is%3Apr+is%3Amerged) #1–17 by their Eastern US merge dates. Filter Library by **Pull request** for the evidence. Brandon Z. Hoff is the sole human lead. Agent profiles illustrate responsibility for each area. They do not establish commit authorship or grant access. Branch checks, proposed review dates and pilot work are tracked separately. This example stays offline. All saved RUDI workspace plans have a private [activity log](CLOUDFLARE.md#activity-log-and-github-sync) under **More**. Project owners can also [connect a public GitHub repository](CLOUDFLARE.md#connect-a-project) for automatic merge updates.

Choose **Preview Cloudflare setup** under Project links or open the printed `/launch` address to compare new and existing clients, preview branding and access, and download a planning summary. This local preview makes no Cloudflare requests. To create a branded client page with a separate owner editor, choose [New branded client portal](CLOUDFLARE.md#branded-client-portals) in the live launcher. For an authorized live launch on the configured RUDI Mac, open **Launch Project.command** and follow the [Cloudflare operator guide](CLOUDFLARE.md). Its link expires when the demo stops. The other examples show a fellowship and an eight-year roadmap. Browser edits stay on that origin. Use **More → Save copy** to keep an editable file.

The sliders open project settings. The **⋯** menu opens More, including **Save copy**. Tab actions sit beside their headings. In Gantt and Tasks, use the schedule toolbar to add sections or work items. Narrow screens use icons with the same accessible names. Expand a decision to read its notes or tap its title to edit. In a project, select a team member’s initials on Overview to open their profile. Circles represent people and rounded squares represent agents. Select the extra member count to see the full team.

New projects start with the light RUDI header and the same navigation as Building RUDI Projects. Library, Decisions, Deliverables and Analytics follow the schedule. Change the logo and colors under Branding. Older saved layouts and campaign tabs keep their existing order.

In the brief, **Domain** describes the work and **Plan tools** controls the available views. A new campaign in the editor starts with Deliverables. Choose **Outreach** to use Prospects, Sequences and Pipeline, or combine both sets of tools. Operations keep Deliverables for recurring work. Turning tools off retains their records in the editable file. Anyone with that file can still read them.

For a social campaign created through the CLI or MCP, pass `"type":"campaign","domain":"Marketing","capabilities":["deliverables"]`. The `create` and `brief` commands accept `deliverables`, `outreach` or both in the array. New campaigns start with Deliverables. Older campaign files without explicit capabilities keep outreach. Open files that use these new fields in the updated editor.

Deliverables supports search, status and owner filters, and inline status changes. Open a completed task to record its completion date and review outcome. In Analytics, group work by assignee, section or responsibility. You can also compare people and AI teammates. Its completion chart uses planned finishes where actual dates are missing. The error rate counts reviewed completions only and excludes automatically completed parent tasks.

On a project Overview, select the completion percentage to see task counts by status. Select a count to filter the schedule. **Up next** shows available work and handoffs. Blockers and deliverables awaiting review appear first under **Needs attention**. Select any row to open the item, or select a workstream to open its schedule.

Open **Project brief** for the objective, exact dates, scope and success measure. **Resources** holds project links and a shortcut to project documents. Select **Edit brief** or the project title to change the dates. The default finish follows the starting month and covers three calendar months. Choosing **Project finish** saves a fixed date (the optional `endDate` in a brief). Select **Use three months** to return to the default. All scheduled tasks and milestones must fit. A finish that would leave one out is refused and nothing changes. Deliverable due dates are separate and can fall outside the range. Use **Fit project**, a preset, or a custom window to change the visible dates without moving work. When a bar in view depends on work outside the dates on screen, or that work depends on it, its row shows a count such as **1 linked ›**. The arrow points earlier or later. Hover for the names and dates. Filter by section, assignee and status in either schedule view. Matching subtasks keep their parent for context. Select **Clear** to restore the original tree.

Select a task title for details. **Assigned to** changes the human or agent (◇) doing the work. Choose **Unassigned** to leave it open. When replacing one of several people, everyone else stays assigned. **Status** in Tasks changes progress. A parent shows **In progress** when some subtasks are done and **Done** when all are done. Use **Apply** to save each change. Edit a person’s or AI teammate’s **Role** on **Team**. Assignments and roles never grant account permissions or run an agent.

When the window narrows or you use a touchscreen, open **View options** beside the dates or task count to search, filter work or expand and collapse sections. On phones, the same panel includes range and scale controls and **Show detailed rows** for repeat schedules and longer source names. In an operation’s Gantt view, change weeks above the chart. When space is tight, open the week menu and choose **Go to date**. Swipe the tab row to reach more views. In **Library**, select a file title to preview it. Use the row chevron for filing and edit actions.

Each section in Gantt and Tasks shows how many tasks are done, even when collapsed. The count includes subtasks, follows the selected week in an operation and stays the same when you filter rows. A check appears when every task in a nonempty section is done.

The filter bar only changes the rows in view. **All statuses** removes the status filter. Rows marked **Parent** show where a matching subtask belongs.

In **Team**, open a person and choose **Permissions**. Use **Hide all** and select the few tabs they need, or **Show all** to make every available tab visible. Newly visible tabs start at View. Existing Edit choices stay in place. Save to apply the changes. In a portable editor, **Save profile** changes only the preview. A host with individual access controls saves permissions separately for the signed-in account.

In **Team**, open a member and choose **Edit profile**. Use **Team group** to enter a section name or pick an existing one. Sections follow the first appearance of each group in the roster. Members without a group appear under **Ungrouped**. Clear all groups to return to a single list. Team groups do not grant access or assign work. In a reviewed export, include an approved `teamGroup` alongside the matching `name` and `role` in `workspace.team` to show that label.

In **Team**, switch between **All**, **People** and **AI teammates**. Select a member from Team or Overview to open their profile over the right side of the page. The roster stays in place, so you can select another member from the visible rows. On phones the profile fills the screen. Use the arrows to move through the filtered roster. Open a task and use **Back to member** to return, or choose **View assigned work** to filter the schedule. An operation shows work for the selected week or **All weeks**.

In Tasks and Gantt, use **Find work** to search visible section and task names. Combine search with the available assignee, status and document filters. On phones, open **View options**.

Open a task or subtask in **Tasks** or **Gantt**. **Previous** and **Next** follow the visible rows in order, including expanded subtasks. The position stays at the top while you scroll. When you edit a task, its actions stay at the bottom, even with Comments open. Use ↑ and ↓ outside fields, or press Escape to return to the current row. Save changes before moving on. If prompted, cancel the discard to keep editing.

Read **Notes**, open a title under **Links**, preview **Documents** or review **Comments**. Open **Task details** to change the name, status, assignment, dates and dependencies. New tasks start with these fields open.

Web addresses in Notes appear in Links without changing the note or adding Library items. **Add link** stages an HTTPS link with a title in the Library. It requires edit access to both the schedule and Library. **Save changes** keeps the link with the task. An attached link takes precedence over a matching address in Notes. Unlinking it leaves the Library item and any original text in place.

Save comments from the work item drawer. Deleting a task removes its comments and dependency links. Subtasks become independent tasks. Use **Undo** to restore the previous plan. In **Library**, create folders, add HTTPS links or upload files. A custom document type overrides the type inferred from a URL or filename.

On a saved RUDI plan with guest sharing, open **Team → Add person**. Enter a name and optionally a role on the team. For a new **Sign-in email**, **View only** starts with Overview. Choose **Contributor** to include Tasks and allow schedule edits. Expand **Visible tabs** to review or change what they can open.

| What you want | What to choose |
| --- | --- |
| Give access and email the link | Leave **Send invite** checked and choose **Save and send invite**. This requires a configured sender. |
| Give access without sending email | Uncheck **Send invite** and choose **Grant access**. Copy the link now or send it later. |
| Add someone for assignments only | Leave the email blank or select **Team only**. The plan saves their name and role without a sign-in or email. |

If the email already has access, check the saved tabs and choose **Save member** to link the profile. No new invitation goes out. [Hosted plans with preapproved sign-ins](CLOUDFLARE.md#per-project-tab-access) keep their existing approval rules.

Use **Team → Manage access** to preview and save tabs for each approved email. Open **Team → person → Permissions** to confirm the linked email or link an approved sign-in. Links and tab choices are separate for every plan. Choose **Hide all → Save permissions → Confirm hide all** to block all tabs until you restore them.

In a standalone file, **Project settings** stores an access profile per human. Choose Project owner, Contributor or View only and configure each tab. **Preview** simulates those choices on a temporary copy. Exit to discard preview changes. Anyone with the standalone file has its entire contents, including profiles, comments and hidden tabs. Use an authenticated host or a reviewed export for sharing.

## RUDI Task Manager

Open **Overview → Task Manager** or **Project settings → Task Manager** in a project, campaign or operation.
The panel reads the browser copy, a saved loopback plan or the saved owner report when [Task Manager](CLOUDFLARE.md#task-manager) is enabled. It reports
recorded progress, dependencies, decisions, deliverables and supervision.
It never updates the editor, saves reports or contacts an agent. A completed
task is a recorded status. Acceptance and deployment require separate evidence.

**Check now** compares with the prior check in this panel. For saved online reports, browser and loopback copies with one human
owner, choose an interval from one minute to one week. Polling
starts only on selection. It stops on close, loss of access or a change of
plan identity, name or owner. Sleeping devices and background tabs can delay checks.
The report stays separate from unsaved edits. Refresh the editor after
preserving drafts to see other workers' changes. Reviewed exports, permission
previews and the legacy managed editor do not expose the manager.

Try the [built-in skill](.agents/skills/rudi-task-manager/SKILL.md) from this
checkout with Node 24. The pilot reads the bundled **Building RUDI Projects**
example and compares completed PR tasks with local first-parent Git merges.
It never fetches or reads a live workspace. Use `--html` to print the editable
demo with its read-only report open. Git evidence is fixed at generation time.

```sh
node scripts/task-manager-pilot.mjs
node scripts/task-manager-pilot.mjs --html > output-preview.private.html
```

For an authorized saved project, substitute its verified folder and ID.

```sh
node scripts/projects.mjs initiatives report '{"id":"sample"}' --direct --dir /work/plans
node scripts/projects.mjs initiatives report '{"id":"sample"}' --direct --dir /work/plans --every 15 --checks 4
node scripts/projects.mjs mcp --report-only sample --direct --dir /work/plans
```

The second command checks immediately and three more times, fifteen minutes
apart. It prints a baseline followed by change reports in the foreground.
Control-C ends the session. No schedule is installed. The third command
exposes only `projects_report` for `sample`. It denies writes, discovery and
other projects. The ordinary MCP session still includes editing tools.

Run `python3 test/task_manager.py` with Python Playwright and Chrome to check
two browser tabs, mobile layouts, read-only polling and disconnects.

## Shared plans and MCP

### When a shared save fails

Keep the tab open. Unsaved edits stay in memory. After a temporary outage,
choose **Retry save** to submit the latest draft against the last confirmed
revision. If a save may have reached the server, a conflict stops the retry.
Use **More → Save copy** where available before reloading. Compare with the
latest plan and reapply only your intended changes. With restricted access,
keep permitted edits separately and check with the owner.

The hosted editor warns after a save reaches 90% of its 1,800,000-byte plan
metadata allowance. File contents have separate limits. For oversized or
invalid edits, correct the draft and save again. A support reference can
help the operator locate a failure without sharing plan contents.

See [Shared editing](SHARING.md) for private workspace selection, scoped CLI commands, registered project folders and MCP configuration.

## Historical integration

The [managed editor guide](MANAGED-TASKS.md) documents an earlier RUDI Cloud adapter. The current hosted product uses [Cloudflare Workers, Access, D1 and R2](CLOUDFLARE.md). Local CLI and MCP commands work on the configured plan folder.

## Task priority and retirement

In an open task, choose **Priority** and save. **Urgent** comes first,
followed by **High**, **Normal** (the default) and **Low**. Tasks keep their
section, parent, dates and status. Ties keep their order in the task list.
The Board orders each column by priority. A higher priority never clears a
dependency or grants permission to start work.

Choose **Retire task** when a change in scope makes the task unnecessary.
Enter a reason and your display name. Optionally choose a replacement from
this initiative. Review active subtasks and tasks that depend on it first.
Move those subtasks or change the dependencies before retiring the task.
The replacement link records where work went. It does not redirect dependencies.
Other initiatives see a retired prerequisite as unavailable and stay on hold.

Use **Filter by status → Show retired** to search history and choose **Restore task**.
On compact screens, open **View options** first. Restoring brings back the
original ID, assignment, dates, priority, comments and files. Retired tasks
stay out of active counts and inboxes. Retiring a recurring original stops
new dates. Existing occurrences remain separate. To defer a task, change its
dates. Reserve **Delete** for a task created in error.

## Task data sources

Open a task and choose **Data sources → + Add**. Select any mix of the initiative’s Settings labels and Library items, or choose **Clear all**. Choose **Apply** and save the task. Selected labels are visible to people who can see the task. They grant no provider access. A selected Library item also appears in Links or Documents for people with Library access. Clearing its source designation keeps the attachment. Unlinking it removes both relationships.

Operations show the column by default. In any initiative, use **More → Customize tabs → My work views → Show Data sources in the task list**. When the column is hidden, add the first source under **Task details**. Compact phone rows show a single line when a source is selected.

An authorized agent can read the selected connector and data source labels in the task’s `sourceLabels` and check `sourceTaskIds` on Library results filtered by task ID. The labels stay on the task if Settings later changes. Library references follow the item by ID.

## Workspace branding and Library

In **Tasks** and **Gantt**, a paperclip beside a task name shows how many Library files and links are attached to that task. Select the paperclip to see the linked documents, preview a file or open a link. Select the title to open the full task. Subtasks have their own counts.

Use the paperclip filter in **Tasks** or **Gantt** to choose **Has documents**, **No documents**, or **All tasks**. On mobile, open **View options** to find it. The selection carries across both views and updates as you link or unlink documents.

With edit access to both the current view and the Library, choose **+ Add documents** from the list. For a task with no documents, select the unnumbered paperclip to open the picker directly. On desktop, hover over the row or focus it with the keyboard to see this control. Choose **Link selected**, or use **Upload file** or **Add link** and choose **Add to task**. This saves the changes immediately. The task stays closed.

To remove a link in **Tasks** or **Gantt**, select the numbered paperclip and choose **Unlink** beside the document. The document stays in the Library and on any other tasks. The count updates immediately. Choose **Undo** to restore the link.

Open a task or subtask and choose **Documents → + Add documents**. Search the initiative’s Library, select one or more items and choose **Link selected**. You can also choose **Upload file** or **Add link** to create a Library item directly from the task. Save the task to keep both the document and its link. Cancel discards the draft.

In **Library**, use the paperclip filter to choose **Linked to tasks**, **Not linked to tasks**, or **All documents**. Each document appears once, even when several tasks use it. The filter is available when you can see Tasks or Gantt.

In **Library**, open a file or link’s three-dot menu and choose **Assign to tasks**. Search by task, section or assignee. Current assignments appear first. Check or uncheck tasks, then choose **Save changes**. Clearing every checkbox leaves the item in the Library.

Open linked files in the task drawer. In Library List or Grid view, select the task count beside a document. A single task opens directly. For several tasks, choose one from the list. Operations show the date of each occurrence. Both tabs must be visible to see the relationship and both must be editable to change it. A document can belong to several tasks. Unlinking or deleting a task keeps the document in the Library. Removing the document clears all its task links. New GitHub merge imports link each pull request to its corresponding task.

Task links require format 4, or format 5 when initiative connection labels are present. Update all editors, hosted workspaces and CLI installations to 0.9.16 or later before linking documents. Existing files have no inferred links. Connection labels require 0.9.19 or later even after the last document is unlinked.

Choose **List view** for document details or **Grid view** for cards and previews. In the initiative editor, folders start collapsed. Select a folder to show its files and links. Switching layouts keeps open folders expanded. Search and filters include items inside collapsed folders. Clearing them restores the folder view. The editor starts in List view and the reviewed online portal starts in Grid view. Each remembers its layout separately in this browser when storage is available. On phones, use **Filters** beside search to show folder, type and task link choices.

The grid loads visible PDFs, PNGs and JPEGs through the same access checks as the viewer. Your browser draws the first page or image without saving thumbnail files. External links show the provider and open only when selected.

Select a thumbnail, title or filename to open the Library viewer. Use the left and right arrows to move through files in the filtered list. External links open at their provider. Choose **Full screen** to expand the viewer, **Open in new tab** for a separate view or **Download** for the original. Press Escape to dismiss the search box or close the viewer.

For PDFs, use the thumbnails, enter a page number or scroll. Zoom, fit the page or fit its width. Use **Find in PDF** (⌘F or Ctrl+F) to search embedded text. Scanned images need a text layer for search. The browser renders the file locally with PDF.js. Hosted pages load the pinned renderer on demand from the signed-in site. File access and downloads still require Library permission.

PNG, JPEG, plain text, Markdown and CSV open directly. Word paragraphs, PowerPoint slides and Excel cells use extracted text. Images, macros and advanced formatting in Office documents are omitted. Download the original for full fidelity or if a preview is unavailable.

To give a partner files without a login, open a saved plan in the RUDI workspace as its owner. After the [one-time file sharing setup](CLOUDFLARE.md#one-time-file-hostname-setup), select **Library → Share**, choose an uploaded document or a folder, review the included files and expiration, then create and copy the link. Anyone with it can download those files. Future uploads and external links stay private to their existing audience. Revoke a link from the same panel. [Sharing guide](CLOUDFLARE.md#share-files-without-a-partner-login)

Use **0.8.0 or later** on every writer and reopen older editors before saving branding or documents. Each project or campaign keeps its own settings. An older writer can discard these fields.

Open **More → Workspace settings**. Choose the name, header and accent colors. The editor picks a contrasting header text color. Upload a PNG, JPEG or WebP up to 4 MiB. The editor fits it into 480 × 180 pixels and stores a PNG up to 256 KiB. Remove the logo to display the name, or restore the original branding.

In **Library**, open **+ Add** to upload a file, add a link or create a folder. Use the three-dot menu on a document to edit its title, remove it or choose **Move to** to file it under a section or folder. Filter by location and type or search by name, filename or link. Renaming a section updates its documents. Set a custom document type when adding or editing an item to override the inferred type. Use this build for all editors of a plan with section filing or custom types. Older editors can discard those fields. Link larger files using an HTTPS URL. A link leaves access with the provider. Uploads support PDF, TXT, MD, CSV, PNG, JPEG, DOCX, XLSX and PPTX. On the saved RUDI workspace copy, the owner can upload up to **50 MiB per file and 500 MiB per plan**. Files beyond the embedded allowance stream separately into private R2. Editable HTML and JSON exports retain authenticated links for those files. Download them individually before working offline. Other editors keep the embedded allowance of 1 MiB each and 2 MiB total per plan. Shared JSON saves are capped at 4,100,000 bytes. Treat downloads as untrusted. Keep private copies in the owning workspace.

The default viewer excludes these fields. For a reviewed workspace, add a `workspace` object to the private export profile. An empty object opens Overview with the reviewed schedule, lead teams and downloadable brief and activity list. Set `branding` to `true` only to approve the current identity, or supply a reviewed object with `name`, `header`, `foreground`, `accent` and an optional PNG data URL in `logo`. Supply `team` as a list of approved human `name` and `role` pairs. A mismatch stops the export. Supply `documents` as a list of approved `title` and HTTPS `url` pairs. No uploaded file is included. Review the entire HTML before sharing. A viewer file carries no authentication of its own.

## Shared editor controls

The editor and reviewed workspaces share the project Overview layout. Reviewers can filter approved work by status, open read-only task details, browse workstreams and key dates, and expand the brief. Scheduled reviews stay visible on Overview. Team shortcuts and the document link follow the viewer’s tab permissions. Private assignments, notes, comments, unapproved tasks and editor actions stay out of the reviewed data. Regenerate older HTML files to adopt the layout.

Reloading keeps the selected tab in that browser history entry. The app checks the current tab permissions first. If access has changed, it opens the first available tab. A new visit starts on the default tab unless the link selects a permitted one.

In a private export profile, `workspace.tabs` can narrow the read-only audience. If supplied, every omitted tab is hidden. For example, `{"overview":"view","team":"view","gantt":"view","tasks":"view","library":"view"}` enables the five reviewed areas. Use `"hidden"` to omit an area explicitly. Gantt and Tasks share the same approved schedule fields. Hide both to omit the schedule. Deliverables and Analytics remain private. The profile rejects write access and unknown areas. Everyone with a copy receives the same snapshot.

Approve additional Overview text with `workspace.strategy`, `workspace.target`, `workspace.sections` (title and body pairs) and `workspace.reviews` (meeting dates mapped to labels). Confirm the entire export, including names in free text. Library links retain their provider protections. Hidden tabs in the local editor are a layout preference only.

The seven project tab names follow the v1 authorization contract. A hosted frontend can pass a server decision and its contract validator to `decisionNavigation` in `src/visibility.mjs` for navigation. It returns no tabs on a denial or missing read mask. Use the server to project fields, recheck each action, and enforce changes in membership. This static export has no individual sign-in, invitation or write service.

## Start another project

1. Duplicate the blank HTML file into the appropriate project folder and give it a distinct filename.
2. Open the duplicate. Choose **New project**, enter a name and select the starting month. Use the project title to change those settings later. The dates of existing work must fit the chosen window.
3. In **Gantt** or **Tasks**, use the arrow beside **+ Task**, choose **Add section**, name the phase and save it. You can lay out all the sections first. In Gantt or Tasks, choose **+ Add task** on a heading, or use **+ Task** to pick a phase. Assign people, set dates and choose prerequisites under **Depends on**.
4. Drag bars to move tasks or drag an edge to change duration. Meetings and milestones have one date. A warning flags conflicting dates. Moving a task leaves other tasks in place.
5. Switch to **Tasks** to review or edit the same items. **Undo** reverses the last saved change while the notice is visible.

Open a task and choose **Add subtask**. For a task with children, you can also choose **+ Add subtask** below its expanded rows. It starts with the parent's dates and assignee. Dates, assignments and dependencies remain independent. A planned parent moves to **In progress** after the first completed subtask and **Done** after the last. Reopening a completed parent through a subtask resumes work. If you marked the parent **Blocked**, it stays blocked until all subtasks are done and returns to **Blocked** if you reopen one. A decision milestone always requires its own decision. Moving a parent to another section moves its subtasks with it. Use **Parent task** on a subtask to change its parent in that section or promote it to the top level. Empty sections remain available. Rename one from its heading.

In **Gantt** and **Tasks**, each section starts open and subtasks start collapsed. A parent’s count shows how many subtasks are done. Use its chevron to open one task. Choose a section in **All sections** to focus on it. On smaller screens or touch devices, open **View options** for filters and section controls. **Expand all** and **Collapse all** affect only the visible sections and their subtasks. Both tabs share these choices until reload. These controls do not change saved work.

Open a work item in **Gantt** or **Tasks** to see its details on the right. On phones the panel uses the full width. Close it with **Escape** or the close button to return to your row. Editors keep their task controls and Notes. Reviewed exports show the approved schedule and dependency links without editing controls.

Overview keeps the brief together. The active view scrolls between navigation and the status footer when needed. Team shows assignment counts. Analytics lists saved work in progress, blockers and open milestones with their owners. It does not monitor agent processes. Use matching versions of the editor and tools for consistent parent progress.

The Gantt and Tasks views give each phase a tinted heading and a matching color marker. Gantt bars use the same phase color. The seven colors repeat in the order phases first appear. A heading such as `0 · Research` keeps its own number. Status symbols and milestone diamonds remain distinct from the phase colors.

## Wait for work in another project

A task can wait for a task or milestone in another project in the same plan folder. Open the plan with the local editor, for example `node scripts/projects.mjs serve harbor --dir /work/plans`.

1. Open the waiting task and choose **Depends on**. Tasks in the same project stay in the list at the top.
2. Under **In other projects**, choose a **Project**. Search its tasks and milestones, then select each one this work needs.
3. Save. The form explains a choice it can't accept, such as a loop between projects.

Each prerequisite shows its project, due date, owner, the time it was last checked and one of these states.

| State | Meaning |
| --- | --- |
| Waiting | It isn't finished. This work hasn't reached its start date. |
| Blocked | It isn't finished and this work was due to start. |
| Overdue | It's past its due date and unfinished. |
| Complete | It's done. This prerequisite no longer holds the work. |
| Unavailable | It can't be checked, so the work stays on hold. |

A note appears when a prerequisite finishes on or after the day this work starts. Dates and saved statuses never change by themselves. Overview and Task Manager show held work as waiting, never as ready. If someone already marked it In progress, Task Manager lists it under both. Subtasks also wait for their parent's prerequisites.

**Gantt** and **Tasks** show the state under the title of each held row. If several prerequisites hold it, the row shows the most urgent: Overdue, Blocked, Unavailable, then Waiting. Point to the sign to see each one. A folded parent shows **Subtask · Other project** when a subtask inside has its own hold. Unfold it to see which. A subtask that only waits because its parent does says **Held with parent task**. Done rows show no sign. A folded section shows its usual totals, and the footer counts the work on hold, leaving out subtasks that only wait with their parent. Signs update when the page checks the other projects: on opening, after a save, when you return to the tab and every 40 seconds.

Choose **Open** to see the other task in a new tab. It opens that project's own editor at the same task, so changes you make there save to that project. Save a new prerequisite first to open it from here. If the other task can't be read, there is nothing to open.

Choose **Remove** to drop a prerequisite. Only the waiting task saves the link, so the other project never changes. Renaming either project or task keeps the link. If the other task is deleted, the link shows **Unavailable** until someone removes it.

Add and remove these links in the local editor, or let an agent do it with the [CLI or MCP tools](SHARING.md#prerequisites-in-other-projects). Editable copies, access previews and hosted plans can't check other projects. They show **Unavailable** with nothing to open, and keep the links when you save. Reviewed exports leave them out.

**Update every editor and tool before linking projects.** Releases before this one can't open a plan that has these links. They leave the file unchanged. See [Prerequisites in other projects](SHARING.md#prerequisites-in-other-projects) for agents, folders and file versions.

### Review a portfolio with dependencies

From the source checkout, pass the IDs of at least two existing plans. Only choose plans you may view together. For example, with `permits.rudi.json`, `dock.rudi.json` and `launch.rudi.json` in the selected folder, run

```sh
node scripts/projects.mjs portfolio permits dock launch --direct --dir /path/to/plans
```

Open the local address printed by the command. Keep it private. The combined timeline is read-only. Opening an individual plan or task goes to its normal editor. Stop the server with Control-C.

- In **All tasks**, a label below a task names its blocking project. Select that row and choose **Open source** under **Depends on** to go to the exact task. An unverified prerequisite stays **Unavailable** and has no link.
- When a prerequisite is due the day another task starts, the details show which comes first. **Pending decision** means the prerequisite is an unfinished decision milestone. The footer counts open same-day links across the portfolio, even when filtered. A shared date never clears a hold.
- **Holds up** counts direct unfinished tasks. Select the source to see **Downstream work**, including indirect effects and a link to each task. Completed work ends that path. A task reached by two paths appears once.
- Use **All dependencies → Blocked or waiting** to include all holds, including overdue and unavailable prerequisites and manually blocked tasks. Use **Blocked**, **Waiting**, **Overdue**, **Unavailable** or **Holding up work** for a narrower view. The status filter still uses the saved status. On a phone, open **View options** first.
- The portfolio rechecks on return and every 40 seconds while visible. A changed project list reloads the schedule. If access cannot be checked, reopen the portfolio to verify it. A hidden or out-of-range source can still affect the selected task when both plans are authorized.

See [hosted portfolio access](CLOUDFLARE.md#prerequisites-in-other-projects) for the owner-only view. Public examples and reviewed exports do not look up private projects.

## Keep important links on Overview

Choose **Add link** below the brief to save a title, a web address and an optional description. Use the arrows to change the order, or **Edit** to change or remove a reference. The first three links stay visible. Choose **Show all** for the rest. Opening a link uses a new tab and the provider’s existing permissions. Icons come from the editor, so saving a link never loads the site.

Private editable copies include links. Reviewed schedule exports omit them. Update all editors and plan writers to **0.7.0 or later** before adding links, since older versions can drop them on save. Reopen any older sessions.

### Initiative permissions

In the hosted editor, open **Settings → Manage access by email** and select an approved sign-in. Choose an initiative role, set the visible tabs, move them with the arrows and choose **Open first**. Preview the draft before saving. A preview is read-only. An explicit link to a visible tab takes priority over the opening preference. With Tasks and Board enabled, both layouts share one navigation tab. A Board-only grant opens directly on the board.

Owners retain organization controls. Managers can edit assigned initiative views and manage existing Viewers and Contributors through Team. Only owners can grant Manager access. Contributors can update scheduled work in their editable views. Viewers can read the shared views. Hiding all tabs blocks access to that initiative.

Portable Team profiles and local layout choices remain separate from hosted sign-ins. A change here does not grant CLI or MCP access.

## Review work across views

Viewer permissions apply separately to each initiative. In **People & permissions** choose **View only** for **Board** or **Calendar**. For a second portal initiative use **Settings → Organization sign-ins and initiative access → Edit tabs**. A person with both Tasks and Board uses the List and Board switch in Tasks. Board by itself opens as a tab. Neither view grants edits, combined Gantt access or Library access. Your own settings in **Customize tabs** do not change what anyone else can see.

**Tasks** offers **List** and **Board**. Search or filter once, then switch views to review the same work. Open a card for the task sidebar. To change status, drag a card or choose a status on the card. Check outstanding requirements and record milestone outcomes in the task. The arrow beside **+ Task** offers sections, milestones and meetings.

The public examples include **Calendar** by default. **More → Customize tabs → My work views** lets you enable **Calendar** and choose a starting view for this initiative in this browser. Month and Week use the full calendar width. Select a date or **+ more** to open that day’s sidebar. Select a task title directly to see its details. Use **Back to day** to return to the list or **Escape** to return to the grid. Editors can add tasks and meetings on the selected date. Agenda keeps the full list. Select **Meetings only** to narrow the results. On phones, open **View options** for these controls. Tasks and Calendar share access. Choose **All dates** to clear a date restriction. Gantt also offers **Auto zoom** and **Fit to screen**.

In **Deliverables**, search or filter by status, owner and due date. Open the title to review the output and acceptance criteria. An exact output URL can connect a visible Library link and its tasks, or a link in task Notes. Related file previews require Library access. Editors can choose a Library link and use **Accept deliverable** to save an acceptance.

## Customize a plan

Open **Settings → Customize tabs** or use **More → Customize tabs**. Check the tabs to show and use the arrows to put them in order. Choose **Open first** from the visible tabs, then **Save tabs**. Leave at least one tab visible. Direct links open the requested view when available. Reloading a tab restores its current view.

**This browser** covers Overview, Team, Gantt, Tasks and Calendar. Their visibility and placement, the opening tab and the List and Board choices under Tasks are personal to this browser for this plan. **Shared** tabs keep their visibility, names and relative order in the plan. Hiding a tab preserves its contents and leaves permissions unchanged.

New projects, campaigns and operations in the editor include Deliverables, Library and Analytics. Projects also start with a Decisions list. **Dates & brief → Plan tools** can add Outreach (Prospects, Sequences and Pipeline) to all three. Projects and campaigns can use Outreach alone. Operations keep Deliverables. Earlier campaigns may already use Outreach. Available tabs depend on the tools, saved lists and access.

Choose **Add tab** and give it a unique name to start a list for this plan.
Use **Add item** for a title and notes, select an item's title to edit it,
and check it off when complete. These lists are independent of scheduled
tasks. Rename a list in Customize tabs. You can remove an empty list or
hide a populated one. Each plan keeps its own choices.

## Initiative versions

Select the **clock** next to the initiative name or choose **More → Version
history**. The sidebar groups versions by month. Select any date or version
number to browse a read-only copy on the same tab. On phones the list closes
to show the plan. Tap the clock to reopen it. Select **Current version** or
close history to resume work. Only the owner can open these views.

In a private plan with version history enabled, the first structural save
keeps the original scope as V1 and the new plan as V2. Further structural
saves add one number each. A single save can add, rename, remove or reorder
several sections and change the objective, strategy, success measure or plan
tools. A new task that introduces a section counts too. Routine edits to
existing tasks, dates, notes, progress and assignments stay in activity.
Separate saves create separate versions. Open **View saved details** to see
what changed in that specific save, including its previous values.

Agents can suggest a named milestone for the current plan. Choose **Review
suggestion** above the list to edit the name and reason, approve it or decline.
Approval names the current checkpoint if the plan is unchanged. Otherwise it
saves a named version. A new revision or version supersedes an old suggestion.
This review never grants access or authorizes a separate plan edit.

Use the three dots beside a version to manage it.

- **Name this version** saves a checkpoint of current work or renames an
  existing version without changing its contents. Filter by **Named versions**
  to find it again. Routine saves still go to activity.
- **Make a copy** creates a separate private initiative from the selected
  plan. Team, access, file contents, automation and history stay with the original.
- **Delete this and older versions** moves the selected range to Trash after
  confirmation. Use **Recover** at the bottom of history to bring them back.
  The current version stays available.
- **Compare versions** shows changes against the current plan or another saved
  version. **View saved details** includes the original reason and recorded scope.

Choose **Restore this version** from the preview or its menu. You can expand
the changes before choosing **Restore**. This creates a new current version.
If the previous plan had edits since the last checkpoint, Workspace
also keeps that scope as an earlier version. Cancel leaves the plan unchanged.
A concurrent save requires a fresh review.

Agents keep working on the current plan while you browse. The
[Owner connector](docs/remote-mcp.md#initiative-versions) reports both the
latest checkpoint and the exact revision used for an edit.

The version includes the brief, section order, tasks, decisions, dependencies,
notes, deliverables and Library metadata. It cannot recover file contents.
Restoration covers the name, objective, approach, success measure, earlier section
order and compatible open work titles, sections, dates and dependencies. It keeps
current progress, task retirement and priority, membership and access, later work and prerequisites,
recurring schedules, decisions, approvals, comments, notes and attachments.
Deleted tasks remain visible in history. Tasks that changed parents stay put.
Incompatible dates and unverifiable dependencies stop the restore.

For a disposable local example with the locked Worker dependencies installed,
run `node cloudflare/local.mjs --versions` and open **Neighborhood workshops**.
The three versions show a Saturday event, an evening session and a waitlist.
The server binds to loopback and discards the sample on exit. The ordinary
local workspace, standalone editor, exported files, CLI and MCP contracts are
unchanged. See [the D1 rollout](docs/d1-migrations.md) before enabling this
feature on hosted data.

## Keep your work

Browser storage is local to this browser, file path and copy. File storage availability varies by browser. **More → Save copy** downloads an editable HTML snapshot with the current project, including any names and notes. Keep that file in the appropriate private workspace. Editing a page does not overwrite the original file or synchronize another person's browser. When a save fails, download a copy before closing the page.

## Share a read-only timeline

Keep the editable plan in a private folder. Use the CLI to export a separate, self-contained HTML timeline. Readers can open **Details** for the objective, review dates and last update. They can fold workstreams, switch between a list and a timeline, and inspect dependencies. The default profile includes only selected tasks and reviewed labels. The optional workspace profile above can add approved names, roles, branding and document links. Private notes, assignments, uploads and editing tools stay out of both views.

Here is a complete demo using Node 24 on macOS or Linux. Start from the repository root.

```sh
export RUDI_PROJECTS_DIR="$(mktemp -d)"
node scripts/projects.mjs initiatives create '{"id":"sample","name":"Launch","month":"2027-04","type":"project"}'
node scripts/projects.mjs serve sample
```

Add a task and save it. Stop the local server with Control-C. Run `node scripts/projects.mjs initiatives read '{"id":"sample"}'` in the same shell to find the ID and kind. Create a private `profile.local.json` outside version control. Replace the sample ID below with the exact ID returned by the CLI.

```json
{
  "client": "Example team",
  "title": "Launch schedule",
  "period": "Q2 2027",
  "updated": "2027-03-22",
  "objective": "Test the first release with the pilot group.",
  "accent": "#14645d",
  "colors": ["#14645d", "#3751b8"],
  "activities": [
    {"id":"example-task","kind":"work","title":"Test the release","group":"Pilot","team":"Product"}
  ]
}
```

```sh
node scripts/projects.mjs export '{"id":"sample","profile":"profile.local.json","output":"preview.private.html"}'
```

Each export requires a new output filename. The profile sets the title, organization, activity labels, group order, team labels, optional objective and caveat, review date and up to four phase colors. Only include approved IDs. Each selected task contributes its ID, type, status, dates and links to other selected activities. Use opaque IDs. A meeting entry needs only `id` and `kind` set to `meeting`. Only the meeting date appears. A decision is a single-day milestone. For a delivery already in progress at the start of the quarter, an estimate can supply `earlier` with its original `start` and the approved end date `through`. The earlier date applies only while that quarter segment is unchanged.

### Private hosting

Review the rendered page and its embedded schedule before distributing it. Anyone with the file can read its contents. For a restricted site, put authentication in front of the entire hostname and allow only approved accounts. Verify allowed and denied sign-ins with a harmless sample first. Serve only the reviewed viewer in an isolated directory. Keep the editor, plans, profile, access lists and environment files outside that directory. Disable alternate public and preview endpoints. Replace the reviewed snapshot at the same URL for updates.

To create an offline editable snapshot from an existing plan, call `build({mode:"editor",snapshot})` from `scripts/package.mjs` with the private JSON string. This embeds the full plan. Keep it private. See [Sharing and automation](SHARING.md) for revisions, the loopback editor and MCP.

## License

The source code and documentation are available under the [MIT License](LICENSE). The RUDI name and logo are reserved. The logo artwork in `assets/rudi-wordmark.svg` and its embedded copy are excluded from the software license. Replace the artwork for your own branded distribution. Client projects, plans and hosted data remain with their respective owners.

## Development

For UI work, follow the [Workspace design guidelines](docs/design-system.md) and check the corresponding desktop, tablet and phone workflows with synthetic plans.

The local product repository owns the reusable interface. Keep project-specific data, exports and client conversations in the owning workspace. Use the standalone editor or a separate private plan folder.

Run `node --test` and `node scripts/package.mjs` with Node 24. The packager inlines the wordmark, styles, schedule model and view into one `index.html`. The view shares the model's module scope in this file. No package installation, network connection or build service is required.

- `src/plan.mjs` handles dates, task validation, dependencies, snapshots and browser storage.
- `src/shell.mjs` packages the common UI from `src/surface.mjs` and `src/timeline.mjs`. The shared display helpers live in `src/display.mjs`.
- `src/view.mjs`, `src/records.mjs`, `src/settings.mjs` and `src/session.mjs` supply editor operations. `src/viewer.js` adapts the reviewed data for the same interface.
- `src/view-controls.mjs` provides shared headings, actions and the task status chart. `src/design-system.css` defines spacing, type, table rows and touch targets for the editor, reviewed pages and the legacy managed package.
- `src/links.mjs` renders private project links and their local icons.
- `src/prerequisites.mjs` checks saved prerequisites in other projects and calculates their state for every report, inbox and page. `src/prerequisite-checks.mjs` refuses cycles, `src/folder-identity.mjs` gives a plan folder its ID, `src/prerequisite-picker.mjs` adds the choices to the task form and `src/prerequisite-marks.mjs` shows the state on Gantt and Tasks rows.
- `src/tabs.mjs` manages optional views, ordering and custom lists.
- `src/template.html`, `src/layout.css` and `assets/rudi-wordmark.svg` provide the layout and branding.
- `test/` checks behavior and the self-contained output.

Run `python3 -B test/work_views.py` for shared toolbars, Board, Calendar and output review. Run `python3 -B test/task_review.py` for sidebar navigation, protected drafts, links and permission previews. Run `python3 -B test/weekly.py` for repeat schedules, Monday rollover, review outcomes and weekly Analytics. Run `python3 -B test/examples.py` after building to exercise the gallery, operation navigation, mobile task list, local saves and copy isolation in Chrome.

Run `python3 -B test/multi_year.py` for schedules from three months to eight years: finish changes, refused dates, links outside the visible dates, reviewed exports and the portfolio. Run `python3 -B test/prerequisites.py` for prerequisites in other projects: row signs, opening the source, choosing, searching, removing, refused loops, unreadable projects, hosted pages, keyboard use and phone width. Run `python3 -B test/project_overview.py` after building for the project Overview, status filters, access previews and empty and 500-task plans. Run `python3 -B test/select_controls.py` for compact native dropdowns and their touch targets across phone, tablet and desktop sizes. Run `python3 -B test/design.py` for all eight project tabs, table wrapping and touch controls. Run `python3 -B test/gantt_tablet.py` after building for the Gantt toolbar, date labels, operation weeks and filter persistence across tablet and split-screen sizes. Run `python3 -B test/member_drawer.py` after building for the Team sidebar, task navigation and permission previews. Run `python3 test/workspace_ui.py` for branding, files, permissions and the reviewed view. Run `python3 test/navigation.py` for folding, link editing, access and layout checks. Run `python3 test/tabs.py` for customization and persistence checks. Run the optional layout check with `python3 test/layout.py` using Python Playwright and Google Chrome. It checks the header and tabs at five window widths with local sample data.

For the public demo, run `node scripts/package-demo.mjs <new-directory>` with a fresh output path. The folder contains only the sample dashboard, editor with examples, Portfolio Gantt, response headers and a 404 page. Keep private exports, access settings and launch files out of this folder. Run `python3 -B test/public_demo.py` to exercise the packaged demo locally or append `https://rudi-projects-demo.pages.dev` to test the published version in fresh browser sessions.

Pull requests run the Node tests, rebuild the standalone editor and check hosted permissions and releases against simulated organizations. They also run every standalone browser check in Chrome. The Team, Overview and Settings journeys repeat in touch-enabled WebKit for tablet coverage. To repeat those locally, install `test/requirements.txt` and the locked `cloudflare` packages, run `python3 -m playwright install webkit` (include `--with-deps` on Linux), then run `node scripts/browser-checks.mjs`. The runner finds new `test/*.py` checks itself and skips the two suites that need a Cloud checkout. On a Mac, also run `python3 -m playwright install chromium` so the checks use a separate browser. Without it they open Google Chrome out of sight, and clicking its Dock icon may show no window. Open Chrome in a new check with `launch_chrome` from `test/browser.py`, so its updater cannot hold a finished check open on a Mac. Run `node scripts/package.mjs` and include the regenerated `index.html` when the bundle changes.

Use generated copies for new projects. Rebuilding replaces the generated index in the source checkout.

### Operation requests in 0.9.33

Each request has an expandable Gantt, dated steps, required file formats and
a private path to a linked Project. See [file submissions and promotion](SHARING.md#plan-work-and-require-real-files).
