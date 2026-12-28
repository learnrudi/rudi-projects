# RUDI Workspace remote MCP

## Owner connection

Use `https://workspace-mcp.learnrudi.com/mcp` for the separately deployed
**RUDI Workspace Owner** connector. Add a personal remote MCP server in Claude
or ChatGPT using OAuth with dynamic client registration. Verify the exact host
and sign in as the approved owner. Keep writes on individual confirmation.
Check the tool list in each client, including Codex. A local CLI install cannot
enable a cloud session. Disconnect the app and revoke the Access grant when
access is no longer needed.

The 0.9.30 owner Worker defines eighteen reads and seven RUDI writes.
An explicitly enabled portal also supports `documents_save`. Check the connected version before use. First call
`workspace_organizations`, then `workspace_switch` with the exact requested
`organization` ID. A directory listing does not prove access. Require
`synthetic: false` and check the returned ID, name, `readOnly` and `writes`.
Use the same ID on every following tool call. Changing organizations starts
with a new selection and a fresh initiative lookup. Never reuse an ID,
revision or retry key across organizations. Keep local, staging and hosted
identities separate. Host workspace boundaries still apply.

A selection belongs to this conversation. The server saves no account-wide
default. With multiple organizations configured, a missing selector returns
no initiative data. Workflow tools always require the explicit RUDI selector. Existing tools retain the single-organization default. Registered
portals start with owner reads. A separate writer release can enable
the five owner actions below for the exact enrolled organization. The server checks the active RUDI directory
entry, pinned portal profile, recovery markers and both the primary and
selected owner grants. There is no client editing or fallback to RUDI.

For example, ask “Show my connected organizations. Select Example Studio
and check my workspace context.” In another conversation, ask “Select RUDI
and confirm whether I can edit.” A reply should identify just the requested
organization. A local folder switch is separate from remote MCP selection.

| Read | What to check |
| --- | --- |
| `directory_list` | RUDI owner profiles with stable IDs and current initiative memberships. Search by name or role and follow nextOffset. |
| `workspace_organizations` | Configured organization IDs, display names and read-only flags |
| `workspace_switch` | Verify the selected ID, sign-in and permitted actions for this conversation |
| `workspace_context` | Current environment, restrictions and allowed writes |
| `initiatives_list` | Visible RUDI portfolio rows, UUIDs, revisions, status and write eligibility, paged by offset and limit |
| `initiatives_read` | Selected UUID, brief, domain, capabilities, permitted views and revision |
| `tasks_list` | Task ID, dates, assignment and status. Filter by taskId, status or query |
| `teams_list` | People, agents and supervision |
| `teams_inbox` | Direct assignments for one exact Team `name`, including shared and Done tasks. Page with `offset` and `limit` (up to 25). |
| `workspace_my_work` | Direct or supervised tasks for a linked profile |
| `initiatives_report` | Counts by saved status |
| `documents_list` | Library metadata and permitted task links |
| `operations_discover` | Active owner workflow triggers and input labels, 20 per page, no prior inputs |
| `operations_work` | Request groups with linked private tasks, deliverables and text documents, five runs per page |
| `operations_context` | Operation purpose, manager, Team responsibilities, skills and connection labels |
| `workflows_list` | Definitions, record versions and missing staffing |
| `runs_list` | Per-request status, progress and eligible steps |
| `runs_read` | Exact run, prerequisites, claims, results, human decisions and history |

### Workflows in Claude or Codex

For [setup and execution](../SHARING.md#run-a-workflow-in-an-operation), include
`organization: "rudi"` on every call. Use `operations_discover` before choosing a
workflow. All eight other workflow tools require the selected writable,
unfiled online Operation UUID. The owner can use `workflows_save`, `runs_start` and
`runs_update` with preview and retry protection. Supply the fresh initiative
revision on each write. A workflow edit and a start need the current workflow
version. A step update needs the run version. A successful write returns
`recordId` and `appliedVersion`. Replay returns that receipt and the current
plan revision. Read the record again for the latest state. Run writes leave
the plan revision alone. Stop execution if `operationStatus` is Paused or Archived. Both states prevent workflow writes.
Only the owner linked to the human reviewer can accept or decline in Workspace.
No guest, portal or report-only session can access the workflow tools.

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

For an authorized change to a writable initiative use `initiatives_update`
with the UUID, fresh revision, unique requestId and only one edit field,
`status`. Use `Paused` or `Archived` to override automatic status. Use
`Automatic` to restore it. Preview and read back as for any other change.
These choices leave tasks, file contents and permissions intact.
Task filters and `tasks_save` still use the existing task statuses.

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
   a role, responsibilities, teamGroup, agent skills or human supervisor. Hosted names and
   types are fixed. Access, context, permissions and connector notes stay
   outside this tool. Adding a human leaves pending manager setup alone.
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
RUDI reads follow enabled membership and tab grants, including owner-only originals and RUDI plans under client labels. RUDI writes and replays require owner membership on an unfiled online initiative.
The owner service uses D1 primary reads and guarded updates, appends an
activity receipt in the write batch, and checks recovery markers in R2.
Tool calls cannot invite people, change permissions, delete files or plans,
send messages or execute agents. The dedicated browser Access grant
is separate from the three-tool desktop review.

### Directory and business units

Each initiative has its own responsible Team. During authorized hosted Team
maintenance, the initiative manager checks the destination Team first. Before
adding a specialist, search the RUDI directory for a suitable existing agent by
name or role. Confirm the exact ID and fit, even when names match. If no agent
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
active version and digest. Compare the retained pair in `owner-maintenance.mjs`
and the reviewed bundle digest in `owner-release.mjs`. Run
`--plan-maintenance-owner`, then the separately authorized
`--update-maintenance-owner` and `--verify-maintenance-owner`. Use
`--rollback-maintenance-owner` only for an approved return to the retained
version. The operator checks the existing dedicated policy, schema and exact
bindings. Stop for an unreviewed version or additional storage binding.

Plan the separate Access change with `--plan-callback-owner`. Only after
specific approval use `--apply-callback-owner` to add the fixed redirect.
Rerun the plan and verify sign-in from Claude Code. This operation neither
updates the Worker nor adds a sign-in identity.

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

For `documents_save` supply the portal UUID as `organization`, initiative UUID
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
