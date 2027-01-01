# RUDI Workspace CLI and MCP reference

Generated from `src/mcp.mjs` for 0.9.55. Run `node src/tool-reference.mjs --write` to refresh.

Run `rudi-workspace --help <command>` for the JSON schema. Pass one JSON object as an argument or on standard input. Use `--direct --dir <verified-folder>` for a verified flat folder. Add `--workspace-tree` for a categorized root or `--initiative-tree` for single-level initiative folders on each CLI or MCP invocation. The MCP tool takes the same object.

These tools operate on authorized local plans. A profile, a connector label or a task assignment grants no access. Keep secrets out of labels and links. Report-only MCP exposes only `projects_report` for one bound ID.

For edits, read the current revision, submit the change and read back the result. On conflict, reread before retrying. Tool hints describe behavior and never confer permission.

New campaigns default to Deliverables. Select `outreach` explicitly to use Prospects, Sequences and Pipeline. Older saved campaigns keep their settings. Use the grouped command, its MCP name, or the short compatibility verb. For example, `initiatives create` and `create` use the same schema.

For the hosted RUDI owner only, use `rudi-workspace --help directory`. The explicit `--owner` commands `directory list`, `directory target` and `directory assign` use `directory_list`, `initiatives_read` and `teams_member_save` with an existing profileId. They never open local plans or run in report-only mode.

| CLI | MCP | Compatibility CLI and MCP | Effect |
| --- | --- | --- | --- |
| [`deliverables list`](#deliverables) | `deliverables_list` | `deliverables` / `projects_deliverables` | Read |
| [`deliverables save`](#deliverable) | `deliverables_save` | `deliverable` / `projects_deliverable` | Write |
| [`documents list`](#documents) | `documents_list` | `documents` / `projects_documents` | Read |
| [`documents save`](#document) | `documents_save` | `document` / `projects_document` | Write |
| [`initiatives analytics`](#analytics) | `initiatives_analytics` | `analytics` / `projects_analytics` | Read |
| [`initiatives connections`](#connections) | `initiatives_connections` | `connections` / `projects_connections` | Read |
| [`initiatives create`](#create) | `initiatives_create` | `create` / `projects_create` | Write |
| [`initiatives link`](#link) | `initiatives_link` | `link` / `projects_link` | Write |
| [`initiatives list`](#list) | `initiatives_list` | `list` / `projects_list` | Read |
| [`initiatives read`](#read) | `initiatives_read` | `read` / `projects_read` | Read |
| [`initiatives report`](#report) | `initiatives_report` | `report` / `projects_report` | Read |
| [`initiatives section`](#section) | `initiatives_section` | `section` / `projects_section` | Write |
| [`initiatives update`](#brief) | `initiatives_update` | `brief` / `projects_brief` | Write |
| [`operations context`](#operations_context) | `operations_context` | `operations_context` / `projects_operations_context` | Read |
| [`operations discover`](#operations_discover) | `operations_discover` | `operations_discover` / `projects_operations_discover` | Read |
| [`operations work`](#operations_work) | `operations_work` | `operations_work` / `projects_operations_work` | Read |
| [`outreach move`](#move) | `outreach_move` | `move` / `projects_move` | Write |
| [`outreach pipeline`](#pipeline) | `outreach_pipeline` | `pipeline` / `projects_pipeline` | Read |
| [`outreach prospect`](#prospect) | `outreach_prospect` | `prospect` / `projects_prospect` | Write |
| [`outreach prospects`](#prospects) | `outreach_prospects` | `prospects` / `projects_prospects` | Read |
| [`outreach sequence`](#sequence) | `outreach_sequence` | `sequence` / `projects_sequence` | Write |
| [`outreach sequences`](#sequences) | `outreach_sequences` | `sequences` / `projects_sequences` | Read |
| [`runs list`](#runs_list) | `runs_list` | `runs_list` / `projects_runs_list` | Read |
| [`runs read`](#runs_read) | `runs_read` | `runs_read` / `projects_runs_read` | Read |
| [`runs start`](#runs_start) | `runs_start` | `runs_start` / `projects_runs_start` | Write |
| [`runs update`](#runs_update) | `runs_update` | `runs_update` / `projects_runs_update` | Write |
| [`tasks document`](#task_document) | `tasks_document` | `task_document` / `projects_task_document` | Write |
| [`tasks prerequisite`](#prerequisite) | `tasks_prerequisite` | `prerequisite` / `projects_prerequisite` | Write |
| [`tasks prerequisites`](#prerequisites) | `tasks_prerequisites` | `prerequisites` / `projects_prerequisites` | Read |
| [`tasks save`](#task) | `tasks_save` | `task` / `projects_task` | Write |
| [`teams inbox`](#inbox) | `teams_inbox` | `inbox` / `projects_inbox` | Read |
| [`teams member_save`](#member) | `teams_member_save` | `member` / `projects_member` | Write |
| [`workflows list`](#workflows_list) | `workflows_list` | `workflows_list` / `projects_workflows_list` | Read |
| [`workflows save`](#workflows_save) | `workflows_save` | `workflows_save` / `projects_workflows_save` | Write |

## deliverables

List outputs by query, status or recordId.

| Field | Presence | Type or values |
| --- | --- | --- |
| `id` | required | string |
| `query` | optional | string |
| `recordId` | optional | string |
| `offset` | optional | integer ≥ 0 |
| `limit` | optional | integer ≥ 1 and ≤ 50 |
| `status` | optional | string |

## deliverable

Create an enabled deliverable or patch by deliverable.id. Optional owner, due (YYYY-MM-DD), criteria, link, status, notes.

| Field | Presence | Type or values |
| --- | --- | --- |
| `id` | required | string |
| `revision` | required | string |
| `deliverable` | required | object |
| `deliverable.id` | optional | string |
| `deliverable.name` | optional | string |
| `deliverable.owner` | optional | string |
| `deliverable.due` | optional | string |
| `deliverable.status` | optional | `Planned` or `In progress` or `In review` or `Accepted` or `Blocked` |
| `deliverable.criteria` | optional | string |
| `deliverable.link` | optional | string |
| `deliverable.notes` | optional | string |

## documents

Page through local Library titles, types, placement and linked task IDs. Filter by taskId, recordId or query. sourceTaskIds identifies tasks using the item as a data source. No URLs or file contents.

| Field | Presence | Type or values |
| --- | --- | --- |
| `id` | required | string |
| `query` | optional | string |
| `recordId` | optional | string |
| `offset` | optional | integer ≥ 0 |
| `limit` | optional | integer ≥ 1 and ≤ 50 |
| `taskId` | optional | string |

## document

Add an HTTPS Library link with title and url, or patch metadata by document.id. Use an existing folder or section. No provider calls or file uploads.

| Field | Presence | Type or values |
| --- | --- | --- |
| `id` | required | string |
| `revision` | required | string |
| `document` | required | object |
| `document.id` | optional | string |
| `document.title` | optional | string |
| `document.url` | optional | string |
| `document.type` | optional | string |
| `document.folder` | optional | string |
| `document.section` | optional | string |

## analytics

Get current counts from enabled outreach stages, deliverables and tasks.

| Field | Presence | Type or values |
| --- | --- | --- |
| `id` | required | string |

## connections

Read local initiative connector and data source labels. These do not establish provider access.

| Field | Presence | Type or values |
| --- | --- | --- |
| `id` | required | string |

## create

Create an initiative. New campaigns use Deliverables unless outreach is explicitly selected. Includes one Project Manager, Campaign Manager or Operations Manager according to type. Optional supervisor names a confirmed human and grants no access. Use a lowercase slug ID, YYYY-MM month and optional YYYY-MM-DD endDate. Operations (stored as role) continue indefinitely. Optional connections are labels only.

| Field | Presence | Type or values |
| --- | --- | --- |
| `id` | required | string |
| `type` | required | `project` or `campaign` or `role` or `operation` |
| `supervisor` | optional | string |
| `connections` | optional | object |
| `connections.connectors` | optional | string |
| `connections.sources` | optional | string |
| `name` | required | string |
| `month` | required | string |
| `endDate` | optional | string |
| `objective` | optional | string |
| `strategy` | optional | string |
| `target` | optional | string |
| `domain` | optional | string |
| `capabilities` | optional | array of `deliverables` or `outreach` |

## link

Save a private Overview link with title, url and optional description. Use link.id to patch, remove, or move to a zero-based position. No external access.

| Field | Presence | Type or values |
| --- | --- | --- |
| `id` | required | string |
| `revision` | required | string |
| `link` | required | object |
| `link.id` | optional | string |
| `link.title` | optional | string |
| `link.url` | optional | string |
| `link.description` | optional | string |
| `operation` | optional | `save` or `remove` or `move` |
| `position` | optional | integer ≥ 0 |

## list

List RUDI plan IDs and revisions in the configured directory.

Use an empty object.

## read

Read the local brief, connection labels, team, tasks and revision. Task sourceLabels identify selected Settings labels. Use paginated tools for records.

| Field | Presence | Type or values |
| --- | --- | --- |
| `id` | required | string |

## report

RUDI Task Manager. Check recorded project, campaign or operation progress, blockers, handoffs and human oversight once. Includes prerequisites in other projects. No edits or external checks.

| Field | Presence | Type or values |
| --- | --- | --- |
| `id` | required | string |

## section

Create an empty section by name or supply previous to rename it with its tasks.

| Field | Presence | Type or values |
| --- | --- | --- |
| `id` | required | string |
| `revision` | required | string |
| `name` | required | string |
| `previous` | optional | string |

## brief

Update the brief, dates, tools or connections with a current revision. Patch connectors or sources as labels. An empty string clears that field. No credentials.

| Field | Presence | Type or values |
| --- | --- | --- |
| `id` | required | string |
| `revision` | required | string |
| `connections` | optional | object |
| `connections.connectors` | optional | string |
| `connections.sources` | optional | string |
| `name` | optional | string |
| `month` | optional | string |
| `endDate` | optional | string |
| `objective` | optional | string |
| `strategy` | optional | string |
| `target` | optional | string |
| `domain` | optional | string |
| `capabilities` | optional | array of `deliverables` or `outreach` |

## operations_context

Read the Operation, supervised manager, team instructions, capability requirements and host guidance. Verify actual access separately.

| Field | Presence | Type or values |
| --- | --- | --- |
| `id` | required | string |

## operations_discover

First step for a new request, even a bare input. List authorized active Operation triggers before choosing a specialist. Match by meaning, ask if ambiguous, then verify operations_context and workflows_list. No execution.

| Field | Presence | Type or values |
| --- | --- | --- |
| `offset` | optional | integer ≥ 0 |

## operations_work

List private Gantt dates and request groups with stable task IDs, dependencies, assignees, deliverables and Library documents. Five runs per page. Read a result with runs_read using the run id and stepKey.

| Field | Presence | Type or values |
| --- | --- | --- |
| `id` | required | string |
| `runId` | optional | string |
| `query` | optional | string |
| `offset` | optional | integer ≥ 0 |

## move

Record a stage change for a prospect. No outreach. Optional nextAction and followUp (YYYY-MM-DD).

| Field | Presence | Type or values |
| --- | --- | --- |
| `id` | required | string |
| `revision` | required | string |
| `prospectId` | required | string |
| `stage` | required | `Qualified` or `Contacted` or `Connected` or `Replied` or `Demo booked` or `Demo held` or `Proposal` or `Won` or `Lost` or `Do not contact` |
| `nextAction` | optional | string |
| `followUp` | optional | string |

## pipeline

Get stage counts and a page of contacts, optionally filtered by wave or stage.

| Field | Presence | Type or values |
| --- | --- | --- |
| `id` | required | string |
| `query` | optional | string |
| `recordId` | optional | string |
| `offset` | optional | integer ≥ 0 |
| `limit` | optional | integer ≥ 1 and ≤ 50 |
| `stage` | optional | string |
| `wave` | optional | string |

## prospect

Add a prospect with name and company or patch by prospect.id. Priority is a string from 0 to 100.

| Field | Presence | Type or values |
| --- | --- | --- |
| `id` | required | string |
| `revision` | required | string |
| `prospect` | required | object |
| `prospect.id` | optional | string |
| `prospect.name` | optional | string |
| `prospect.company` | optional | string |
| `prospect.role` | optional | string |
| `prospect.opening` | optional | string |
| `prospect.tools` | optional | string |
| `prospect.wave` | optional | string |
| `prospect.priority` | optional | string |
| `prospect.profile` | optional | string |
| `prospect.jobUrl` | optional | string |
| `prospect.email` | optional | string |
| `prospect.notes` | optional | string |
| `prospect.stage` | optional | `Qualified` or `Contacted` or `Connected` or `Replied` or `Demo booked` or `Demo held` or `Proposal` or `Won` or `Lost` or `Do not contact` |
| `prospect.nextAction` | optional | string |
| `prospect.followUp` | optional | string |
| `prospect.owner` | optional | string |

## prospects

List contacts. Filter by query, wave, stage or recordId. Pages default to 10 records.

| Field | Presence | Type or values |
| --- | --- | --- |
| `id` | required | string |
| `query` | optional | string |
| `recordId` | optional | string |
| `offset` | optional | integer ≥ 0 |
| `limit` | optional | integer ≥ 1 and ≤ 50 |
| `wave` | optional | string |
| `stage` | optional | string |

## sequence

Create or edit by sequence.id. Provide name and at least one message. Optional prospectId links a person. Never sends.

| Field | Presence | Type or values |
| --- | --- | --- |
| `id` | required | string |
| `revision` | required | string |
| `sequence` | required | object |
| `sequence.id` | optional | string |
| `sequence.name` | optional | string |
| `sequence.prospectId` | optional | string |
| `sequence.connection` | optional | string |
| `sequence.followup` | optional | string |
| `sequence.subject` | optional | string |
| `sequence.email` | optional | string |
| `sequence.notes` | optional | string |

## sequences

List draft sequences by query, recordId or prospectId.

| Field | Presence | Type or values |
| --- | --- | --- |
| `id` | required | string |
| `query` | optional | string |
| `recordId` | optional | string |
| `offset` | optional | integer ≥ 0 |
| `limit` | optional | integer ≥ 1 and ≤ 50 |
| `prospectId` | optional | string |

## runs_list

List independent runs and eligible step keys, newest first. Page by offset. Filter by workflowId or search input with query.

| Field | Presence | Type or values |
| --- | --- | --- |
| `id` | required | string |
| `workflowId` | optional | string |
| `query` | optional | string |
| `offset` | optional | integer ≥ 0 |

## runs_read

Get one run, exact steps, claims, results, human reviews and history. Check readiness again before executing. Supply fileStep only for an explicit file download (returns base64).

| Field | Presence | Type or values |
| --- | --- | --- |
| `id` | required | string |
| `runId` | required | string |
| `fileStep` | optional | string |

## runs_start

Start one Operation run for the given input at the selected workflow version. Reuse requestId on retry. Read back and claim ready steps in this host.

| Field | Presence | Type or values |
| --- | --- | --- |
| `id` | required | string |
| `revision` | required | string |
| `requestId` | required | string |
| `workflowId` | required | string |
| `version` | required | integer ≥ 1 |
| `input` | required | string |

## runs_update

Use current run version. Claim an eligible step by stepKey only after verifying required skill and connector, naming both when required. Execute in this host. Submit claim and result or block with reason in result. Retry a blocked step. Pause or resume a run. For non-text steps submit file with filename and standard base64 (1 MiB max) plus a text summary. Humans review in Workspace. Only with explicit permission use promote with projectName to create a linked private Project from a completed run.

| Field | Presence | Type or values |
| --- | --- | --- |
| `id` | required | string |
| `revision` | required | string |
| `requestId` | required | string |
| `runId` | required | string |
| `version` | required | integer ≥ 1 |
| `action` | required | `claim` or `submit` or `block` or `retry` or `pause` or `resume` or `promote` |
| `stepKey` | optional | string |
| `projectName` | optional | string |
| `file` | optional | object |
| `file.filename` | required | string |
| `file.base64` | required | string |
| `claim` | optional | string |
| `result` | optional | string |
| `skill` | optional | string |
| `connector` | optional | string |

## task_document

Link or unlink an existing task and document in this initiative. Repeating the same operation is safe. Unlinking keeps the document.

| Field | Presence | Type or values |
| --- | --- | --- |
| `id` | required | string |
| `revision` | required | string |
| `taskId` | required | string |
| `documentId` | required | string |
| `operation` | required | `link` or `unlink` |

## prerequisite

Make a task wait for a task or milestone in another project. Give the dependent plan's id, revision and taskId, and the prerequisite's project ID and task ID from list and read. Operations: add (default), remove, or remove-unavailable to clear every link on the task that can't be read. Needs edit rights here and read access there. The other project is not changed. Repeating a change is safe. Use task.needs inside one project.

| Field | Presence | Type or values |
| --- | --- | --- |
| `id` | required | string |
| `revision` | required | string |
| `taskId` | required | string |
| `prerequisite` | optional | object |
| `prerequisite.project` | optional | string |
| `prerequisite.task` | optional | string |
| `operation` | optional | `add` or `remove` or `remove-unavailable` |

## prerequisites

Read what tasks wait for in other projects: status, owner, due date, source revision, read time and state (Complete, Waiting, Blocked, Overdue or Unavailable). Unavailable means it could not be verified, so the task stays on hold. Also lists tasks in readable projects that depend on this one. Optional taskId.

| Field | Presence | Type or values |
| --- | --- | --- |
| `id` | required | string |
| `taskId` | optional | string |

## task

Create work with name and YYYY-MM-DD start or patch by task.id. Set task.assignee to exact human or AI names separated by commas to assign, reassign or share. An empty string clears assignments. Use group for section, parentId for a subtask or an empty parentId to detach. Parent completion follows active subtasks. Set priority without changing dates. To retire separately, send id, retireReason, retiredBy and optional replacementId. Restore with id and restore true. Supply needs to replace local dependency IDs, [] to clear, or omit to preserve. For operations, sources lists the data used. Done tasks can record completedOn and review (correct or error). No agent execution.

| Field | Presence | Type or values |
| --- | --- | --- |
| `id` | required | string |
| `revision` | required | string |
| `task` | required | object |
| `task.id` | optional | string |
| `task.priority` | optional | `Urgent` or `High` or `Normal` or `Low` |
| `task.retireReason` | optional | string |
| `task.retiredBy` | optional | string |
| `task.replacementId` | optional | string |
| `task.restore` | optional | boolean |
| `task.name` | optional | string |
| `task.group` | optional | string |
| `task.parentId` | optional | string |
| `task.assignee` | optional | string |
| `task.lead` | optional | string |
| `task.sources` | optional | string |
| `task.review` | optional | `` or `correct` or `error` |
| `task.completedOn` | optional | string |
| `task.notes` | optional | string |
| `task.status` | optional | `Planned` or `In progress` or `Blocked` or `Done` |
| `task.kind` | optional | `work` or `decision` or `estimate` or `meeting` |
| `task.start` | optional | string |
| `task.end` | optional | string |
| `task.needs` | optional | array of string |

## inbox

Read a member profile and assigned tasks for an agent host or supervisor. A task with prerequisites in other projects adds their state and ready. Start it only when ready is true.

| Field | Presence | Type or values |
| --- | --- | --- |
| `id` | required | string |
| `name` | required | string |

## member

Add a human or AI teammate with optional responsibilities and teamGroup. Use previous to patch by name. Join skills and context with · surrounded by spaces. Preserve legacy connectors as notes. Supervisors must be human. No access granted.

| Field | Presence | Type or values |
| --- | --- | --- |
| `id` | required | string |
| `revision` | required | string |
| `member` | required | object |
| `member.name` | required | string |
| `member.type` | optional | `agent` or `human` |
| `member.role` | optional | string |
| `member.responsibilities` | optional | string |
| `member.teamGroup` | optional | string |
| `member.skills` | optional | string |
| `member.context` | optional | string |
| `member.permissions` | optional | string |
| `member.supervisor` | optional | string |
| `member.connectors` | optional | string |
| `previous` | optional | string |

## workflows_list

List reusable Operation workflows and staffing gaps. Supply workflowId for one versioned definition including steps. Page by offset.

| Field | Presence | Type or values |
| --- | --- | --- |
| `id` | required | string |
| `workflowId` | optional | string |
| `offset` | optional | integer ≥ 0 |

## workflows_save

Create a workflow or edit by workflowId and version. Steps have unique keys, days (1–90 calendar days) and format (text by default, or a required file). needs references earlier keys. Decisions require a human. Never launches agents.

| Field | Presence | Type or values |
| --- | --- | --- |
| `id` | required | string |
| `revision` | required | string |
| `requestId` | required | string |
| `workflow` | required | object |
| `workflow.name` | required | string |
| `workflow.trigger` | required | string |
| `workflow.inputLabel` | required | string |
| `workflow.steps` | required | array of object |
| `workflow.steps[].format` | optional | `text` or `xlsx` or `png` or `jpg` or `pdf` or `csv` or `md` |
| `workflow.steps[].days` | optional | integer ≥ 1 and ≤ 90 |
| `workflow.steps[].key` | required | string |
| `workflow.steps[].name` | required | string |
| `workflow.steps[].assignee` | required | string |
| `workflow.steps[].instruction` | required | string |
| `workflow.steps[].output` | required | string |
| `workflow.steps[].needs` | optional | array of string |
| `workflow.steps[].skill` | optional | string |
| `workflow.steps[].connector` | optional | string |
| `workflow.steps[].kind` | optional | `work` or `decision` |
| `workflowId` | optional | string |
| `version` | optional | integer ≥ 1 |
