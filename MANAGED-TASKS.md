# Historical integration · Connected task editor

This guide preserves the earlier RUDI Cloud integration and its isolated tests.
Current RUDI Workspace hosting uses [Cloudflare](CLOUDFLARE.md). The steps
below are for maintaining that earlier adapter only. They are outside the
Workspace installation, local CLI and MCP setup, and Cloudflare release path.

This integration mounts the original Projects editor on Cloud's authenticated task services. It requires a Cloud build that includes the project authorization contract and collaboration writer. The standalone HTML and reviewed viewer have no managed session or access to this route.

The standalone editor and Cloud package use the same schedule rows, filters, calendar controls, and document table. Cloud reads only what the signed-in session may see. Fit uses the first and last scheduled months visible to that session. The standalone brief can include an explicit finish date. Both support a custom window and presets through ten years. As the window narrows, filters and fold controls move into **View options** so schedule actions stay on one line. At widths up to 680 pixels the range and scale controls join them and the tab row scrolls horizontally. Resizing the host preserves the selected values.

Both editors use separate fields for role, assignee and status. The connected editor opens the assignment picker only from **Assigned to**. Role descriptions come from the scoped team view when available. Account permission levels stay out of the role filter. For status changes, open the task and use the permitted fields in the drawer. Connected mode requests current task details for the active view. Only approved transfers appear. Confirmation submits the original assignment, replacement and revisions to the existing writer. Other assignees stay in place. Local profile edits stay in the standalone plan. Cloud owns the role and eligible roster. The internal host currently supplies human members. A host that supplies supervised agent targets can use the same picker.

Cloud releases filenames under its Library policy. A section appears only when the file is also visible on the task through an authorized task read. The connected table offers location and type filters. External URLs, local folder edits and new files still require host support. Cloud supplies scoped reports and deliverables for reading. Document and deliverable creation, custom tabs, task creation and deletion, and project dates remain in the standalone editor. The host accepts authorized task updates, comments, reassignment and Team grants. A local access profile has no authority in Cloud. The connected settings view uses the server grant limits for each member, with Contributor displayed for the editor role.

## Shared layout

The connected page bundles the same `src/design-system.css`, `src/view-controls.mjs` and shared header as the standalone editor. Changes to these files flow through `scripts/package-cloud.mjs`. The connected status chart counts only tasks in the current response. The host supplies its own report and deliverable rows. The seven-tab contract and server-side permissions remain unchanged.

The packaged acceptance test checks all seven tabs at desktop and phone widths with synthetic owner, editor and viewer sessions. For release, pair the accepted Projects revision with the new package digest in the consuming Cloud build. Keep the existing verified package in service until that build is approved.

## Internal Cloud host

The production image runs compiled JavaScript. Generate an isolated server module folder from a reviewed Projects revision. Record the commit and printed SHA-256 value with the consuming Cloud change. Use a fresh directory for each build. The digest covers the eight module names, byte lengths and contents in sorted order. Do not serve the directory as static content.

```sh
node scripts/package-cloud.mjs dist/internal-projects
```

Import `createInternalProjects` from that folder's `index.mjs` in the Cloud server build. Pass an object with the 16 named service exports listed in [the Cloud adapter](src/managed-host.mjs) using Cloud's own compiled modules and shared app contract. The build includes the connected page, without test data, proof controls, a TypeScript loader or any sign-in implementation. The only HTTP response with HTML is the exact editor GET after a session and current Team grant check.

```js
const host = createInternalProjects(api, options, {
  tenantId, workspaceId, projectId, recordDecision, rows
})
app.on(["GET", "POST"], host.path, c => host.fetch(c.req.raw))
app.route("/", projectRoutes(options, host.projectWork))
```

- Use the existing Cloud identity, profiles and authority pool. Bind one approved internal project in one workspace. Use HTTPS and secure cookies. Only IPv4 loopback is permitted to use HTTP for isolated tests.
- Supply a durable `recordDecision(event, {scope, requestedBy})` for both paths. A missing recorder blocks startup. The optional `rows` loader is for approved reports and deliverables. Without it those lists are empty.
- Activate the Team tables through the reviewed Cloud migration process. Provision project members, approved audience and initial grants separately. Both Cloud membership and the stored audience must classify a member as internal. The internal host excludes other members from access, Team changes and reassignment. It enables no project creators or shares.
- The example shows the two server handlers. Register each exactly once inside the authenticated Cloud app. The Edge and persistent browser must both allow the same exact editor path and methods, with the existing origin, body and session checks. Keep the existing scoped project API. Leave other transports disabled for this project until they enforce the same policy. Do not overlay a second project router or change another workspace's routes.
- Keep the host disabled until the approved binding, migration, durable audit, and ingress are ready. Remove the binding and pilot ingress together for rollback. Preserve project data and history. This package does not change client viewers or the standalone editor.

### Packaged acceptance check

Build Cloud's API and app contract first. Use a disposable PostgreSQL 17 instance and test sessions, with the same environment as the local checks below.

```sh
RUDI_PERMISSION_POSTGRES_BIN=/opt/homebrew/opt/postgresql@17/bin python3 -B test/managed_permissions.py "$CLOUD" --internal "$PWD/dist/internal-projects"
```

The [internal suite](test/internal_permissions.py) loads the packaged editor and Cloud's compiled handlers. It checks an owner's permission changes, an editor's saved Notes, a viewer's read, partner exclusion, direct request denial, revocation and history. For hosted acceptance repeat with distinct approved human sessions on an internal project containing synthetic work. Check both paths after reload, and verify denial and the audit trail after revocation. Local proof sessions must never be used on the hosted app.

To exercise the compiled Cloud browser gateway as well, use a matching build that contains `apps/api/postgres/project-work/internal-browser.mjs`. Run the following in the same isolated test environment.

```sh
RUDI_PERMISSION_POSTGRES_BIN=/opt/homebrew/opt/postgresql@17/bin python3 -B test/managed_permissions.py "$CLOUD" --gateway "$PWD/dist/internal-projects"
```

The gateway suite requires the exact packaged source files, their pinned digest and Cloud migration `0047_project_team_storage.sql`. While the migration has a separate PR, supply that reviewed Cloud checkout as the final argument after the package directory. The suite applies it only in the disposable test database. It adds checks for workspace navigation, sign-in recovery, denial of unrelated writes and independent session decisions linked to Team history. It uses a test identity provider and a disposable PostgreSQL database. Hosted account acceptance is separate.

## Cloud Gantt

Select **Gantt** and choose a month, quarter, six months, year, two through five years, **Fit project** or **Custom**. The arrows step through preset periods. Fit includes the first and last visible scheduled months and uses the available width. A custom range includes both chosen dates. The date picker accepts 2000 through 2099. Zoom with the scale selector and scroll horizontally for more detail. These choices apply only to this page and make no project writes.

Drag a bar to move its dates together or pull a handle to change a single date. Escape cancels a drag. A row click still opens task details. For a task missing dates, fill in Start and Finish there. A parent move leaves its subtasks in place. The server checks the current Gantt tab, task and field permissions, project revision and policy revision. A stale or denied save clears the view and requires a reload. A viewer can adjust the display without changing dates.

The standalone editor uses the plan's saved range, three months by default. The reviewed viewer has no scheduling controls or write path. No date or permission changes are applied on opening a project.

To test the packaged timeline on the isolated Cloud gateway, use the same package and temporary PostgreSQL configuration as above.

```sh
RUDI_PERMISSION_POSTGRES_BIN=/opt/homebrew/opt/postgresql@17/bin python3 -B test/managed_permissions.py "$CLOUD" --gateway "$PWD/dist/internal-projects" --timeline
```

## Team permissions

Open **Team → Permissions** as the internal project owner. Only people already approved for this workspace and project are eligible. The owner can hide or show seven tabs within the workspace limits. Tasks and Gantt can also allow editing for an eligible editor. **Edit task fields** controls actual task patches independently of posting and reassignment. Gantt access also limits dates in Tasks. The other five tabs are read-only surfaces in this adapter.

Choose **No access**, **Read**, or **Read & post** for internal comments when available. Only editors with Tasks set to Edit can post or receive a time-limited reassignment delegation. **Keep current** preserves its existing deadline. New delegations last 24 hours or seven days. A viewer cannot become an editor through this panel. A restricted partner cannot receive private Notes, comments, author names or posting controls. The separate **Task access** command shows the effective rights on individual tasks and supports a read-only preview.

**Revoke access** requires confirmation. It removes the member's project grant and preserves the work. **Restore access** starts with hidden tabs and requires an explicit choice. This panel does not invite people, change workspace membership, grant agent authority, edit a published viewer or change a provider login.

### Local PostgreSQL binding

The [Team schema](scripts/team-permissions.sql) is a candidate for review alongside Cloud's project-work schema. It is exercised in a disposable database. There is no automatic migration or default enrollment. The host must select one source of policy for a given binding.

```js
const editor = await managedTasks(cloudRoot, options, {
  tenantId, workspaceId, projectId, teamPermissions: true, rows, recordDecision
})
const loadCollaboration = editor.collaboration(recordCloudDecision)
const projects = projectRoutes(options, {
  workspaces: [{ workspaceId, creators: [] }], loadCollaboration
})
app.on(["GET", "POST"], editor.path, c => editor.fetch(c.req.raw))
app.route("/", projects)
```

Supply Cloud's trusted tenant profile, an authenticated session, and both decision recorders. The same resolver is designed for the scoped Cloud transports. Bind and test each exposed transport before a pilot. The browser API and the editor were tested together. Hosted MCP still needs its own binding and acceptance. The resolver only covers the explicit workspace and project. Do not expose a parallel unrestricted project route.

- A trusted provisioner supplies one `project_team_access` row per project. Its tenant, workspace, project and owner must match the locked project. `audience` maps current principal IDs to the server's role, internal status, maximum tab levels and lists of permitted IDs under `tasks`, `file`, `deliverable` and `report`. Scope every record, including each task's ancestors. Provide `rows` for approved report and deliverable data. A missing list grants no records. The scoped Library returns approved filenames without file bytes or URLs.
- `grants` maps approved IDs to seven tab levels, an edit flag, a comments mode and a nullable delegation deadline in epoch milliseconds. Provision an active internal owner with Team edit and Overview read access. Only the server determines ownership, identity, workspace status and available roles. Changes to the audience also require a new policy revision. Missing grants deny project access. See the fictional provisioning in `scripts/managed-proof.mjs` for the data shape.
- A Team mutation validates both policy and project revisions. Cloud checks the owner and the current subject. The locked transaction advances one revision and writes the before and after grants, requester, subject and decision ID to `project_team_history`. An audit failure rolls the change back. Preserve this sensitive history on the server. General decision retention is the host's responsibility.
- The server checks each request. The browser also checks the policy version on focus, when returning to a visible tab and every five seconds while active. A change clears stale data and asks the user to reload. Any unsaved input in that view is discarded. Browser timer throttling can delay visual invalidation. No write relies on the timer.

## Existing host-supplied policies


Load [managed-host.mjs](src/managed-host.mjs) from the server using a TypeScript-aware Node runtime. Pass a trusted, absolute Cloud source root, its existing ApprovalUiOptions and one explicit workspace and project binding. Only mount bindings the host has enabled. Route the exact path on the configured public origin to the returned Fetch handler. The host must keep its session cookie and use the same policy resolver on every other project write or read path.

```js
const editor = await managedTasks(cloudRoot, options, {
  workspaceId, projectId, loadCollaboration, recordDecision
})
app.on(["GET", "POST"], editor.path, c => editor.fetch(c.req.raw))
```

The route is `/workspaces/{workspaceId}/projects/{projectId}/task-editor`. GET returns a data-free page. The page posts JSON to its own path with the browser session. Cloud checks the origin and session, locks the current membership and project for saves, then rereads authority after commit before releasing the response. The browser never supplies a principal or a grant. Avoid logging cookies, request bodies or responses.

- `loadCollaboration(client, {scope, actorId, taskId})` is the Backend LoadCollaboration interface. Supply current, locked policy facts from the same transaction, or return null for missing access. Use one policy revision across the project and increment it for changes. Load human targets and owner delegations from trusted records. The browser can inspect rights and use an existing grant. It cannot issue one.
- `recordDecision(event, {requestedBy, scope})` is the host's decision recorder. Keep the authenticated requester distinct from the evaluated subject of a member lookup. Cloud's writer separately records the actual change, authenticated actor, receipt and decision references in PostgreSQL.
- The handler supports projects with visible tasks and one human assignment per task. The task revision is the stored project revision, so a competing change anywhere in that project can require a reload. Restricted agent-policy documents require Cloud's separate audience projection and fail closed here. This route does not run agents or convert local co-assignees.
- A failed or interrupted response can follow a committed change. Reconcile the current project before retrying. The editor never automatically retries a write. Access is checked on requests. The host can dispatch `rudi-task-invalidated` to clear an already open document on a revocation notice.

## Repeat the local checks

Use Node 24, Python Playwright with Chrome, and PG17 binaries. Define CLOUD and CONNECTORS as absolute paths to the respective Cloud checkouts with dependencies installed, their matching app contracts built and the project permission changes present. The test harness creates an isolated PostgreSQL instance on a temporary private socket and a loopback HTTP listener. It uses generated browser sessions and fictional work. No provider login or existing database is required.

```sh
node --test
node --input-type=module -e 'import {build} from "./scripts/package.mjs"; import {readFileSync} from "node:fs"; import {strictEqual} from "node:assert"; strictEqual(readFileSync("index.html","utf8"),build())'
python3 -B test/layout.py
python3 -B test/navigation.py
python3 -B test/task_drawer.py
python3 -B test/tabs.py
python3 -B test/workspace_ui.py
python3 -B test/task_permissions.py "$CONNECTORS"
RUDI_PERMISSION_POSTGRES_BIN=/opt/homebrew/opt/postgresql@17/bin python3 -B test/managed_permissions.py "$CLOUD"
RUDI_PERMISSION_POSTGRES_BIN=/opt/homebrew/opt/postgresql@17/bin python3 -B test/managed_permissions.py "$CLOUD" --team
git diff --check
```

[Managed permissions](test/managed_permissions.py) uses the actual Cloud session, authorization, project writer and PostgreSQL records. The [Team suite](test/team_permissions.py) exercises both Cloud HTTP paths, four signed-in users, grant changes, stale writes, revocation and transaction rollback. The [proof harness](scripts/managed-proof.mjs) seeds synthetic sessions, scoped policies and delegations. Its administrative controls run only over the test process pipe. Never mount the proof harness as an application. The [separate contract checks](test/task_permissions.py) use the Connectors decision service with an in-memory record to cover co-assignees and agent supervision. Screenshots are written under `output/playwright/`.
