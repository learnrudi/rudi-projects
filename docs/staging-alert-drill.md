# One staging alert and recovery exercise

Use **capture** mode for the collector rehearsal. This package has no email
binding. It returns six normalized, synthetic observations to the signed
operator. The collector records the incident and simulates delivery locally.
The separate **email** mode requires its own explicit approval for one test
alert and one recovery to the verified primary owner. Both modes require
approval for a temporary staging deployment. An earlier run grants no new
permission. Keep production, the staging updater, Access, DNS and shared log
settings unchanged.

## What the reviewer should expect

The temporary entry delegates normal requests to the exact staged web
module. It removes all drill bindings before handing requests to that
module. Only the primary owner can trigger a drill, using a same-origin
empty POST with the reviewed one-time header. The regular staging fallback
can still use the normal app.

1. Confirm a signed sample list contains the seeded owner record on the
   expected build. Claim a unique key in the private staging bucket with
   an atomic create. Replays and concurrent starts cannot claim it again.
2. Run four internal list requests against the unchanged Worker. Each
   gets its own simulated storage failure. The actual bucket, other browser
   requests and the shared database stay available.
3. Remove the simulated fault. Require the expected build, synthetic owner
   and seeded project in two consecutive successful reads at distinct times.
   An error or unexpected response holds the exercise.

### Capture mode

For this mode the temporary Worker records a private one-time marker and
returns only the run ID, build, release, phase and six normalized observations.
The [local collector](monitoring-readiness.md) uses the four distinct 503
references and two successful probes. The third failure should open one
incident, the fourth should leave it open and the second probe should close
it. A single SQLite transaction records the batch. Missing, stale, duplicate,
mismatched or extra data stops the import. Never edit times or repeat a
request to fill a gap.

Use a fresh, private collector directory on the operator host. Use the run ID
as its deployment ID. The signed operator supplies a session-bound fetch
function for the exact staging origin with no retries. After the checks below,
call `collectStaging` from `cloudflare/stage-monitor.mjs` **once**. Pass the
verified parameters in memory. Do not log the signed request or response.

```js
const expected = {mode: "capture", run, build: state.sha, release: modules.release, expires}
const {readyAt} = await collectStaging(directory, expected, signedFetch)
```

Restore the original Worker immediately, even on errors. Once the operator
clock reaches `readyAt` (30 seconds after the last observation), use
`node cloudflare/monitor-local.mjs "$MONITOR_DIR" "$DEPLOYMENT_ID" rehearse`.
Expect one alert, one recovery, zero duplicates and zero held. Reopen the
collector by running only the local command again. Expect two duplicates
and no new transitions. Record the counts. These are simulated acknowledgments.
No provider, mailbox or schedule is involved.

### Email mode

Only the separately approved email exercise uses the in-memory detector
and one sender and destination. It sends after the third failure, suppresses
the fourth and sends recovery after two successful reads. Confirm both
provider acknowledgments and inbox receipts. The private marker records the
claim and the last accepted phase. A timeout or uncertain receipt requires
manual reconciliation. Never start another run to work around uncertainty.

## Local verification

From the app root with the locked Worker dependencies installed, run

```sh
node --test cloudflare/checks/stage-*.mjs cloudflare/checks/monitor-*.mjs cloudflare/checks/incident-delivery.mjs cloudflare/checks/diagnostics.mjs cloudflare/checks/staging.mjs cloudflare/checks/save-recovery.mjs
```

The tests generate synthetic sign-ins and use isolated Miniflare D1, R2
and email capture. They inspect both captured messages, race starts, reject
a replay and restore the unwrapped module. The ordinary web build excludes
the exercise. The package builder creates an in-memory multipart upload and
has no publish step.

## Only after approval

1. Reconfirm the exact staging target from `stage-state.mjs`, passing main
   CI, staging receipt, single active version, tag, isolated storage, issuer,
   owner policy and, for email mode only, the sender domain. Run the staging verification in
   [the web workflow](web-staging.md). Compare both SHA-256 values returned
   by `alertModules()` to the review. Require the confirmed work mailbox to
   match the registered primary sign-in. Hold if the staged build has changed,
   another update is pending or a private authorization is missing.
2. Retain the exact prior version, configuration, module hash and staging
   receipt. Generate a fresh 128-bit run ID and expiry no more than 15 minutes
   away. Use `alertPackage` with the verified state, operator and approved
   worker, previous version, commit, digests, primary owner as recipient and
   explicit mode. Keep the
   prepared body and all bindings private. No invitation binding is reused.
3. Use the staging version API only. Inspect the uploaded candidate before
   moving traffic. Verify both module hashes, entry point, compatibility date
   and `checkAlertBindings`. Reject every mail binding in capture mode.
   In email mode verify both single-address allowlists.
   Recheck current traffic against the retained version immediately before
   switching. Keep the original receipt intact. The normal updater and
   production checks should hold on any version drift.
4. Verify the active version, Access challenge and normal signed-in read.
   Use the capture helper above or, for email mode, a signed-in primary
   owner request. The chosen path issues one empty POST to
   `/workspace/monitor-drill` with `X-Workspace-Drill` set to the reviewed run
   ID. Keep the assertion inside the approved session. No browser parameters
   control email addresses, fault count or targets. Record the response phase.
   Proceed directly to rollback, including on errors or timeouts.

## Rollback and readback

- Read the active staging version again. If the exercise is active, restore
  100% traffic to the retained previous version. If it is already restored,
  verify it. If another version is active, hold and reconcile with the release
  owner. Never replace unrelated work.
- Recheck the original version ID, tag, module bytes, bindings, private
  storage and sign-in redirect with `inspectStaging`. Confirm normal signed-in
  reads, unchanged sample revisions and a 404 on the drill route. Verify
  neither drill binding is active. Expiry closes the trigger but does not
  restore traffic. Preserve the run marker. No database or bucket restore.
- For email mode only, check the designated inbox for the unique run ID, one alert followed by
  one recovery, correct sender and recipient, and no duplicates. Preserve
  unread state. Do not send a substitute or repeat the exercise. Record any
  discrepancy and keep activation on hold.
