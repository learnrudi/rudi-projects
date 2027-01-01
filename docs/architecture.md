# How RUDI Workspace fits together

A team can plan a launch, run an outreach campaign or manage a recurring job.
Choose where the authoritative record lives before assigning work or opening tools.

| Where you work | Where changes go | Who controls access |
| --- | --- | --- |
| Standalone editor and [demo](https://demo.workspace.learnrudi.com/) | Browser storage for that origin, or an exported file | The person holding that browser profile or file |
| Local editor, CLI and stdio MCP | The selected plan folder and its permitted registrations | The operating system, agent host and verified workspace scope |
| [Hosted Workspace](https://workspace.learnrudi.com/) | Cloudflare Workers, D1 for plan data and permissions, private R2 for uploads | Cloudflare Access and current membership, role and tab grants checked by the Worker |
| [Owner MCP](remote-mcp.md#owner-connection) | RUDI portfolio reads, private online edits and separately enrolled portals with optional owner edits | Verified sign-in pair, explicit organization, current owner grants and revisions |
| [Remote MCP pilot](remote-mcp.md) | Read-only synthetic staging data | Dedicated Cloudflare Access application and verified owner |
| Reviewed timeline | A filtered snapshot | The approved export and its distribution |

**Save online** creates a separate copy after confirmation. Edits in an older
browser draft, another origin or an exported file do not follow the online plan.
An assistant viewing a page inherits the signed-in browser’s capabilities.
A local tool needs its own verified folder. Check scope again if the active
organization, host, folder or selection changes. Never fall back to another copy.

The [Relationships foundation](relationships-foundation.md) describes the
owner status check, private storage boundaries, opt-in migration history and
isolated recovery checks for organization databases.

## Who does what

The RUDI dashboard and owner MCP share a membership query and status rules.
A lifecycle override comes from the latest status event in the append-only
activity log. The event and guarded revision change commit in one batch.
Regular plan saves leave this event intact. Restoring automatic status uses
current task counts. The database active flag remains an access check.
The organization dashboard groups initiatives by business unit when enabled.
The Owner MCP counts and edits assignments across the same owner portfolio,
including original projects and RUDI initiatives filed under client labels.
For these records only status and assignment edits are allowed. The Worker
checks enabled owner membership on lookup, in the batch and on replay. It
leaves the document untouched. Plan edits retain their existing scope. A dashboard
edit can advance the assignment revision alone. A combined MCP save checks
the destination, settings and assignment before writing the initiative,
classification and activity receipt together in one D1 batch.
Each initiative has its own Team, tasks, Library, decisions and permitted views.
A visible name alone cannot identify a person across initiatives.
The Team directory and Owner MCP default to current placements. Both can
include archived work. Directory intake checks for existing profiles before
saving new placements. RUDI profile consolidation rechecks the complete
owner-scoped placement set and records a namespaced receipt in
`workspace_setups` in the same D1 batch. No plan or access grant is rewritten.
The unchanged local CLI and stdio tool contract do not contain hosted merge tools.

| Initiative | Stored type | Manager | Work pattern |
| --- | --- | --- | --- |
| Project | `project` | Project Manager | Dated workstreams, dependencies and milestones |
| Campaign | `campaign` | Campaign Manager | Deliverables and optional prospects, sequences and pipeline |
| Operation | `role` | Operations Manager | Job responsibilities, weekly work, recurring deliverables and optional workflows |

Use **New operation** in the standalone editor for an Operation. **Role** belongs
to the Team profile. **Assigned to** identifies the task contributor.
The editor copies selected Settings labels into each task’s sourceLabels.
It marks a Library source on the existing task link, so a hidden Library
reveals neither its document IDs nor its titles. These references use file
format 8. Versions 7 and 9 are reserved for demo meeting times.
Format 10 retains task priority, retirement metadata and restored history.
The company demo uses 11 when it also needs meeting times. Retirement
preserves the original status on the task. The editor, reports, progress
queries and inboxes exclude retired rows. A retired cross-project source
cannot satisfy a prerequisite.
A team group organizes profiles within one initiative. A business unit groups
initiatives in a hosted organization.

For [Operation workflows](../SHARING.md#run-a-workflow-in-an-operation),
`src/workflows.mjs` validates definitions and applies run transitions.
`src/workflow-tools.mjs` supplies tool definitions for `src/mcp.mjs` and the
owner Worker. Local files keep definitions and history in `automation` with
format 6, or 8 when tasks include selected sources. Hosted Workspace and owner MCP share `cloudflare/operation-store.mjs`.
It checks current owner membership, plan revision, workflow or run version
and the active organization. D1 holds append-only revisions and retry receipts.
R2 holds text results under the Operation and run ID. The Worker verifies each
digest on read. Updating one run leaves the plan and sibling versions alone.
The connected host coordinates actual work. Run steps are independent of
weekly task counts and repeating calendar entries. Operations stay active
between requests until paused or archived.

### Customer Operations in the browser

The [access rules](../SHARING.md#customer-workspace-access) apply to a
dedicated Workspace Worker. This mode is off by default. Enabling any
customer requires separate approval of the registration, storage, sign-in
policy and deployment. No launch or release command provisions this mode.

- `CUSTOMER_OPERATIONS=v1` selects the dedicated handler. Give it only
  `HOST` (a dedicated `ops-<name>.learnrudi.com` host), `ACCESS_ISSUER`,
  a unique Access application audience in `OPERATIONS_AUD`, one
  `MCP_WORKSPACES` entry and its matching `ORG_*_DB` and `ORG_*_FILES`.
  Check the exact HTTPS origin, organization UUID and physical stores
  against the corresponding native Owner MCP destination. The two surfaces
  must use the same isolated stores for that organization. Never reuse an
  audience, database or bucket across organizations.
- Only the plan URL and its same-origin JSON `/workflows` endpoint are
  served. The browser cannot choose another organization. The plan shell
  carries a name and assignee list, with only Overview visible. The normal
  Workspace owner route, portal routes and scheduled work stay separate.
- Both surfaces use `remote-mcp/destinations.mjs` to check the signed
  issuer, subject and email against an enabled `workspace_owners` row with
  `can_create=1`. The grant revision and active owner membership are checked
  at insert. The native `rudi-online` partition inside that database still
  excludes client-filed plans. A human decision also requires the current
  `project_signin_links` entry. Recovery holds block a destination independently.
- R2 receives content before the guarded D1 insert. A rejected commit
  can leave unreferenced bytes in that organization's bucket. No result
  becomes visible through a run until its history row commits. An authorized
  retry can reuse the same object key. See the [result retention
  policy](operation-result-retention.md) before considering any cleanup.

The Registry supplies four [operator skills](../README.md#agent-skills) and
the `stack:rudi-projects` package. Codex or Claude Code can run authorized
work with those skills. A manager reviews the verified Team during authorized
implementation. One human supervises it. Existing assignments and evidence
determine which specialists are Core or On demand. Setup remains pending
until the supervisor is confirmed. Read-only questions cause no roster edits.

The owner records service and source labels in initiative settings. An AI
teammate has skills, selected context, declared limits and a supervisor.
Team viewers can read the context. Older teammate connector notes stay
separate. Check real provider authorization in the executing host. No label,
assignment, repeated task or report starts an agent. An independently approved
schedule such as a Compute job has its own scope, permissions and receipts.

### Workforce and Programs

RUDI Workspace is the application. Its Workforce is the organization's
directory of people and agents. The RUDI Owner service uses the existing
owner partition in the RUDI database and preserves the verified alternate
sign-in mapping. A Team is the set of assignments on one initiative.
A Program in `workforce_programs` groups related initiatives by stable ID.
For example, a housing program can include a screening Operation, a build
Project and an investor Campaign. A Program supplies coordination only.
It creates no parent initiative, membership, policy or inherited manager.

In D1, `workforce_profiles` holds stable identities, `workspace_team_titles`
holds shared titles and `workforce_members` links the profiles to local Team
names. `workspace_profiles` is the sign-in display profile. The legacy
`projects.document` holds the plan including local skills, supervision,
tasks and responsibilities. Reusable skills and connector labels live in
`workforce_capabilities`. `workforce_sources` stores logical aliases.
`workforce_policies` narrows the initiative ceiling per assignment, expiry
and optional work item. No business unit, profile merge or recommendation
propagates rights. Management receipts and automatic withdrawals use the
existing owner-scoped `workspace_setups` ledger. File bytes remain in R2.
See the [Owner MCP contract](remote-mcp.md#workforce-management-for-the-rudi-owner).

## Follow one handoff

1. Confirm the organization, initiative and current revision. Inspect the
   assigned task, prerequisites, human supervisor and permitted sources.
2. A person or separately authorized host does the work. Stop on missing
   access, a blocked dependency or a decision reserved for the supervisor.
3. Record a deliverable or [link an existing Library item](../SHARING.md#library-and-connection-tools).
   Verify the new revision and open the referenced evidence before accepting it.
4. The reviewer records the outcome. A Done status alone proves neither
   execution nor approval. The error rate uses only explicitly reviewed tasks.

## Capability boundaries

| Action | Editor or hosted service | Local CLI and MCP |
| --- | --- | --- |
| Create and edit work | Depends on role and visible tabs | Local plans, with revision checks for edits |
| Review assigned work | Team and My work where available | `read`, `inbox`, `report` and `prerequisites` |
| Describe initiative connections | Owner settings | `connections`, `create` and `brief` on authorized local copies |
| Edit teammate badges and group | Team | `member` with string labels and `teamGroup` |
| Search documents and link tasks | Library, Tasks and Gantt | `documents`, `document`, `task_document` for metadata and links |
| Upload, download or remove files | Library with appropriate access | No file transfer or deletion tools |
| Business units, grants, invitations and activity | Hosted workspace with appropriate authority | No local equivalent of hosted account actions |
| Update a hosted task from an approved source | [Worker Task Manager](../CLOUDFLARE.md#task-manager) | Local report is read-only |

The packaged server speaks stdio. Remote MCP with delegated sign-in is a
separate integration. Do not treat a browser session, CLI install or local
profile as authorization for hosted MCP. The [earlier managed editor](../MANAGED-TASKS.md)
is retained for compatibility and is outside the current Cloudflare deployment.

## Hosted workspace setup

[Versioned D1 upgrades](d1-migrations.md) use one ordered history per
organization database. The release preview, setup receipts and paired
recovery checks compare the same migration definitions. Only a separately
reviewed operator action can advance the history.

The assistant drafts a structured proposal. `cloudflare/remote-mcp/destinations.mjs`
resolves an authorized organization to a pinned Worker environment.
`workforce.mjs` uses the portfolio owner scope, directory triggers, shared plan
validation and versioned Operation records. Preview reads current versions
and produces a digest without saving. Apply repeats validation, guards the
read versions inside a D1 batch and records one receipt for the selected
changes. Cross-initiative references resolve inside that same database.
The local stack retains its original folder and report-only boundaries.
