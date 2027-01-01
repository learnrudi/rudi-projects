# RUDI Workspace on Cloudflare

## Investigate a failed save

Use the support reference displayed in the editor or the
`X-Workspace-Reference` response header. A reference identifies a request.
It grants no access. Start in that deployment's private application logs.
Match the reference and release to the tested Worker. The diagnostic release
is the first 20 hex characters of the SHA-256 of the unmarked bundle with
the original placeholder intact. Deployment verification continues to use
the separate full digest of the final bundle.

`workspace.failure` events contain the server time in milliseconds, service,
route category, release fingerprint, status, safe error class, random reference
and duration in milliseconds. The application omits the URL, identity, request
content and raw exception. An MCP tool error inside a successful transport
has logical status 500. A returned 5xx without an exception has class
`unavailable`. Rejected saves are warnings. Count size, conflict, validation
and access outcomes separately from service failures. A missing log entry
never proves a write failed. Verify the current revision before retrying.

### Rehearse the alert and recovery

For a single controlled exercise, see the
[staging drill and rollback plan](docs/staging-alert-drill.md).
The local tests use simulated email. A staging change and one real test
pair require review and approval before deployment or delivery.

The proposed defaults for review are seven days of restricted event retention
and the on-duty Workspace operator as first responder. Confirm the named duty
owner, private destination, retention and provider metadata controls before
enabling delivery. Verify what the platform itself collects separately. This
code neither configures Cloudflare nor subscribes a responder.

Run `node cloudflare/incident-monitor.mjs` with a chronological JSON line
stream of just the normalized application events for **one deployment**.
Never pipe raw invocation logs or customer payloads. The process keeps
only an in-memory window. It writes an alert to stdout on the third distinct
5xx reference for one service and route in five minutes. Check the affected
build, hold rollout and follow the approved recovery procedure. No alert
authorizes rollback.

For recovery, exercise the affected route with an authorized synthetic record.
Verify the operation and read back any save. Feed one trusted
`workspace.probe` event per verified success using the same service and route,
the measured release, HTTP status and numeric time in milliseconds. Two
successes on the same release at different times within five minutes, with
no intervening failure, emit one recovery. Silence, a restart and ordinary
HTTP 200 responses are insufficient. Reconcile active incidents manually
after a restart. An approved integration must supply the event stream, probes,
delivery and durable incident state.

Run `node --test cloudflare/checks/diagnostics.mjs cloudflare/checks/save-recovery.mjs`
and `python3 -B test/save_recovery.py` before rollout. On an authorized isolated
deployment, inject a temporary failure, correlate the private event and build,
check notification delivery, confirm redaction and verify recovery.

### Check delivery from stored incidents locally

Run `node --test cloudflare/checks/incident-delivery.mjs` with Node 24.
The tests use synthetic records, disposable SQLite files and a simulated
mail provider. Neither the editor nor a deployed Worker starts this code.

For a joint rehearsal with the persistent collector, use a new private
directory, a dedicated SQLite connection for receipts and the same synthetic
deployment ID as the collector. Supply only the collector's trusted
`readCapture()` output in order. The incident ID relates an alert to its
deployment, service, route and reference. It does not authenticate the source.
Keep the submission function local. Records cannot select an address.

```js
const messages = []
const delivery = incidentDelivery(receipts, {
  deployment,
  submit: async message => {
    messages.push(message)
    return {messageId: "simulated-" + message.key}
  }
})
for (const row of collector.readCapture()) {
  const outcome = await delivery.deliver(row)
  if (!["accepted", "duplicate"].includes(outcome)) throw Error(outcome)
}
```

After reopening both stores, replay the captures and check that no additional
messages appear. Each submission uses the incident ID and event as its key.
The claim commits before submission. A unique provider acknowledgment
marks it accepted. A missing receipt, interrupted process or failed receipt
write leaves a claim for review. Reconcile it with the provider before any
manual action. Replaying the capture never retries that claim. Recovery
requires a confirmed earlier alert for the same incident, service and route.

Call `delivery.maintain()` during idle periods in a rehearsal. Claims and
receipt hashes expire seven days after each transition. A recovery whose
alert receipt has expired stays on hold. Live delivery requires a separate
approved operator, private storage, trusted inputs, retention checks and
an independently verified destination. The rehearsal schedules nothing.

Start with [the web release workflow](docs/web-staging.md) for localhost,
automatic staging and the one-time production approval.

See [the architecture guide](docs/architecture.md) for ownership and [the
local tool reference](docs/cli-mcp.md) for file-backed operations. Access
authenticates the browser. Workers verify the actor, D1 memberships, tab
permissions and revision. D1 holds plan records and private R2 holds uploaded
files. The old managed editor is independent of this deployment.

See [owner MCP setup](docs/remote-mcp.md#owner-connection) for real online initiatives. The local MCP package stays file-backed. Keep hosted [Task Manager
updates](#task-manager), account permissions and activity history on their
existing routes. The [remote MCP pilot](docs/remote-mcp.md) uses a separate Worker,
owner-only Access application and managed OAuth. Its examples are synthetic.
No local label creates a provider grant.

Use format 5 for snapshots with initiative connection labels, including those
with task links. Upgrade all readers, writers and plan finders to support it
before saving labels. Keep earlier profile connector notes intact.

## Workspace branding in 0.9.18

Keep the existing Worker, Pages project, D1 database, R2 bucket, DNS records and registered Access audiences. The public dashboard, example editor and portfolio use the same Pages project and browser storage as before. Build the complete static site with `node scripts/package-demo.mjs <new-directory>` and test both the old bookmarks and the new sign-in destination. Verify the account, production branch and current deployment before an approved Pages release. Never upload a checkout or a private plan.

The branded [public demo](https://demo.workspace.learnrudi.com/) runs on a separate static service.
From the current accepted main revision, copy only `cloudflare/demo-static.jsonc`
to `wrangler.jsonc` in a fresh temporary directory. Run
`node scripts/package-demo.mjs <temporary-directory>/site --workspace-host`.
This command includes the dashboard, editor, portfolio, error page, headers
and content-addressed scripts for the app and on-demand PDF viewer, plus **every** company in `assets/company-demos/catalog.json`. Never deploy
the generic Pages build to this host. A static upload replaces the entire site.

The catalog pins the SHA-256 of each packed company payload, including
edition IDs, independently of its presentation. Every branded build renders
all entries with the current shared editor, public completion controls and PDF
viewer. The company picker keeps the original URL and browser draft key.
Company pages also retain timed meetings in version 7 snapshots. If a shared
model change would discard a field, or an adapter no longer matches, the
build stops before generating a site. Do not reset editions for design changes.
Each route gets a new script policy and search exclusion rules. Search
exclusion is not access control.

### Company URLs on the separate public demo host

Build the new host from reviewed main with
`node scripts/package-demo.mjs <temporary-directory>/site --company-host`.
Copy `cloudflare/company-demos.jsonc` to that directory as `wrangler.jsonc`.
This static service has its own deployment and no private bindings. It serves
`demo.learnrudi.com/workspace` and `/workspace/{company}` for every approved
catalog entry. Check the complete catalog and generated headers. Test with
`python3 -B test/company_urls.py` and dry-run the exact directory before
publishing. Keep the existing branded service and Pages site running without
redirects. Their paths, browser keys and private save handoffs stay intact.
The new host saves drafts locally. It has no private save handoff.

For a first deployment confirm the account, active zone and absence of an
existing service, conflicting Access policy, route or hostname. Upload only
the reviewed static assets with previews and workers.dev disabled. Require a
single addition in the custom domain change preview with no conflicts,
updates or removals. Never override DNS or another service. Verify HTTPS,
the exact live deployment, all company pages, editor assets, personal and
portfolio links, and old drafts before sharing links. Stop on any uncertain
result. Restore the previous verified static version on regression. For a
first activation with no previous version, keep using the two original hosts
and request approval to detach only the newly created binding.

To move a draft, open its original link in the browser that holds it and
choose **More → Export JSON**. Open the matching example or company view
on the new host and choose **More → Import JSON**. Bookmark the new copy.
Import creates a separate browser draft and never uploads the file. Keep
the export as a backup. **More → Open original demo** returns to the earlier
site. For a personal draft use the original saved URL to return to it.

### Publish a new company demo

Review the generated fictional demo, its display name, documents, links
and exact SHA-256. In the feature checkout, build the company release once.

```sh
node scripts/package-demo.mjs "$site" --workspace-host --company "$slug" "$reviewed_html" "$approved_sha256"
```

This builds the complete branded site and automatically registers the
approved page in `assets/company-demos/`. Repeating the same input with a
fresh output directory leaves the catalog unchanged. Changed content for an
existing path stops the build. Never import a private workspace, customer
export or arbitrary HTML. The separate Pages build rejects company inputs.

Include the resulting catalog and sample JSON in the same PR. Only the reviewed
data is imported. The supplied HTML and scripts are never deployed. Once merged,
build the site from accepted main using the normal
`--workspace-host` command above. The source HTML is no longer required.
Packaging makes no network calls. Only deploy the reviewed build from main.
Do not copy extra pages into the output directory or upload them separately.

For an approved replacement, compare the existing and revised page, preserve
the other releases and update the reviewed content digest alongside its source data.
Test existing drafts, meetings and company navigation on each design release.

Before an approved deployment, compare the current live company list with
the catalog, check the RUDI account, domain, routes, DNS and prior version,
and dry-run the exact directory. Stop if a live page is missing from the
candidate. Verify all catalog paths, their response headers and refresh in
a browser before and after publishing. Retain the branded cache policy
`public, no-cache, no-transform` to prevent injected analytics breaking the
script hashes on HTML. The `/demo-*.js` rule replaces the HTML cache policy
only for content-addressed scripts. Serve those assets with compression and
a one-year immutable lifetime. Keep every generated file together. Verify
the HTML policy, asset integrity, cache headers, transfer encoding, example
switches, offline Save copy and PDF preview after a release. Use `wrangler deploy --config <temporary-directory>/wrangler.jsonc`
only for the approved revision and existing static service. Keep it free of
compute, private bindings, preview URLs and additional routes.

Both demo roots route to `/workspace`. Serve `workspace.html` as the dashboard and keep `index.html` for existing query-based example and draft URLs. Verify the dashboard, editor and portfolio with the generated script hashes. Never route the public demo through the private Worker.

Both sites open the protected workspace for sign-in. The branded site uses `/workspace/save/demo` while Pages uses `/workspace/save`. Each accepts the matching origin and opener only. A user must review a draft before saving it. Drafts stay with the browser and address that created them. Test both sites and both save paths on every demo release.

1. In the accepted primary checkout, run `node cloudflare/keychain.mjs --plan-base-invites` for an approved sender change. Use `--publish-base-invites` to migrate the base Worker and its recorded sender, then recheck `--plan-base`. Normal base releases preserve the recorded sender. A failed switch restores the previous version with its original sender binding.
2. After the current base is verified, use the interactive provisioner with `node cloudflare/keychain.mjs --plan-workspace-branding`. Check the number of pending label changes. The command verifies three pre-existing Access applications, each with a dedicated reusable policy. A collision, unrecognized name, shared policy or unexpected destination stops the operation.
3. With permission for these names, use `--apply-workspace-branding`. The workspace, original owner and shared guest applications and their matching rules use **RUDI Workspace**, **RUDI Workspace — Owner** and **RUDI Workspace — Guests**. The operation preserves identifiers and checks the remaining settings after each update. It never creates an Access object. If interrupted, run the plan again before resuming. Stop on any unexplained difference.
4. Recheck `--plan-workspace-branding` for zero pending changes and `--plan-base` for the current Worker. Verify the three signed-out screens, the signed-in dashboard, old links and both workspace redirects. Confirm that no invitation or permission changed. No company deployment is part of these commands.

## Protected workspace in 0.9.17

The private main app opens at [RUDI Workspace](https://workspace.learnrudi.com/). Its Access application must cover both the existing private path and the new host with the same audience, login methods and policy. The new host redirects `/workspace` and `/workspace/` to the root. API, invitation and editor paths stay under `/workspace/`. Existing links on the original domain continue to work. Guest and file routes retain their separate hosts and access checks.

After a separately approved base publication, run `node cloudflare/keychain.mjs --plan-workspace-domain` in the accepted primary checkout. This interactive provisioner verifies the current base, checks for conflicting apps, Worker routes and DNS and previews the single hostname. With explicit authorization for that hostname, run `node cloudflare/keychain.mjs --setup-workspace-domain`. It adds only the destination to the existing Access app and validates it before binding the production Worker. It cannot replace DNS records. If DNS or TLS is still propagating, repeat the plan. Verify the HTTPS login challenge for the root, both redirects, API, save and plan routes. Recheck `--plan-base`. Routine service releases have read-only Access credentials.

The base and reviewed portal plans declare the additive `workspace_profiles` table for private display cards. Inspect the table status and review the scoped portal proof before approval. A mismatched table stops the update. Each deployment stores its own authenticated cards. A profile never conveys permission. Owner self-linking checks active membership, the current project revision and an existing person. Unlinking verifies the saved link. The owner can review access for the approved plan only. Private projects have no viewer grants.

For an approved company portal, use the exact verified company host and `/workspace/` for the viewer dashboard. A new portal or collaborative organization request may set `companySubdomain` to its own normalized company ID. This never renames an existing host. The older project-specific viewer link remains supported. The private owner uses `/projects/workspace/home` and guests keep their separate shared paths. Only the authorized viewer tabs and reviewed fields are available on either viewer path.

### Rehearse both private addresses locally

Phase 1 adds an entry point to the same RUDI Worker. Keep the current private address as the default for generated links. The proposed entry requires separate Cloudflare approval and verification before anyone uses it online. It creates no second database, file store, identity or client deployment.

| Route | Behavior to preserve | Recovery |
| --- | --- | --- |
| `workspace.learnrudi.com/` and its `/workspace/*` routes | Dashboard at the root, existing bookmarks and internal invitations | Keep the current domain and Access destination throughout. |
| `rudi.learnrudi.com/workspace` | Same plans, permissions and files. A trailing slash returns to this path. Other paths outside this subtree remain unavailable. | Return to the existing dashboard or put the same plan path and fragment on the existing host. |
| `rudi-projects.learnrudi.com` | Original Workspace path, original projects and shared guest links keep their respective sign-in rules. | Retain all existing destinations and guest permissions. |
| `demo.workspace.learnrudi.com` and `rudi-projects-demo.pages.dev` | Save online still opens the current private host. | Reopen the original demo in the same browser profile to recover its drafts. |
| Customer portals | The organization switcher keeps the registered portal host and its separate sign-in. | Use the existing customer bookmark. No portal changes are part of this rehearsal. |
| `workspace-mcp.learnrudi.com/mcp` and `project-files.learnrudi.com/s` | Agent and file access remain independent of the dashboard. | Leave existing agent connections and file URLs intact. |

Run `node --test cloudflare/checks/workspace-{domain,profile,portfolio,switching}.mjs`, `python3 -B test/online_workspace.py` and `python3 -B test/workspace_switching.py` in this checkout. The tests use local fixtures and intercepted browser requests. They check sign-in recovery, same-origin writes, shared revisions, stale saves, revoked access, original project links, sharing and the return from Portfolio.

The hostname setup command above only manages `workspace.learnrudi.com`. The release check accepts the additional exact path on the same Access application and verifies the Worker, zone and login challenge. A partial configuration must stop the release. Before any cutover, independently check DNS and TLS, verify a real sign-in and open an existing deep link through both addresses. A new host can require another sign-in. If those checks fail, retain the current URL and restore only the added hostname and Access settings to their reviewed prior state under separate approval. Leave plans, memberships and files in place.

### Add the private RUDI address

Use a clean reviewed main checkout with the exact approved web build already published. The interactive provisioner supports two separate commands for the RUDI address. Run the preview first.

    node cloudflare/keychain.mjs --plan-rudi-workspace-domain

Expect only the exact additional Access destination and one new hostname on the existing Worker. Stop if the existing sign-in, policy, issuer, zone, Worker or proposed hostname conflicts. With authorization for this specific change, run the setup.

    node cloudflare/keychain.mjs --setup-rudi-workspace-domain

Setup adds the protected path before binding the hostname. It refuses DNS replacement, preserves existing destinations and rechecks the root login. For an interrupted setup, repeat the preview before resuming. An Access destination without its domain blocks ordinary releases. Only this setup can resume that partial change.

Verify both HTTPS entry points, the same private plan and a file with an authorized account, then run the preview again and recheck the base release plan. The new host serves only the Workspace subtree. Leave the existing host, guest links, file delivery and agent endpoints in place. This operation needs no database migration, file transfer or customer release.

## RUDI online pilot

The [public demo](https://demo.workspace.learnrudi.com/) stays anonymous. Choosing **Save online** opens the authenticated [RUDI Workspace](https://workspace.learnrudi.com/) in a new tab. The browser checks the origin and the sending window before transferring a snapshot. No plan is sent in a URL. The owner reviews the snapshot before submitting it. If the browser separates the tabs, sign in, then try again from the original. Alternatively use **More → Export JSON** and **Import plan**. Keep exported files private.

The [local workspace tree](docs/workspace-tree.md) is a filesystem layout. Hosted saves use the storage below. Supporting directories on disk are never uploaded automatically.

The designated RUDI owner can save Projects, Campaigns and Operations. D1 stores plan metadata, access, revisions and invitation activity. Uploaded library files live in private R2 under a plan-specific prefix. The Worker checks the saved plan and files before reporting success. Identical draft submissions within the same client selection find the same plan. A retry cannot overwrite newer online work. A changed local draft is a separate snapshot. Continue from **Workspace** to edit the shared version. Reload to see other people's changes. If a save conflicts, download a copy before reloading and reconcile edits.

### Workspace dashboard

The base release applies the repeatable `workspace.sql` migration. Each enabled identity in the original and online partitions gets one organization account. Settings → Organization sign-ins lets the owner register an address before granting any initiative. Registration sends no email and changes no Access policy. Removing the last initiative leaves the account with no content. A suspended account stays suspended across imports, invitations and migration retries.

Portfolio combines the accessible schedules and Libraries. Only initiatives with the Gantt permission appear on the timeline. The base Library fetches titles on demand and opens the source Library for file access. Reviewed portals keep the approved document links. A guest with two or more accepted initiatives can open `/shared/portfolio` through the initiative menu. It checks the guest audience, grant, role and tabs again on each request. The public demo uses one browser-local example identity and synthetic initiatives, with no production sign-in or database.

The dashboard requests `list` with `dashboard: true`. Other callers keep the previous response. The Worker checks active membership and allowed tabs before returning task or team details. My work uses a confirmed sign-in link for each initiative. The base owner can link or unlink their own human profile using a current initiative revision. The workspace rechecks access when opening an initiative.

On a phone, check **+ New → Import plan**, the account menu and **Portfolio → ⋯**. The compact list uses the same access and business unit controls as the wide table. Test search, filtering, clearing a filter and keyboard focus on both sides of the layout change.

Apply the repeatable `cloudflare/workspace.sql` schema with the base release before activating the new dashboard. It adds `workspace_unit_settings`, `workspace_units` and `workspace_unit_plans`. Units start off. Enabling them in Settings seeds four editable names. Classifying an initiative leaves its document, owner, access and storage unchanged. A stale edit requires a refresh. The recovery checks include all three tables.

For 0.9.31 apply the repeatable `cloudflare/workspace.sql` schema before
enabling either the base Worker or owner MCP workflow tools. Verify
`operation_records` and its unique per-project request and version constraints.
Use the existing Workspace Access policies and private D1 and R2 bindings.
A recovery checkpoint must cover operation history and referenced result
objects under `projects/<slug>/runs/<run-id>/<digest>`. Retain both stores
across rollback. Verify a synthetic run, result readback and access denial
before enabling real work. Deploy the owner Worker separately through its
guarded release procedure. An app release alone leaves clients unchanged.

In 0.9.28 the base app also creates `workspace_team_titles` and `workspace_team_choices`. Both are owner-scoped and included in the recovery inventory. The title follows a directory profile. The menu stores reusable role and group names. Roles, groups, responsibilities and supervision stay on each initiative. Only the owner of an eligible, unfiled online initiative can change these assignments through the directory. The dashboard uses the current revision and request ID for edits and Undo. Neither a label nor a directory profile changes sign-in links, membership or permissions.

Exercise these flows with `python3 -B test/workspace_directory.py` and `python3 -B test/workspace_dashboard.py` on sample plans. Confirm that a failed save keeps the user's input and that a stale revision leaves the latest assignment intact.

Run `node --test cloudflare/checks/workspace-overview.mjs test/team.test.mjs` for access, profile links, unit conflicts and file compatibility. Run `python3 -B test/workspace_overview.py output/playwright/organization-core` for an isolated browser walkthrough with screenshots. The test uses a disposable Worker, synthetic identities and local storage.

### Onboard a customer

From the owner’s **Settings → Manage existing client labels** page, select **Onboard customer**.
Choose an outreach campaign for prospects, draft sequences, pipeline and follow-up work.
Choose an editable project for project work or a read-only portal for a reviewed client view.
Enter the organization and initiative names and starting month. Review the proposed address
and dedicated resources. Edit or cancel to discard the preview. No records, memberships or
invitations are created. **Copy setup** copies only these form values and the format version.
The text contains names. Treat it as private and use only the authorized operator device.

In **Launch Project.command**, open **Use setup from Workspace → Clients** and paste the
settings. Check the exact address, owner name and email, branding, membership, charges and
sign-in scope. An empty contributor and viewer list starts a collaborative campaign with
only the owner. Only the owner can change prospects and drafts. Contributors can update
shared schedule items. This launcher sends no outreach or invitations. The reviewed portal
still requires a viewer and an approved brief. Check the proposed short hostname separately
for conflicts before authorizing launch. The preview has no provider access.

The operator can also enter these settings directly. New organizations default to
`<company>.learnrudi.com`. New collaborative workspaces and read-only portals use
`<company>-workspace` for the Worker, `<company>-workspace-db` for D1 and
`<company>-workspace-files` for private R2. The same Worker name is suggested
for an optional private repository. No repository is created by this flow.
Use at most 47 URL characters in a new company ID so the bucket name fits.

The first launch saves the resource naming convention in the local receipt.
Keep that receipt for retries, reuse and releases. Unversioned receipts retain
their original `-projects` resources, even on a short host. The existing RUDI
deployment keeps its original names. If old resources exist without a receipt,
stop and reconcile the registration. Never create replacements by renaming.
Select the originally registered address on reuse.
An existing hostname cannot be renamed in this flow. Programmatic requests opt in by
passing the normalized client ID in `companySubdomain`. Use `initiativeType: "campaign"`
for a collaborative campaign. Omitting `companySubdomain` retains the older `<company>-projects.learnrudi.com`
address format independently of storage naming. The default initiative is a project.

Verify both the root and initiative sign-in, reopen the saved campaign, check member denial
and record the result before handoff. The short collaborative root routes the signed-in
member to their first active initiative. Use the direct link for another initiative.
Retry interrupted launches with identical reviewed values. Stop on a mismatched receipt.
This step leaves switcher registration, MCP enrollment, customer data and repository creation to their separate approved workflows.

### Attach a client folder to a dedicated Workspace

Start in the client's own registered Codex workspace on the operator Mac. Keep that original directory. Point `operator` at the absolute path of the approved application's `cloudflare/keychain.mjs`. The operator resolves the existing Clients share through the installed client helper. It requires the exact parent, a pre-existing `workspace/`, the approved operator account and the short collaborative address. A project name, arbitrary filesystem path or pasted URL cannot select a client. Portals, chapters and legacy addresses use their existing workflows.

For a new launch, run `node "$operator" --serve` from this workspace. Select the v2 folder option, check the displayed destination and review the launch. The equivalent reviewed `--launch` request includes `"clientFolders":true`. The operator checks for conflicting local plans **before** provisioning, then verifies the completed registration before adding the missing folders. If the online launch succeeds but the local step stops, use the existing registration flow below. Do not launch a replacement.

For an existing hosted project or campaign, preview the exact original client name, slug, type and current owner. This fictional example uses a campaign.

```sh
printf '%s\n' '{"client":"Sample Studio","slug":"outreach","type":"campaign","owner":"owner@example.org"}' |
  node "$operator" --plan-client-folders
```

Review the URL, relative folder, legacy routing suggestions and missing paths. With approval to apply that plan, submit the same JSON with a `proof` field containing the returned digest to `node "$operator" --connect-client-folders`. The operator checks the registration, live Worker, private bucket, sign-in gate, D1 initiative and enabled owner again. A changed plan, conflicting ID, unsafe link or existing initiative folder without a verified link stops the operation. Preview again after any change. A repeat preview should have an empty `missing` list. Reopen the README link and verify the signed-in editor with the owner.

This adds only missing v2 directories and the initiative's README and hosted reference. The hosted plan stays authoritative. No provider mutation, record migration, upload or access change is part of attachment. Preserve existing machine metadata and review historical records with their owner before adopting a new home. See the [local layout](docs/workspace-tree.md).

### Organize work by client

Open **Settings → [Manage existing client labels](https://workspace.learnrudi.com/#clients)** as the designated RUDI workspace owner. Existing plans start under **Unassigned**. Create a client and choose **Add existing**, or choose **New project** for a fresh online project. You can also select a client during **Save online** or **Import plan**. Each direct creation starts a new project, even if another has the same name. Retrying a draft import with the same client selection preserves the first copy. Use **Move** to change placement on an existing copy. Search works across client and plan names.

Client names and placements are workspace metadata. Only the base owner sees them. Moving a plan retains its team, file links, permissions, URL and private R2 path. Review active links and sign-ins before a change of audience. An original pilot stays owner-only. No client-level sign-in or access inheritance is created. Removing an empty client keeps all plans and files intact.

This is separate from launching a dedicated organization or a branded portal. Those deployments keep their own authorization and storage. A matching name does not import, connect or migrate a portal. Creating a filing label needs no Cloudflare setup.

The base publication applies the repeatable workspace schema. It adds `workspace_clients` and `workspace_client_plans` to the current D1 database. It leaves `projects.client` reserved for deployment ownership. Plan creation and placement commit in one batch. Stale client edits and competing moves require a refresh. Check with `node --test cloudflare/checks/workspace-clients.mjs` and `python3 -B test/workspace_clients.py`.

### LearnRUDI portfolio

The owner can choose **Portfolio → All Initiatives → Portfolio Gantt** when two or more eligible initiatives are available. The workspace route at `/workspace/portfolio` checks the workspace sign-in and the designated owner, then selects active plans with an enabled owner membership from the original and online RUDI partitions. It includes only plan names, navigation paths, sections and schedule fields. Individual editors retain their own sign-in checks. Other organizations, guest links, restricted views, previews and downloaded copies receive no LearnRUDI picker data.

The public Pages route at `/portfolio` reads only the three examples and their browser-local drafts. It uses the same read-only Gantt, project menu and controls. The demo has no connection to the private portfolio.

### Switch workspaces

The owner chooses an organization in **Account → Clients** or in the **Workspace** menu. The directory returns organization names and opaque membership IDs. The base site redirects the current tab to the portal’s `/projects/workspace/home`. It no longer hosts a portal preview or serves the old `workspace` API action. Client labels in RUDI only group RUDI-owned plans.

The portal verifies the owner’s sign-in and enabled membership for the primary project. The shared dashboard shows Overview, Team and Settings. Portfolio appears when the signed-in person can open more than one active initiative. The direct project handoff still opens the primary editor. Old project and portfolio bookmarks also hand off to that portal. Use Back to return. A denied handoff shows no initiative data and never falls back to RUDI plans.

A [Cloudflare Access session](https://developers.cloudflare.com/cloudflare-one/access-controls/access-settings/session-management/) can sign the same person into both sites. Each application still needs its own Access token and verifies its own permissions. A session expiry or policy can require sign-in again. The base Worker sends no identity, credentials or project contents in the redirect.

For the first release, plan both targets. With approval, update each registered portal before switching the base Worker to these routes. Verify the portal entry point with an authorized owner and verify denial for the viewer audience. An older portal rejects the new paths. Then follow the scoped base release procedure. The additive schema creates an empty `workspace_memberships` table. Register a workspace only for an approved portal that already has the same owner. Use the configured primary checkout and the exact client, host and reviewed project slug from its launch registration. Supply only the organization’s display name. The verified slug remains an operator check. New registrations leave the legacy project label empty and existing labels stay out of dashboard responses. Keep live values out of Git.

```sh
printf '%s' '{"client":"example","host":"example.learnrudi.com","slug":"launch","name":"Example Studio"}' | node cloudflare/keychain.mjs --plan-workspace-membership
```

Check the identity, access and portfolio result. With approval to add that entry, use the same input with `--register-workspace-membership`, then repeat the plan to confirm it is current. This writes one base directory row. It cannot enroll arbitrary URLs, change an existing registration, grant portal access or publish the portal. The switcher checks the signed-in owner, issuer and enabled directory membership on each visit and handoff. The portal independently checks live access. A directory entry can remain visible after portal access ends until disabled separately. Disable the corresponding directory membership when offboarding. A disabled entry cannot be reactivated by rerunning registration.

Run `node --test cloudflare/checks/workspace-switching.mjs` and `python3 -B test/workspace_switching.py` for local checks.

### Share a project by email

#### Add a person with immediate access

On a saved base RUDI plan with guest sign-in enabled, the owner can use **Team → Add person**. Enter a new **Sign-in email**, choose **View only** or **Contributor** and review **Visible tabs**. Viewers start with Overview. Contributors start with Overview and Tasks. Sharing Tasks or Gantt includes the full schedule and comments. Library includes all project files.

- **Send invite** starts checked. **Save and send invite** grants access, then emails the project link. The recipient signs in with that address. There is no separate acceptance step.
- Uncheck **Send invite** and choose **Grant access** to give the same access quietly. Copy the project link or use **Email project link** later from **Share project** or **Invite team**.
- Choose **Team only** or leave the email blank for an assignment profile. The name and role are saved. No sign-in email is stored on the profile, no access is granted and no email goes out.

Existing sign-ins keep their saved tabs unless you change them. Link an active account without sending another invitation. Pending invitations still require acceptance. Use the separate link flow below to reinvite someone whose access was removed, preserving any previous limits. Remove access from **Share project** or **Invite team**. Removing a profile alone leaves access in place.

The Worker saves the profile, sign-in link, membership and tabs together. If the mail service fails after the save, the form reports that access is saved and offers the project link. Check the recipient before resending. A successful send confirms the provider accepted the message. It cannot confirm inbox delivery.

#### Create a link that requires acceptance

On a saved online project, the owner can choose **Share project**. Campaigns and operations use **Invite team**. With guest sign-in enabled, anyone with an individual email address can be invited to a single plan. No client organization, Team profile or additional storage is needed. The original owner-only pilot projects stay private.

1. Enter the email and choose **View only** or **Contributor**. A new outside viewer starts with Overview. A new outside contributor starts with Overview and Tasks. Select the tabs this person should see. Tasks or Gantt includes the full schedule and comments. Contributors can edit the shared schedule. Library includes all its files.
2. Select **Create link**. Check the saved tabs, then use **Copy link** and deliver it directly to the intended recipient. **Create link** sends no email. Use **Manage tab access** to adjust or preview access before sharing. Returning guests keep their previous limits, including hidden tabs.
3. The recipient verifies the same email and chooses **Accept invitation** within seven days. The invitation works once. Guests can bookmark the project or request its **Project link** from the owner. A project link requires active access. It does not grant membership.
4. Choose **Revoke** for a pending link or **Remove** for a member. This blocks subsequent requests for this project. Already loaded pages and downloaded files cannot be recalled.

This link flow keeps workspace invitations and existing tab defaults for RUDI teammates at `@learnrudi.com`. Assigning someone to a task or linking a profile never grants sign-in access. Without a registered guest application the form accepts only teammates.

#### Invitation email configuration

The local Worker tests use synthetic recipients and a simulated [Cloudflare email binding](https://developers.cloudflare.com/email-service/api/send-emails/workers-api/). The Worker expects a server-side `send_email` binding named `PROJECT_INVITES` and an approved sender address in `INVITE_FROM`. The server derives the recipient and project URL from the grant. The invitation contains no sign-in code or acceptance token. Cloudflare Access handles sign-in separately.

The first base release with email requires prior [Cloudflare sender domain setup](https://developers.cloudflare.com/email-service/configuration/subdomains/) for `notify.learnrudi.com`. Run `node cloudflare/keychain.mjs --plan-base-invites` to verify the existing guest application, sender domain and DNS. With publication approval use `--publish-base-invites` once, then verify with `--plan-base`. The publisher restricts the base binding to `workspace@notify.learnrudi.com` and records the sender after successful verification. Future releases recheck it. Other Workers do not receive the binding. These commands never provision DNS, change subscriptions or send a test message.

Verify that the account supports the intended recipients. [Cloudflare’s free plan](https://developers.cloudflare.com/email-service/platform/pricing/) restricts sending to verified destinations. Without a configured sender the form explains how to grant access with **Send invite** unchecked. It cannot silently switch to a grant without email.

### Guest sign-in for the base workspace

Guest sharing is opt-in once per base deployment. The local fixtures simulate Access, D1 and R2. A local build never provisions an application. The following operator setup is separate from creating a project and requires approval for live changes.

- Protect only `rudi-projects.learnrudi.com/shared` with a dedicated [Access application path](https://developers.cloudflare.com/cloudflare-one/access-controls/policies/app-paths/). Keep the existing pilot and workspace policies unchanged. Use a self-hosted application hidden from the launcher, an eight-hour session, and a distinct audience. Restrict the application to the [one-time PIN provider](https://developers.cloudflare.com/cloudflare-one/integrations/identity-providers/one-time-pin/). Attach one reusable Allow policy with a single [Login Method rule](https://developers.cloudflare.com/api/zero-trust/access/policies/methods/get/) for that provider.
- This lets external addresses verify email at the guest sign-in page. The Worker checks the exact invitation and account before accepting. It requires an accepted invitation, enabled membership and explicit tabs on the requested plan to serve content. The guest audience cannot access the workspace, private projects, permissions, activity history or automation.
- For approved initial setup, run `node cloudflare/keychain.mjs --setup-guest-access` from the configured release checkout. This creates the dedicated policy and application described above using the existing PIN provider. It checks the registration and sign-in redirects and records the provider resource IDs under `sharedAccess` in the private RUDI launch journal. It refuses unrelated applications and never changes existing login methods. If a response is interrupted, check the recorded resources before retrying.
- Run `node cloudflare/keychain.mjs --plan-base` to check the base deployment. With publication approval for base only, use `node cloudflare/keychain.mjs --publish-base` and repeat the check. Other organizations and reviewed sites stay on their existing versions. Only the base Worker receives `SHARED_AUD`. Releases never create a sign-in policy or add individual emails to Cloudflare.
- Before distributing real links, verify a permitted guest and a different signed-in address against a sample project. Local tests use signed test identities and do not exercise real email delivery.

### Per-project tab access

Owners can open **Team → Manage access** to see every sign-in, including accounts without a profile. Open **Team → person → Permissions** to check a linked email and its saved tabs. Only the owner can manage permissions. Owner access stays full.

For a new person, choose **Team → Add person**. Leave **Sign-in email** blank for a profile only, or enter an active, unlinked address approved for that project. A matching email loads its saved tabs. You can preview and adjust them before choosing **Save member**. Removing the last visible tab requires **Confirm hide all**. The profile, link and any tab changes save together. Keeping the same selection preserves the existing grant. Plans restricted to preapproved sign-ins reject unknown addresses. The base workspace with guest sharing also offers [immediate access for a new address](#add-a-person-with-immediate-access). A pending invite must be accepted first. For client portals, adding a profile leaves the reviewed public team list unchanged.

To connect an existing profile, select an unlinked email, choose **Link sign-in** and check the address before choosing **Confirm link**. Each profile and email can have one link per project. To correct a match, **Unlink sign-in** and confirm before linking again. Renaming or removing a profile clears its link. Linking, unlinking and renaming leave sign-in eligibility and saved tab choices unchanged. Reopen an older panel if someone changes a link.

- **Saved access** shows what the sign-in can open. **Hide all** and **Show all** change the draft. Pick individual tabs, then compare **Preview changes** with **Preview saved tabs** in separate read-only windows.
- Choose **Save permissions**. Hiding every tab additionally requires **Confirm hide all**. The plan disappears from that account's workspace on refresh, and requests for the plan are denied. To restore it, select the same email, show the desired tabs and save again.
- The editor rereads the saved selection. A stale plan or choice requires a fresh check. Existing downloads and pages already loaded cannot be recalled.
- Gantt and Tasks share the schedule, including task assignees. Prospects and Pipeline share prospect records. Analytics uses only visible data. Project-wide tab settings still apply. A new tab starts owner-only even for people who used **Show all** or never saved a selection. This includes the tabs of a tool you turn on, such as Outreach on a project or Deliverables on a campaign. Share it with the intended sign-ins and save. Review the saved preview before distributing an invitation.
- The server keeps choices separate by project and sign-in. Removing a membership blocks access. If the same email is invited again to that plan, its previous limits still apply. A standalone copy carries no live grants.

### Prerequisites in other projects

A plan linked to other projects in the [local editor](SHARING.md#prerequisites-in-other-projects) can be saved online. An individual hosted editor doesn't look up other projects. Held rows in Gantt and Tasks and the task form show one **Unavailable** requirement, without a picker, an owner or a way to open it, and that work can't be reported as ready, started or completed by Task Manager updates.

- Owners keep the saved links when they edit. The page has no control to add or remove one.
- Everyone else sees only that a requirement is unavailable. The server leaves the linked IDs out of their copy and restores them on save. Only the owner can delete a linked task.
- Guest and reviewed views, dashboards and project switchers carry no dependency link, count or detail.

The owner's **Portfolio Gantt** can follow a verified handoff between active projects the owner may open in the same tenant. The source must have a server-managed identity in `portfolio_sources` in the shared schema. A row binds one hosted `slug` to the confirmed local folder UUID (`workspace`) and project ID (`source_id`). The task ID must match in that source. No binding is inferred from the name, slug or an uploaded document. The table starts empty. Only register a mapping after verifying the source and destination as part of a separately approved import. Remove the mapping before repurposing a project. Saving a plan does not register or change a mapping.

The HTML page and its same-origin JSON refresh apply the same ownership checks. Only linked, readable rows receive navigation anchors. Restricted or unmatched references collapse to a single **Unavailable** indication. The portfolio displays saved status and dependencies separately. It cannot change links, release a Task Manager hold, or start work. Test with `python3 -B test/portfolio_access.py` and `python3 -B test/portfolio_dependencies.py` after installing the browser and Worker test dependencies.

Update every hosted workspace before importing a linked plan. An earlier Worker refuses the import. If you roll a workspace back after linked plans are saved there, its next save drops their links without a warning. Export linked plans before a rollback.

The workspace account menu sends a confirmed sign-out to the application domain’s `/cdn-cgi/access/logout` endpoint. [Cloudflare Access sign-out](https://developers.cloudflare.com/cloudflare-one/access-controls/access-settings/session-management/#log-out-as-a-user) ends the user’s session across applications on the same Access account. The local browser test intercepts this request so it can check the destination without ending a real session.

The Worker uses the existing RUDI D1 and R2 bindings. The `/workspace` Access application has a separate audience from the original `/projects` pilot. The Worker checks the destination, identity, project partition and membership. The dashboard lists active plans with an enabled membership for the signed-in email. Only the designated RUDI owner with an enabled owner grant can also see an original RUDI project. Its link opens the original /projects path under its existing Access policy. Other clients, disabled plans and pending invitations stay out of the list. The original plans remain owner-only. Dashboard summaries include saved task counts, the earliest open task per plan and team profile names, types and roles. They omit file contents, notes and invitation codes.

Run `npm --prefix cloudflare test` and `python3 -B test/online_workspace.py` from the Projects checkout to test with local Cloudflare storage and synthetic users. The browser test intercepts requests locally. Use the [organization release process](#publish-a-hosted-release) for hosted updates. The separate `--setup-workspace` action is only for initial RUDI workspace provisioning and refuses an active workspace. Publish the gallery separately using the complete output of `scripts/package-demo.mjs`. Keep the previous Worker and Pages versions for rollback and retain the database and files.

## Share files without a partner login

Use one **online workspace plan per small client or demo**. Give each plan a searchable name. Library folders group the documents for each handoff. The online copy puts the bytes in the existing private R2 bucket under `projects/<plan slug>/files/<digest>`. Two projects with the same folder or file name remain separate. The owner can create as many project folders as needed without a Cloudflare launch. Use a signed-in project for ongoing collaboration or a separate organization for its own site, storage and access policies.

1. Open the saved online copy as the designated workspace owner. In **Library**, create a folder if useful, upload the files and wait for the save. The online Library accepts up to 50 MiB each and 500 MiB per plan. Files beyond the embedded limits (1 MiB each, 2 MiB total) upload directly to the Worker as a separate binary request. R2 verifies the checksum and stores the private object. A revision-checked save links the object to the plan. Downloads recheck Library access or the anonymous grant.
2. Choose **Share**, select a document or folder, check the names in the preview and pick 24 hours, 7 days (default) or 30 days. The folder preview lists every included upload regardless of the Library search filter. Web links and later uploads stay out.
3. Choose **Create link** and **Copy link** before closing. The link is shown once. Anyone who receives or forwards the complete URL can download those files. Keep it out of plans, tickets and logs. Use a verified sign-in when you need to know who can open a file.
4. Reopen **Library → Share** to revoke a link. Moving, renaming, replacing or removing any included file also ends the link. A change to an unrelated file preserves it. Revocation blocks new downloads. It cannot recall previously downloaded copies.

The public hostname accepts only `/s`. The browser sends the random key from the URL fragment in a same-origin POST. D1 stores its hash and a fixed list of approved files, separate from project data and exports. Only a file's title and filename, the selected folder name if applicable, and the expiration are returned as metadata. The Worker checks the active owner, project, link and deadline on each request, reads one object by its project prefix, verifies the bytes and rechecks access before returning the download. It never lists the bucket publicly. The original pilot, client portals and local copies have no anonymous sharing control.

### One-time file hostname setup

Publishing the base installs the additive workspace schema. Link creation stays off until the file hostname is verified. After the base release, with separate authorization for hostname and sharing activation, run `npm run setup:files --prefix cloudflare` from the matching release checkout with its original receipts. This uses the existing Worker, D1 and private R2. It checks the current release, private routes and DNS conflicts, then attaches `project-files.learnrudi.com` as a second [Worker custom domain](https://developers.cloudflare.com/workers/configuration/routing/custom-domains/). It leaves the editor's Access applications and the bucket's public access settings alone.

The setup checks the public page and requires 404 responses for workspace and project routes on the file host before recording activation. If certificate or DNS propagation delays verification, check the destination and rerun the same command. A different Worker, hostname identity, route conflict or login redirect stops setup. Subsequent releases verify the registered hostname. Verify one disposable, approved file in a signed-out browser, then revoke the link and retry. Do not put the link in the verification report.

For local verification run `node --test cloudflare/checks/library-shares.mjs cloudflare/checks/online-files.mjs cloudflare/checks/file-domain.mjs` and `python3 -B test/library_sharing.py`. These use synthetic data, isolated storage and intercepted Chrome requests. The 250-plan check tests organization and file separation. It does not measure production capacity.

## Publish a hosted release

The preview reports installed and pending D1 versions for each verified
target. For interrupted or unrecognized history, follow the
[versioned upgrade procedure](docs/d1-migrations.md) before continuing.
Publication does not run the versioned upgrade operator.

One approved publication updates RUDI first and then every standard organization registered by the launcher. All projects in an organization use its Worker. Git merges, local builds, public gallery releases and project creation leave the deployed versions alone.

1. Run the release checks from the release checkout with Node 24 and the locked dependencies. The Cloudflare tests use local storage and a simulated account. The browser checks intercept the workspace requests.

   ```sh
   node --test
   npm test --prefix cloudflare
   npm run build --prefix cloudflare
   python3 -B cloudflare/checks/panel.py
   python3 -B cloudflare/checks/panel.py --portal
   python3 -B test/online_workspace.py
   python3 -B test/library_sharing.py
   ```

2. Review the [operator configuration](#operator-configuration). On the configured Mac, `npm run release:plan --prefix cloudflare` checks the live inventory and reports each Worker, plan count and proposed change. It only reads provider state. Use the checkout with the original private launch records. Keep them on that machine.
3. With release approval covering the listed deployments, run `npm run release --prefix cloudflare` once. The equivalent operator action is `node cloudflare/keychain.mjs --publish`. The existing `--deploy-workspace` command now runs this same publication across organizations. The `--deploy-activity` command also enables the RUDI schedule after a successful publication. Use that action only with schedule approval.
4. Check each result. A current build is skipped. Test an approved and a denied sign-in after publication. Existing browser tabs load the new version on refresh.

### What an update preserves

The launch records in `private/launch/` identify standard organizations. The release checks the account, host, Access applications and policies, private storage, Worker bindings, current version and project partition before changing any organization. Missing receipts for standard project domains, unfinished launches and unexpected bindings stop publication. The operator builds one shared Worker and stages a version for each organization with its own bindings.

The first schema upgrade records the existing visible tab IDs once, including custom lists. It leaves membership and saved email selections intact. New plans start with the established shared tabs. New features and added custom lists require owner selection. Keep IDs stable, never reuse retired IDs and leave the original shared list fixed. Define and test server-side field filtering for any feature that adds data. Owners see the full project. A confirmed empty selection continues to deny access.

The publisher compares project revisions, membership, role, enabled state, invitation state, profile links, saved choices and effective tabs before migration, before switching traffic and after the switch. It checks the deployed Worker bytes, version, private storage and login redirects. It never re-seeds plans, replaces the Access list, uploads client files or restores an old database snapshot. The release uses additive schema changes so the previous Worker can still read the data.

### Approve a new portal viewer

This workflow is available to the owner of a portal enrolled for guest sign-in. It keeps the original approved viewer list and the editor sign-in separate.

1. Under **Team → Add person**, enter a new email. **View only** starts with Overview. Select the reviewed tabs to share. Selecting Gantt or Tasks exposes the reviewed schedule. Library includes the approved documents.
2. **Save and send invite** approves the address, links the person and submits the client link for delivery. An email failure leaves the grant saved and shows the link for manual delivery. Turn off **Send invite** and choose **Grant access** for the same access without a notification.
3. For a profile with no sign-in, choose **Team only → Add to team** or leave the email blank. The profile stores the name and role only. An existing sign-in keeps its prior link and tab-selection workflow.
4. Use **Permissions** to change the new viewer’s tabs later. Confirming **Hide all** denies the portal and file requests on refresh. Adding a profile does not publish it on the reviewed client-facing roster.

Run `node --test cloudflare/checks/portal-approvals.mjs` and `python3 -B test/portal_approvals.py output/playwright/portal-approvals`. The fixtures use ten synthetic accounts, an isolated database, signed test identities, simulated mail and a browser that routes all requests locally. No production configuration or real recipients are involved.

The returned link is `/shared/<slug>/` on that portal. Forwarding the link alone grants nothing. The server checks both the verified email and the project's owner approval on every view and document request. Original viewers continue to use `/<slug>/`.

For authorized initial enrollment on the configured Mac, verify the existing portal and sender first. Run the release plan and check the registered client, hostname, slug and access summary. Supply that one target on standard input to the operator. Replace the example values with the verified registration.

```sh
printf '%s' '{"client":"example","host":"example.learnrudi.com","slug":"studio"}' | node cloudflare/keychain.mjs --setup-portal-guests
```

Setup adds the approval table and registers an email-code application for that portal’s `/shared` path. It checks the existing policy, the verified sender, every reviewed file route and the original grants before release. Existing viewers keep their original URL. The registration is saved separately from the active version. Run the release plan again and follow the hosted release procedure. After the switch, verify the owner form, the invitation, the selected tabs and denial with an unrelated identity. A later release checks the recorded application, approved email sender, original roster and owner-approved guest grants separately.

### Branded client portals

Choose **New branded client portal** in **Launch Project.command** for an organization with a private editor and a separate read-only client page. Every portal uses the same Worker. Each organization has its own Access applications, D1 database and private R2 bucket. This option creates one reviewed project for the organization. The operator can add private owner-only projects under the same portal. Use **New client** for a workspace with multiple editable projects and contributors.

1. Enter an unused organization name and a project name. Choose a dark header, an accent color and an optional PNG logo. The signed-in operator owns the editor.
2. Enter a brief and the viewer email addresses. Overview is selected initially. Choose which of Overview, Team, Gantt, Tasks and Library everyone can open at launch. Adjust each account later under **Team**.
3. To start with existing work, import an editable Project JSON export. The owner receives the entire plan including notes and files. Approve individual activity names and phases, people and roles, and attached PDFs. Every item starts unchecked. Check activity titles and filenames for sensitive information before approval. Approved meeting titles and dates appear in Overview. Gantt and Tasks share the approved schedule.
4. Verify both addresses and click **Launch project**. The editor is under `/projects/<slug>`. The client page is under `/<slug>/`. Use **More → Preview client view** and the saved or draft previews under **Team**. A disabled Library blocks direct PDF access. Hiding every tab blocks the entire viewer page.
5. Dates, dependencies among approved rows and status follow the live project. The reviewed brief, labels, team, branding and file list stay fixed. New content, replacement documents, new viewer tabs and changes to those approved fields need a separate review. The initial setup form does not republish them. A portal started without an import shows the approved brief until additional content is approved.

The launch record stores the profile digest. The Worker reads only that version of the approved data from its own bucket. The publisher checks the live version, profile, login gates, owner, viewer roles, profile links, saved tab choices and file digests before and after publication. A missing or changed profile blocks rollout. Portal upgrades leave existing project data and Access policies untouched.

### Per-initiative roles and navigation

Use the original initiative's **Manage access by email** or the additional
initiative's **Edit tabs**. Select a role, move tabs and choose **Open first**.
Only the owner can appoint Managers. A Manager with Team can adjust existing
Viewer and Contributor grants within the Manager's assigned tabs. They cannot
invite, change other Managers, transfer ownership, delete the initiative or
change organization settings. From **Workspace → Settings → Initiative access**,
**Manage** opens the assigned initiative. The same person can be a Viewer on
another initiative. Team profile titles never authorize these operations.

**Manager access includes private initiative content in the assigned views.**
Check the person, views and scope before promoting anyone. Overview enables
brief and date changes. Team enables team edits. Work views include private
tasks and notes. Library includes the initiative's files. Portal Viewers and
Contributors continue to receive only reviewed material. Portal Contributors
can update approved status and dates from Gantt, Tasks and Board. Calendar
is read-only for Contributors. Private notes stay on the server.

The authenticated membership and audience remain separate from the web role.
An explicit selection stores ordered tab IDs and a final role and first-view
object in the existing grant array. Additional portal grants store the order
and policy alongside their reviewed snapshot. Existing arrays retain their
previous behavior. All-hidden arrays stay empty. No schema migration, role
backfill or change to the owner connector is required. Verify both a fresh
session and a revoked grant with synthetic accounts before release.

### Personal portfolios on a reviewed portal

On a portal with organization membership enabled, open **Settings → Organization sign-ins and initiative access**. **Add organization sign-in** saves a guest email with no initiative access and sends no invitation. Use the approved sign-in for any additional initiative without first adding the person to the original project. Team profiles, assignments and groups alone grant no access.

On an older portal use **Settings → Additional initiative access** as the owner. Choose an additional initiative, an approved sign-in and a specific human assignment. Review the names, roles, schedule and meetings before granting view-only access. The form sends no email. Check **Preview saved workspace** for the sign-in’s current view. Choose **Review removal** to revoke that initiative independently. A name match in Team never grants access.

For Viewer access, use **People & permissions** for the original initiative. On an additional initiative choose **Edit tabs** for an existing grant. Overview, Team, Gantt, Tasks, Library, Board and Calendar are independently configurable per initiative. Existing grants keep their earlier selection. A viewer with both Tasks and Board switches between List and Board inside Tasks. With only Board they open it directly. Calendar has Month, Week and Agenda. Board and Calendar show only previously approved schedule data and do not authorize changes, combined Gantt access or any document. A personal layout cannot change these grants. New additional grants start with the first four selected. Hiding all tabs removes the initiative from that viewer’s workspace. Editing tabs preserves the approved names, roles and schedule labels. Dates, dependencies among included tasks and status follow the approved work. New tasks, people and private notes stay hidden.

For an additional Library, check individual PDFs to approve them. Enabling the tab alone shares no documents. Saving with Library hidden clears those file approvals. Removed, renamed or replaced documents stop matching the approval. The server checks the current sign-in, active assignment, Library permission and approved file version on each request. Disabling organization membership blocks all of its grants. Removing one initiative grant leaves the others intact.

Two or more visible initiatives open Portfolio. The viewer’s **Gantt** combines only initiatives with Gantt enabled. Tasks alone adds no timeline. **Library** groups approved PDFs by initiative, including an empty state for an enabled Library without shared documents. Views disappear when no initiative allows them. Confirm access from the owner’s saved preview and test the single-initiative landing page separately.

On existing portals the scoped portfolio plan also reports `initiativeAccess`. A matching publication proof can create the empty `portal_initiative_access` table from `portal.sql`. This migration grants nobody access. Confirm `current` after release. The inventory includes all additional approvals, so a permission change requires a fresh plan.

### Migrate portal sign-ins to the organization

First verify a current directory. For the exact reviewed portal include `"people": {}` and `"membership": true` in both scoped portfolio requests. Check the owner, original viewer, guest and additional grant counts in the plan. Use its exact proof only after approval. The compatible Worker goes live first. The enrollment transaction creates the organization and its memberships, retains sign-in IDs and audience boundaries, and transfers additional grants after checking both directions for differences. A failed transfer rolls back the enrollment. Replan after an interruption. Confirm current membership, unchanged access and directory fingerprints and the saved viewer previews. Use an organization-aware Worker for recovery after enrollment.

`portal_memberships` is the sign-in directory. Owner permissions in `members`, the original reviewed selection in `viewer_access` and additional reviewed snapshots in `portal_member_grants` remain initiative-specific. The legacy additional-grant table is empty and rejects new grants after enrollment. The organization migration sends no mail and makes no Access policy changes.

### View multiple projects on a single Gantt

Choose **Workspace** in a single project or **Portfolio** when multiple initiatives are available. A saved Portfolio bookmark opens Overview for someone with only one initiative. The Initiatives count opens that project directly.

On an enrolled portal, **Team** uses a permanent person ID. Open a name to view its initiative assignments, roles, groups and access. **Edit profile** updates the owner’s directory name across assignments. **Add to initiative** reuses that person with a destination role and group. This saves a team assignment without granting access or sending mail. Follow the initiative link to edit the local assignment. A second direct entry with a matching directory name or alias requires review in Workspace Team.

Each portal keeps its own `portal_people` and `portal_assignments`. An assignment has one role and group per initiative. The editor’s team array keeps local names for task references and portable files. The database updates assignments in the same transaction as team edits. Reviewed labels stay frozen until explicitly reviewed again. Viewers get only their approved labels and an opaque number scoped to the visible snapshot. No directory ID or access summary is shared. Unenrolled portals retain the earlier display grouping.

For an approved migration only, include `people` in the scoped portfolio plan and publication input. Use an empty object for verified sign-in matches alone. The optional `matches` array contains individually confirmed pairs of exact `[projectSlug, memberName]` placements. Keep it out of source and logs. A name alone never links people. Different linked accounts cannot be combined. Check directory counts, the grouping fingerprint, viewer inventory, versions and schedules before applying the exact proof.

The installer checks existing definitions and creates missing directory tables and triggers. One conditional insert rechecks the roster and creates all profiles and assignments atomically. A failed seed leaves the old dashboard usable. Repeat the plan to resume incomplete schema setup. A new plan after enrollment checks the saved assignments without reinterpreting identities. Verify the same grouping and inventory after release. Project documents, sign-in links, grants and shared files remain intact. A Worker rollback leaves the additive directory in place. Never drop it as a deployment step.

For a single organization link, use the bare portal hostname. After deploying the short routes, configure a temporary HTTP 302 Single Redirect for that exact host, GET requests to only /, /workspace and /workspace/ with no query string. Send it to the same HTTPS host at /shared/ with query forwarding off. Leave all other paths and Access policies unchanged. Verify the redirect, the registered guest email challenge and the separate owner and reviewer challenges. Disable only that redirect before reverting to a Worker without the short routes.

The shared entry uses a verified email to choose the appropriate sign-in. The owner dashboard at /projects/ and the reviewer dashboard at /workspace/home verify their own audiences. All three entry routes display /workspace/ in the address bar and keep the original protected address for refreshes. An approved guest stays on /shared/ with the same read-only grant. No grant or no visible tabs means no access. One visible initiative opens Overview and multiple visible initiatives open Portfolio. Bookmarked tabs and existing project URLs remain available.

The owner uses `/projects/workspace/home`. A reviewed viewer can use `/<slug>/workspace` and an invited guest uses `/shared/<slug>/workspace`. These pages share the same dashboard, with the organization’s logo and accent. Each request checks its own audience and permissions. Viewer and guest summaries use only approved fields and visible tabs. **Settings → Initiative access** shows what each sign-in can open. Guest profiles say **Workspace guest**. Invitations link directly to the approved initiative in RUDI Workspace.

Owners with at least two active projects can open **Portfolio Gantt** from All Initiatives or the initiative menu. Use the arrow beside **Portfolio** or the title in the header to switch initiatives. The menu includes search for eight or more initiatives. The title menu marks the current view and includes **Edit initiative brief and dates** in the editor. The private page at `/projects/portfolio/gantt` loads the latest saved schedules for this portal on each visit. The page never writes to a plan. The full schedule stays on the owner route. Client previews use the filtered timeline. The owner’s combined Library lists document titles and links to each initiative’s Library.

The portfolio uses the same Gantt component and calendar controls as a project. **Workstreams** groups activities by project and section. Expand a row to see its tasks, or select the name for details. **All tasks** lists every activity by project. **Milestones** shows only decisions. Each project heading counts completed activities once, including collapsed items. Choose **Open Gantt** to edit the project, and finish saving before switching initiatives.

Use **Fit portfolio** to show the full schedule. Changing the view keeps the selected date range and scale. Filter by project, workstream or status. On phones, open **View options** to find the filters and timeline controls.

To release this view to just one existing multi-project portal, use the configured release Mac. With explicit authorization, run `node cloudflare/keychain.mjs --plan-portfolio` with the registered `client`, exact `host`, reviewed `slug` and complete ordered `privateProjects` slug array as JSON on standard input. Check the existing version, schedules and viewer summary. For the approved deployment, pass the same fields and returned `proof` to `--publish-portfolio`. The operator uses the normal release locks, version checks and rollback procedure for this Worker. It changes no schedules or grants. A different inventory, build or version calls for a fresh review. Keep portal inputs and results private.

The plan reports `worker` and `portfolioSources` separately. A current Worker with a missing source table still needs a scoped release. Confirm the missing table before applying the matching proof. This repair creates only the empty `portfolio_sources` table from `schema.sql` and leaves the current Worker in place. It never infers source mappings. An unexpected definition stops the release. If interrupted, plan again before retrying. After publication, repeat the plan and verify both fields are `current`. Open Portfolio Gantt from the signed-in owner editor, reload it, and check that a viewer cannot open the owner portfolio.

### Add an owner-only project to a branded portal

The reviewed project keeps its viewer page, approved files, sign-in links and tab selections. Additional projects use the existing owner sign-in at `/projects/<slug>`. Only the owner can switch projects from the title menu in the editor header. Switching from Gantt opens Gantt on the destination. A project can also open directly at `/projects/<slug>#gantt`. Additional projects start private. The owner can later approve a read-only view for an existing sign-in through Additional initiative access.

Use the configured release Mac. The linked checkout reads the primary checkout’s operator registration and keeps the existing publication locks and launch journal. Verify the destination, the approved plan, the clean release baseline and the browser tests first. This action can update the selected portal Worker. It never publishes the other organizations.

1. Supply a JSON object on standard input to `node cloudflare/keychain.mjs --plan-portal-project`. Include the registered `client`, exact `host`, existing reviewed project slug in `reviewed`, distinct new `slug` and a serialized private project export in `snapshot`. The export edition must match the new slug. Use a project without library attachments or account settings. Keep the request in memory and exclude private data from logs.
2. Check the approval, live version, viewer summary, project identity and counts. The first read returns a proof for that exact selection. If authorized, submit the same request with its `proof` to `node cloudflare/keychain.mjs --add-portal-project`. Changes to the build, project or saved permissions require a fresh review. An existing slug stops creation.
3. Repeat the read. Check that the project is present, the initial document matches, the owner can switch both ways and viewers still see only their approved content. Once the owner edits the new plan online the import snapshot is historical.
4. After an interruption, inspect the recorded revision and launch journal before retrying. A pending import requires reconciliation of the intended project, its one owner, initial activity, live version and original viewer snapshot. Preserve newer edits. Never re-seed or remove a lock to resume.

### Migration and recovery

For a previously enrolled private deployment, verify the current version, approved outputs and access records before adoption. Its portal launch record preserves the original deployment identity and reviewed contract. Keep the signed legacy registry on the release Mac as an identity check. The publisher skips the former private recipe for a matching portal. Future updates run directly from the shared source and the organization’s storage. A remaining legacy deployment still needs its original pinned recipe until it is migrated. Keep all registrations and receipts out of Git.

If a post-switch check fails, publication stops and the operator attempts to return that Worker to its previous version. Completed organizations retain the verified release. Later ones stay on their old versions. A concurrent deployment is never intentionally replaced. Inspect the active version and both receipts if recovery cannot be confirmed or the process was interrupted. Keep the additive tables and any legitimate access changes. Resolve the reported mismatch, rerun the plan and retry the same approved release. The publisher skips already verified builds.

## Launch a project

On the configured RUDI Mac, double-click **Launch Project.command** or run `npm run launch --prefix cloudflare` from this checkout. Approve 1Password locally if prompted. Only the operator launches projects. The standalone editor and the demo’s `/launch` page remain offline previews.

1. Choose **New client** to provision a workspace or **Existing client** to add a project. Enter the exact company name used at first launch. RUDI uses the existing pilot workspace and the signed-in owner only.
2. Enter the project name and starting month. Review the generated address. Leave **RUDI default** selected for the light header and RUDI wordmark. Choose a color or add a PNG to customize the header. A new project includes an empty Decisions list after Library. Tasks, documents and team members from the example stay out of the new project.
3. Set one human owner and up to 24 additional people by individual email. Contributors can edit tasks and sections. Viewers can read the project. New sign-ins start with shared tabs and files. Added tabs stay owner-only until granted. Before distributing the URL, use **Team → Manage access** to narrow an approved sign-in.
4. Check the address, owner, roles and resources. Click **Launch project** only with approval for that client, the listed people and any usage charges. Wait for **Open project**. Share the link separately with approved people. The launcher sends no invitations.

The local page accepts a private session for 15 minutes or one successful launch. Reopen the command for another project. A closed tab does not cancel an operation already in progress.

## Account and deployment layout

Older organizations retain `<company>-projects.learnrudi.com/projects/<slug>`. The first project for each company creates one Worker, a [D1 database](https://developers.cloudflare.com/d1/), a [private R2 bucket](https://developers.cloudflare.com/r2/buckets/public-buckets/), a hostname, a [self-hosted Access application](https://developers.cloudflare.com/api/resources/zero_trust/subresources/access/subresources/applications/methods/create/) and an email allow policy. Further projects reuse these with distinct membership rows, document prefixes and revisions.

For new clients the launcher can [extend the managed policy](https://developers.cloudflare.com/api/resources/zero_trust/subresources/access/subresources/policies/methods/update/) with the emails required by another project. It checks the existing policy, app and attachment first. The Worker still requires an enabled grant for the exact project on every request. Membership changes and revocation for existing projects require separate administration. Disable the project membership immediately for a revocation, then reconcile Access and the operator receipt before further launches.

The original RUDI `/projects` routes remain owner-only. Its Worker, Access policy and activation receipt stay in place when adding a project. Building RUDI Projects is protected against accidental reseeding. The new launcher requires an existing verified RUDI pilot as its account and Access check.

| Pilot resource | Purpose |
| --- | --- |
| `rudi-projects` | Worker serving the shared Projects editor |
| `rudi-projects-db` | Project snapshots, active flag, membership, revisions and edit log |
| `rudi-projects-files` | Private objects under `projects/building-rudi-projects/files/` |
| RUDI Workspace — Owner | Owner-only Access app on the dedicated hostname |

### Two sign-ins for one web owner

An approved second company address can use the existing owner's memberships, profile and workspace switcher. The Worker first verifies the Cloudflare Access token for the requested app. Owner routes use the original membership address and retain the signed subject for audit events. Reviewer and guest links keep their existing permissions. The sign-in change leaves account administrators, billing, invitations, Team records, client grants and MCP connections alone.

1. Confirm both addresses, the precise applications, and permission to change Access and publish. Check both scoped release plans before enrollment. Keep the original sign-in available.
2. From the primary release checkout, use the interactive provisioner with `node cloudflare/keychain.mjs --plan-web-owner`. Supply a private JSON object on standard input with `client`, `host` (registered host without a path), `owner` (original operator), `alternate` (approved company address), and `action` set to `link`. Plan each target separately. The base uses its original pilot host. A reviewed portal targets only its private projects application.
3. Review the target and pair. For each planned change repeat the request with its returned `proof` using `--apply-web-owner`. Only that app switches to its dedicated two-address rule. The original rule remains intact. Stop on changed or unexpected settings. A policy change alone does not finish activation.
4. Refresh both release plans. Verify the approved inventory and use the scoped base and portfolio publication procedures. Recheck each plan, both sign-ins and the denied, guest and reviewer paths. Confirm the alternate has the same owner profile and no additional membership was created.
5. For approved removal, repeat with the same pair and `action` set to `unlink`, then publish and verify again. The original access rule is restored. The alternate can still use the owner mapping until the replacement Worker is live. Test again in a fresh session.

## Operator configuration

For routine release checks, a configured Mac can use the [per-application 1Password release service](tools/release-access/README.md). The service uses a separate Cloudflare Access reader and the original Wrangler sign-in. Existing release commands work from the primary checkout. Use `node cloudflare/keychain.mjs --access-inventory` to check application counts. The interactive path below still handles provisioning and policy changes.

The operator needs Node 24, Wrangler signed in to the original RUDI account, the original private receipt and the 1Password CLI. Install the isolated dependencies with `npm ci --prefix cloudflare --ignore-scripts`. Keep the checkout and dependencies trusted.

Create the [Cloudflare account API token](https://developers.cloudflare.com/fundamentals/api/get-started/account-owned-tokens/) only once, with [Access apps and policies edit plus organizations, identity providers and groups read](https://developers.cloudflare.com/fundamentals/api/reference/permissions/). It has account-wide authority over sign-in policies. Restrict the selected vault and rotate the token when access changes. Use a 1Password API Credentials item named **RUDI Projects Provisioner** with the token in its concealed credential field. Set only the vault name in the ignored file `private/cloudflare-operator.local.json` as `{"vault":"<approved vault>"}`.

[1Password CLI](https://developer.1password.com/docs/cli/reference/commands/run/) supplies the credential to a fixed operator process for Access API calls. Wrangler supplies infrastructure permissions. Never paste token values into a file, terminal command, project, Worker or browser form. The Mac launcher starts a loopback server and uses a private temporary file to open a short-lived session. Only a session key reaches the local browser.

```sh
npm run verify --prefix cloudflare
npm test --prefix cloudflare
npm run build --prefix cloudflare
python3 cloudflare/checks/panel.py
```

The first command reads the real pilot configuration and checks the anonymous redirect. The remaining checks use local resources. For approved automation, pass the same launch request as JSON on standard input to `node cloudflare/keychain.mjs --launch`. This is a live operation. The example below illustrates the input shape using fictional addresses.

```json
{
  "action": "create",
  "client": "Sample Studio",
  "project": "Design pilot",
  "month": "2027-01",
  "accent": "#116c62",
  "ownerName": "Sample Owner",
  "owner": "owner@example.org",
  "members": [{"email":"user@example.org","role":"viewer"}]
}
```

Use `"action":"reuse"` for another project. The optional `logo` is a PNG data URL up to 256 KiB decoded. An authorized RUDI-only integration test can run `node cloudflare/keychain.mjs --test-rudi` to create or recheck Launch verification and confirm that replay preserves revisions. Do not use the legacy pilot bootstrap `activate.mjs --apply` to add projects.

## Recovery and limits

### Guarded database recovery

Time Travel can revive memberships and file links. Use the private Node operator in [recovery-operator.mjs](cloudflare/recovery-operator.mjs) for a supervised restore. The Worker has no restore route. This procedure requires the guarded Worker on every reader and writer sharing the storage pair, an exclusive operator and a separate authorization for any live restore. A direct dashboard rollback bypasses the safeguard.

1. Verify the exact account, database name and UUID, private bucket name and creation date against the approved receipt. Pass that pair as `{account,database,uuid,bucket,created}` to `recoveryOperator(connection, approved, {drain,retain})`. Use the scoped Cloudflare connection. Keep the bucket private and protect the entire `recovery/v1/` prefix from deletion, lifecycle rules and ordinary application writes.
2. Before an incident, call `capture()` for each recovery point. Store its returned receipt separately. It binds the D1 bookmark to the project revisions, document digests and verified copies of the referenced files. Copies in this bucket cover accidental object changes. Loss of the bucket requires a separate backup.
3. Suspend direct writers and call `restorePoint(pointReceipt)`. The independent R2 markers close both Workers, including file and scheduled routes. The supplied `drain` callback must return true only after outstanding writes have drained and the exclusive maintenance window is confirmed. Keep other writers and access changes paused until verification finishes. The `retain` callback must durably save the run receipt outside this storage pair or throw. The current permission snapshot must be readable before rollback.
4. Recovery compares the entire target inventory, disables reinstated memberships and shares, repairs missing or corrupt content by digest, and rereads permissions and files before releasing the hold. Other permission changes, unknown tables, unavailable copies or inconsistent evidence stop release. Unreferenced objects stay outside the manifest. Never delete unrelated objects during repair.
5. On failure keep traffic closed. Verify the actual restore outcome, account, storage pair, retained receipts and current access independently. For a confirmed rollback, repair the missing evidence from trusted copies and call `resume(runReceipt)` under the same exclusive conditions. This repeats verification without another rollback. If the restore is unconfirmed or receipts are missing, keep the hold for operator review. Never clear the markers manually.

The grant fixture exercises the proposed app withdrawal rule. A real desktop grant store requires its own integration and acceptance before use. Run `node --test cloudflare/checks/recovery.mjs cloudflare/checks/portal.mjs` locally to check denial, repairs, signed-in requests and stale receipts without contacting Cloudflare.

### Launch verification

The launcher verifies account and resource ownership, checks private storage and seeds a disabled project. For a new company it stages a closed Worker and checks DNS conflicts before configuring Access. It checks the policy and Worker bindings, confirms the Access redirect and then enables the project. Adding a project leaves a live Worker on its existing version. Test the approved user and a denied user before distributing any new link.

If DNS or TLS is pending, retry with the identical inputs, including the original workspace choice and month. Keep the ignored `private/cloudflare-rudi.local.json` and `private/launch/` in this checkout. Receipts record resource IDs, fingerprints and progress. The launcher refuses changes to an existing request, unrecognized infrastructure, partial listings or modified grants. An interrupted or uncertain write may require manual reconciliation. Verify the provider state and any active process before resolving a lock. No automatic deletion occurs.

The Worker [validates Access signatures, issuer, audience and expiry](https://developers.cloudflare.com/cloudflare-one/access-controls/applications/http-apps/authorization-cookie/validating-json/). Saves require an allowed role, same origin, JSON and a current revision. The database rechecks membership before recording the edit. Save an offline copy before reloading after a conflict. Editable copies include the small files and authenticated links to larger online files. Download these separately for offline access.

An editor page lists each small Library file by its SHA-256 digest and loads the contents when someone opens it. Opening a plan never reads R2, so many files don't slow it down and one missing file affects only that file. **Save copy**, **Export JSON** and an upload's size check load the small files together from `<plan>/files`. That route and `<plan>/files/<id>` repeat the plan's sign-in, membership and Library checks. If the files can't be loaded, the copy keeps every edit, uses authenticated links for those files and says how many. A save accepts a digest only for a file already in the saved plan or stored under that plan's own prefix. The stored format is unchanged, so an earlier Worker can still read every plan. After a rollback, refresh open editor tabs before making changes. Branded client portals still send small files with the page.

D1 metadata is capped at 1.8 MB and the JSON request at 4.1 MB. Separate online file uploads can be up to 50 MiB. File bytes use content-addressed R2 keys. Removing a document drops the current reference. Superseded or unreferenced objects remain private pending a retention policy. This pilot has no automatic deletion, campaign route or live synchronization with RUDI Cloud.

## Task Manager

### Codex progress

The [working-directory connection](tools/codex-progress/README.md) uses the base Workspace owner Access audience and the existing Task Manager schema. Enable only with an approved per-plan source. The owner-only `/workspace/codex-progress` endpoint accepts screened events keyed by source, plan UUID, initiative type and stable event ID. GET checks live ownership and enabled source grants before returning up to 30 recent entries. The owner activity log retains checkpoint summaries even after the source is disabled. Background status changes use the revision-checked task writer with an additional status grant. The product never uses a client portal, shared guest, browser draft or standalone file as a delivery target.

For rollout, verify a private test plan with readback, retry the identical event and confirm one receipt. Check revocation, conflict handling and recovery before enabling real progress. Disable the source to stop incoming updates. Existing history and the local journal stay intact. No new schema migration or worker schedule is needed.

### Task Manager tables

The [migration](cloudflare/manager.sql) adds two tables alongside the existing plan document, membership checks, edit receipts and activity log. Projects, campaigns and operations use the same API. A plan’s type comes from its saved document. Its approved sources are independent of that type.

- `plan_ids` assigns a permanent number within this database and a UUID for cross-database references. Existing links and file keys keep using the slug. Numbers can repeat in another database. Always select the correct workspace first.
- `plan_sources` binds an operator-approved source key to one plan. A row permits comments. Set `allow_status` to 1 only for a source authorized to change work status. A source key labels the input. It does not authenticate a producer or grant access to a chat, repository or service.

**Local verification** uses temporary Miniflare databases with synthetic identities. Run from the repository root after installing the locked Cloudflare dependencies.

```sh
node --test cloudflare/checks/manager-schema.mjs
node --test cloudflare/checks/manager.mjs
python3 -B test/online_workspace.py
```

The schema test repeats the migration on existing data with the feature off. The Worker tests exercise a synthetic owner and per-plan source grants.

The [hosted release](#publish-a-hosted-release) applies `manager.sql` after the activity schema on RUDI, checks the plan IDs and preserves `TASK_MANAGER=1` on that Worker. It compares saved revisions and memberships before and after release. The migration creates no source grants and changes no schedules. A rollback to the previous Worker can leave both tables in place. The trigger also assigns IDs to plans created by older writers.

### One task update

The designated workspace owner must have an active owner grant on the selected plan. The owner’s workspace list includes `planId` and `planUuid`. In **Overview → Task Manager**, the saved plan number identifies the target. **Check now** reads the saved report without replacing an open draft.

| Plan location | GET report and POST update |
| --- | --- |
| Online workspace | `/workspace/task-manager/<planId>` |
| Original pilot | `/projects/task-manager/<planId>` |

Use the matching Access audience for each route. GET returns the revision, saved task IDs, report and approved sources. The caller matches evidence to an existing task, including the exact saved occurrence for a recurring operation. Leave uncertain matches for human review. POST one same-origin JSON object with the current revision. For example, the local campaign test grants `chat:review` to the selected plan.

```json
{
  "revision": "revision-from-get",
  "source": "chat:review",
  "eventId": "draft-review-42",
  "taskId": "review",
  "summary": "Reviewed the draft and flagged two claims for verification."
}
```

Use short opaque keys and a single-line summary of up to 500 characters suitable for **everyone with plan access**. The source and summary become a task comment. Keep credentials, transcripts and confidential details out. The private activity log stores a receipt without the comment text. A successful write returns the new revision. Repeat the same event ID and content to retry without duplicating it. Use the same logical event ID across feeds for the same work. A changed payload or a stale edit returns 409. Read again and reconcile before another write.

Optional `status` accepts `In progress`, `Blocked` or `Done` on open work items without subtasks. Unmet dependencies allow only a blocked status. Normal parent completion rules still apply. The engine never approves decisions, moves prospects, sends messages or discovers sources on its own. The existing GitHub schedule is separate.

## Activity log and GitHub sync

Open **More → Activity log** in any saved RUDI workspace Project, Campaign or Operation. Only the workspace owner with active owner access to that plan can read the log. [Building RUDI Projects](https://rudi-projects.learnrudi.com/projects/building-rudi-projects#activity) keeps its original history and connection.

New online plans record their creation. Each later save records its revision, time, role, changed fields and task changes. Older edit receipts retain the original times without invented details. Task Manager updates, repository connections, disconnections and imported merges appear in the same log. The database rejects edits and deletions of these entries. They have no expiry. Notes, file contents and member addresses are excluded from the summary. The log cannot restore a prior plan.

### Connect a project

A Project can follow one existing public GitHub repository. This is optional. No new Git repository, GitHub account or personal access token is required. The plan owner chooses the repository. Trust its maintainers before connecting because their feed controls what the project imports. Campaigns and Operations have history without GitHub controls.

1. If the repository already publishes a RUDI feed, skip to step 3. Otherwise, have a maintainer review and add [the workflow](.github/workflows/merge-feed.yml) and [its publisher](scripts/publish-merge-feed.mjs) at those same paths in the public repository. For a default branch other than `main`, change the workflow’s push branch to match. The supplied workflow skips private repositories and forks.
2. Merge those files to the default branch. Check **Actions → Publish merge feed**. The workflow uses its own short-lived token to read pull requests and write only the `merge-feed` branch. Reserve that branch for `merges.json`. The file exposes only public repository identity, default branch, PR numbers, titles, merge times and commit IDs. Check the [example feed](https://raw.githubusercontent.com/learnrudi/rudi-projects/refs/heads/merge-feed/merges.json) for the format.
3. Open the hosted Project and choose **More → GitHub repository**. Paste `owner/repository` or the GitHub URL. Choose **Check repository**, verify the name and branch, then choose **Connect repository**. Checking alone leaves the project unchanged. The connection stays in the private workspace database. Copies, exports and links in the plan never activate it.
4. Only PRs merged to that branch after connection are imported. Each becomes an unassigned Done task and a Library link visible to project members. The owner also gets a permanent receipt with the PR link, commit, merge time and revision. Dates use Eastern time. A merge before the project starts keeps its completion date and appears on the first schedule day. A later merge can extend the end date. A merge does not approve work or establish deployment.
5. To switch repositories, choose **Disconnect**, confirm, then connect the replacement. Existing tasks, links and activity stay in place. Reconnecting starts a new import window. Disconnecting leaves the repository’s publishing workflow alone.

### Operations

Run the Worker tests and browser check above before an authorized release. The [hosted release](#publish-a-hosted-release) preserves existing activity and Task Manager tables. Initial workspace setup carries forward the original feed once. A disabled connection stays disabled. With approval for both publication across organizations and the RUDI schedule, `node cloudflare/keychain.mjs --deploy-activity` also enables the schedule. The operator verifies one [Worker schedule](https://developers.cloudflare.com/workers/configuration/cron-triggers/) and stops on an unrelated schedule.

The single timer runs every 15 minutes. Each invocation checks up to ten active connections, oldest attempt first. Larger workspaces take multiple cycles. The reader accepts up to 4 MB and 20,000 records per feed. It requests a fixed public GitHub path without credentials or plan information and checks the recorded repository ID, name and branch. An invalid feed, inactive owner, stale revision or conflicting task or link prevents that import. Failures are isolated and retried. The log shows check status. If a merge is absent from the feed, inspect the publishing run on GitHub and rerun it after fixing the cause.

For Workspace, both `learnrudi/rudi-projects` and `learnrudi/rudi-workspace` identify
one public repository on `main`. The reader requests GitHub metadata and the
raw feed by ID `1502514107`, without following name redirects. The last file
may still have the earlier name. Each successful check saves the current
name with the check timestamp and uses it for new links. The import start,
connection version, enabled state, previous links and event keys stay intact.
A disabled connection stays disabled. An unavailable or invalid repository,
missing imported merge or different commit holds that import until a retry.
Do not reconnect. Other repositories still require their own matching names
and IDs. See [the release sequence](docs/web-staging.md#github-repository-rename).

Each check compares full history with durable keys for that plan, repository and PR. Delayed records remain eligible. [D1 batches](https://developers.cloudflare.com/d1/worker-api/d1-database/#batch) keep writes and receipts together. This importer creates no Task Manager source grants. Avoid configuring a separate importer for the same PRs. Refresh an open plan after an external change. Download an unsaved draft before reloading if there is a conflict. Keep the activity and connection tables on rollback.

### Additional owner destinations

Before enabling setup, verify the base schema, activity, manager, directory
and workspace migrations. Check `workspace_owners`, `workspace_setups`,
`workspace_support` and the `workspace_preconditions` guard in each destination.
The pre-existing paired-owner maintenance procedure retains its reviewed
Access policy and portal configuration. It does not enroll new tenants.

For a separately reviewed writable destination, provision a dedicated
database, private bucket and Workspace origin. Configure the Owner Worker
with an `MCP_WORKSPACES` JSON array of entries like this synthetic one.

```json
[{"id":"3740458f-b38f-48ee-8d8e-c6780ab0774a","name":"Example","binding":"ORG_EXAMPLE","origin":"https://example.learnrudi.com"}]
```

The prefix selects `ORG_EXAMPLE_DB` and `ORG_EXAMPLE_FILES`. Never alias
another tenant or reuse portal storage. Authorize the specific owner in
Access and in that database's `workspace_owners` by issuer, subject,
organization and verified email. Require enabled and can_create. Rotate
the grant revision whenever access changes. No tool can provision these
bindings or promote a member. Confirm discovery, denial, recovery and
the destination links with synthetic data before rollout.
