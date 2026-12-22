# Private client projects on Cloudflare

## RUDI online pilot

The [public gallery](https://rudi-projects-demo.pages.dev/) stays anonymous. Choosing **Save online** opens the authenticated [RUDI workspace](https://rudi-projects.learnrudi.com/workspace) in a new tab. The browser checks the origin and the sending window before transferring a snapshot. No plan is sent in a URL. The owner reviews the snapshot before submitting it. If the browser separates the tabs, sign in, then try again from the original. Alternatively use **More → Export JSON** and **Import plan**. Keep exported files private.

The designated RUDI owner can save Projects, Campaigns and Roles. D1 stores plan metadata, access, revisions and invitation activity. Uploaded library files live in private R2 under a plan-specific prefix. The Worker checks the saved plan and files before reporting success. Identical submissions find the same plan. A retry cannot overwrite newer online work. A changed local draft is a separate snapshot. Continue from **Workspace** to edit the shared version. Reload to see other people's changes. If a save conflicts, download a copy before reloading and reconcile edits.

Select **Invite team** on the online copy, enter a verified RUDI teammate's `@learnrudi.com` address and create a link. Deliver the link separately. It is valid for seven days, requires the matching signed-in email and can be accepted once. Viewers can read the entire plan and files. Contributors can also change tasks and sections. A team profile or an agent assignment grants no login. Revoking a link or removing a member blocks subsequent requests. It cannot recall copies already downloaded.

The workspace account menu sends a confirmed sign-out to the application domain’s `/cdn-cgi/access/logout` endpoint. [Cloudflare Access sign-out](https://developers.cloudflare.com/cloudflare-one/access-controls/access-settings/session-management/#log-out-as-a-user) ends the user’s session across applications on the same Access account. The local browser test intercepts this request so it can check the destination without ending a real session.

The Worker uses the existing RUDI D1 and R2 bindings. The `/workspace` Access application has a separate audience from the original `/projects` pilot. The Worker checks the destination, identity, project partition and membership. The dashboard lists active plans with an enabled membership for the signed-in email. Only the designated RUDI owner with an enabled owner grant can also see an original RUDI project. Its link opens the original /projects path under its existing Access policy. Other clients, disabled plans and pending invitations stay out of the list. The original plans remain owner-only. Dashboard summaries include saved task counts, the earliest open task per plan and team profile names, types and roles. They omit file contents, notes and invitation codes.

Run `npm --prefix cloudflare test` and `python3 -B test/online_workspace.py` from the Projects checkout to test with local Cloudflare storage and synthetic users. The browser test intercepts requests locally. For authorized RUDI deployments, `node cloudflare/keychain.mjs --deploy-workspace` uses the existing provisioner and checks the original receipts, app, hostname, private storage and version. It provisions the path-specific policy, applies the additive schema in `cloudflare/workspace.sql`, updates the Worker and checks the original project revisions and memberships. Publish the gallery separately using the three-file output of `scripts/package-demo.mjs`. Keep the previous Worker and Pages versions for rollback and retain the database and files.

## Launch a project

On the configured RUDI Mac, double-click **Launch Project.command** or run `npm run launch --prefix cloudflare` from this checkout. Approve 1Password locally if prompted. Only the operator launches projects. The standalone editor and the demo’s `/launch` page remain offline previews.

1. Choose **New client** to provision a workspace or **Existing client** to add a project. Enter the exact company name used at first launch. RUDI uses the existing pilot workspace and the signed-in owner only.
2. Enter the project name and starting month. Review the generated address. Leave **RUDI default** selected for the light header and RUDI wordmark. Choose a color or add a PNG to customize the header. A new project includes an empty Decisions list after Library. Tasks, documents and team members from the example stay out of the new project.
3. Set one human owner and up to 24 additional people by individual email. Contributors can edit tasks and sections. Viewers can read the project. Everyone with access receives the entire project, including files. Team profiles, agents and simulated tab settings cannot grant login or restrict the data sent by the server.
4. Check the address, owner, roles and resources. Click **Launch project** only with approval for that client, the listed people and any usage charges. Wait for **Open project**. Share the link separately with approved people. The launcher sends no invitations.

The local page accepts a private session for 15 minutes or one successful launch. Reopen the command for another project. A closed tab does not cancel an operation already in progress.

## Account and deployment layout

Use `<company>-projects.learnrudi.com/projects/<slug>`. The first project for each company creates one Worker, a [D1 database](https://developers.cloudflare.com/d1/), a [private R2 bucket](https://developers.cloudflare.com/r2/buckets/public-buckets/), a hostname, a [self-hosted Access application](https://developers.cloudflare.com/api/resources/zero_trust/subresources/access/subresources/applications/methods/create/) and an email allow policy. Further projects reuse these with distinct membership rows, document prefixes and revisions.

For new clients the launcher can [extend the managed policy](https://developers.cloudflare.com/api/resources/zero_trust/subresources/access/subresources/policies/methods/update/) with the emails required by another project. It checks the existing policy, app and attachment first. The Worker still requires an enabled grant for the exact project on every request. Membership changes and revocation for existing projects require separate administration. Disable the project membership immediately for a revocation, then reconcile Access and the operator receipt before further launches.

The original RUDI `/projects` routes remain owner-only. Its Worker, Access policy and activation receipt stay in place when adding a project. Building RUDI Projects is protected against accidental reseeding. The new launcher requires an existing verified RUDI pilot as its account and Access check.

| Pilot resource | Purpose |
| --- | --- |
| `rudi-projects` | Worker serving the shared Projects editor |
| `rudi-projects-db` | Project snapshots, active flag, membership, revisions and edit log |
| `rudi-projects-files` | Private objects under `projects/building-rudi-projects/files/` |
| RUDI Projects pilot | Owner-only Access app on the dedicated hostname |

## Operator configuration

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

The launcher verifies account and resource ownership, checks private storage and seeds a disabled project. For a new company it stages a closed Worker and checks DNS conflicts before configuring Access. It checks the policy and Worker bindings, confirms the Access redirect and then enables the project. Active Workers are never automatically replaced. Test the approved user and a denied user before distributing any new link.

If DNS or TLS is pending, retry with the identical inputs, including the original workspace choice and month. Keep the ignored `private/cloudflare-rudi.local.json` and `private/launch/` in this checkout. Receipts record resource IDs, fingerprints and progress. The launcher refuses changes to an existing request, unrecognized infrastructure, partial listings or modified grants. An interrupted or uncertain write may require manual reconciliation. Verify the provider state and any active process before resolving a lock. No automatic deletion occurs.

The Worker [validates Access signatures, issuer, audience and expiry](https://developers.cloudflare.com/cloudflare-one/access-controls/applications/http-apps/authorization-cookie/validating-json/). Saves require an allowed role, same origin, JSON and a current revision. The database rechecks membership before recording the edit. Save an offline copy before reloading after a conflict. Any exported editable copy includes all project contents.

The existing plan size limits apply. D1 metadata is capped at 1.8 MB and the request at 4.1 MB. File bytes use content-addressed R2 keys. Removing a document drops the current reference. Superseded or unreferenced objects remain private pending a retention policy. This pilot has no automatic deletion, campaign route or live synchronization with RUDI Cloud.
