# RUDI Workspace web releases

| Environment | What updates it | Storage |
| --- | --- | --- |
| [Localhost](http://localhost:8787/) | Start the development command, edit the source and refresh the browser after the watcher restarts | Local Miniflare D1 and R2 in the ignored `.wrangler/workspace` folder |
| [Web staging](https://staging.workspace.learnrudi.com/) | A verified merge to main, followed by the staging job on the RUDI Mac | Separate staging D1 and private R2 |
| Production web app | An operator verifies staging, obtains approval for the exact build and runs the release separately | Existing production bindings and recovery checks |

## Develop locally

Use Node 24. From the app root run `npm ci --prefix cloudflare --ignore-scripts`
and `npm run dev --prefix cloudflare`. Set `PORT` for a different loopback port.
Use Ctrl-C to stop. Files and changes survive restarts in that checkout.
The server listens on IPv4 loopback. An iPad can open staging in Safari after
owner sign-in. Its own localhost address points to the iPad.

The Worker checks signed assertions in both environments. Localhost uses an
ephemeral key and simulated key endpoint. Staging uses its own Access audience
and a dedicated owner policy when a second sign-in is enabled. Both environments map to a synthetic owner and start
with two sample initiatives. Keep real data and credentials out. Invitations,
external integrations, access changes, public file links and scheduled work are
disabled. Check the Local or Staging label before making sample edits.

Use **Settings → Preview as** to open either sample as a Manager, Gantt-only Viewer
or Contributor. **Choose tabs** opens the sample permissions editor. Pick a sample
sign-in and use **Preview changes** to test the role, order and opening view.
No synthetic sign-in is enrolled or saved.

In a sample initiative, **Settings → Task Manager** reports on the open
copy. **Check now** reviews the same copy. Reload after saving to pick up
other changes. Automatic report checks and the saved-plan reporting endpoint
stay disabled here. Owners can review saved changes in **More → Activity log**.

Run `node --test cloudflare/checks/staging.mjs` and
`python3 -B test/local_workspace.py` with the browser dependencies from the
[development guide](../README.md#development). Verify the dashboard, Team,
Settings, a saved sample profile after reload and the browser title. Before a
production decision, repeat this in the signed-in staging browser.

## Automatic staging

Projects CI runs tests and all browser shards for a pull request and again
after merge. Only a successful push run on main packages the Worker and
candidate metadata. The Mac checks the merged PR, commit, required checks,
GitHub artifact digest, source hash and schema signature. It reads fixed
archive entries without running downloaded code locally. No GitHub deployment
credentials are required. The job can only target the web staging Worker.
It rechecks the prior deployment, bindings, private bucket, sign-in redirect
and main before promotion. A failed postflight restores the previous verified
version when safe. It never restores a database snapshot.

### GitHub repository rename

The Mac job and production approval checks use GitHub repository ID
`1502514107`. Only `learnrudi/rudi-projects` and `learnrudi/rudi-workspace`
are valid names. The repository must remain public, outside a fork, with
`main` as its default branch. Check the current name with
`gh api repositories/1502514107 --jq '[.full_name,.default_branch,.private,.fork]'`.
A new repository at the old name cannot supply builds.

1. While the original name is active, run the app and Worker suites and
   `node cloudflare/stage-install.mjs --check`. Verify the [merge feed](../CLOUDFLARE.md#connect-a-project)
   and test a rename, retry, disconnect and rollback with synthetic data.
2. After an authorized merge, compare main, the passing CI run, the staging
   receipt and the exact Worker digest. The hosted reader needs its own
   production approval. The Mac job needs a separate reviewed replacement
   using the installed and proposed digests. Confirm both are active before
   changing the repository name. A source change alone updates neither.
3. Finish active releases and pause routine merges and deployments. Reserve
   one separately approved verification merge and its staging update. After
   renaming in place, verify the repository ID, branch, remotes on both Macs
   and all historical PR numbers and commits. Check the verification merge
   appears once after a retry. Confirm the hosted roadmap note separately.
   Verify production approval checks without publishing. Resume routine work
   only after confirming staging and unchanged production and demo versions.
4. On a failed check, keep the pause. Preserve the last verified job and
   Worker version. Reverting the repository name on the same ID works with
   the compatibility release. Verify the feed before restoring an older reader
   or job. Never disconnect and reconnect to repair the name.

### Staging installation

On the authorized RUDI Mac use the existing GitHub, Wrangler and interactive
provisioner sign-ins. Run these commands from clean, reviewed primary main.
Review the plan first. Setup and installation need separate operator authority.

```sh
node cloudflare/keychain.mjs --plan-web-staging
node cloudflare/keychain.mjs --setup-web-staging
node cloudflare/stage-install.mjs
node cloudflare/keychain.mjs --verify-web-staging
node cloudflare/production-approval.mjs --status
```

Setup creates owner Access first and uses a closed placeholder until the
first verified artifact arrives. DNS and certificate issuance may take time.
If setup stops, inspect the message and rerun only the same reviewed operation.
The installer pins the updater under `~/.rudi/workspace-web-staging`.
The user LaunchAgent `com.learnrudi.workspace-staging` runs at load and every
five minutes while the RUDI Mac is awake, connected and logged in. Check
`status.log` there for holds. After a missed run it checks the latest main.
Failed CI, direct pushes, expired artifacts, missing sign-ins, changed schema
or unrecognized resources hold the update. Recheck the signed-in accounts
and run the read-only verification. For an expired artifact rerun the main
workflow after review. Schema changes require reviewed interactive staging setup.
Installer changes require a separate reviewed replacement. Never edit a receipt
to bypass a failed check.

## Staging owner sign-ins

The approved company address is the primary staging login. The original
operator remains the fallback. Both see the same sample owner. The portal,
production, MCP and shared owner policies are unchanged.

1. Verify current main is staged. Check `node cloudflare/stage-install.mjs --check`
   against the installed job. For a reviewed job change, use
   `node cloudflare/stage-install.mjs --replace-job OLD_SHA256 NEW_SHA256` on
   the release Mac. This verifies both digests and the unchanged LaunchAgent,
   retains the previous file and replaces only the staging job.
2. From clean primary main use `node cloudflare/keychain.mjs --plan-stage-owners`
   with private JSON on stdin containing `primary` and `action` set to `link`.
   The company sign-in must already be released on the main app. Check the
   staging host, owner pair and current version. Supply the same input plus
   the returned `proof` to `--apply-stage-owners` only with owner authorization.
   Repeat the plan and run `--verify-web-staging`. Validate the company login
   before approving production. A sign-in change invalidates older approvals.
3. For an approved removal repeat with `unlink` and a fresh proof. This
   restores the original sign-in. Never edit the shared rule or the receipt.

## Approve a production web build

The status command checks clean primary main, the live staging version,
bindings, schema and Worker bytes. Present its full commit and SHA-256 digest
with browser evidence. Wait for explicit approval of that exact build.
The operator can then run
`node cloudflare/production-approval.mjs --approve COMMIT SHA256` and confirm
in the terminal. This creates a single-use local approval valid for 30 minutes.
It cannot deploy anything. The normal reviewed `--plan-base` and
`--publish-base` commands retain the existing checks. The latter consumes
approval before applying changes. Expired, used or superseded approvals
require a new decision. Recheck the [release checklist](release-checks.md)
and [recovery procedure](../CLOUDFLARE.md) after publication.

This gate covers the RUDI web publisher. Portal, MCP, client, Access, database
migration and registry changes require their own authorization. Neither the
watcher nor the staging job updates production or either primary checkout.
