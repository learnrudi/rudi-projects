# Workspace monitoring readiness

The local Node 24 collector consumes normalized Workspace, portal, Owner MCP
and Read MCP events for one assigned deployment. It records each alert and
recovery in a private SQLite capture outbox. The Worker bundles, normal
Workspace CLI and transient staging alert exercise keep their existing entry
points. This path does not require a Worker binding or account connection.

## Local verification

From the app checkout, run the synthetic pipeline and the existing
diagnostic contract checks.

```sh
node --test cloudflare/checks/monitor-*.mjs cloudflare/checks/incident-delivery.mjs cloudflare/checks/stage-*.mjs cloudflare/checks/diagnostics.mjs
```

The tests build a disposable private store, replay events across process
restarts, check concurrent intake, and exercise the offline operator commands.
They inspect the alert and recovery, check that expired fields are cleared,
and force a capture write failure before retrying. The integration check runs
the compiled Workspace, portal, Owner MCP and Read MCP Workers with synthetic
stores and signing keys. It correlates the actual diagnostic references and
builds, verifies signed route reads after each fault and checks the captured
pairs. The diagnostic and integration checks need the locked Worker
dependencies.

For an authorized local rehearsal, set `MONITOR_DIR` to a physical absolute
directory in a trusted local parent and `DEPLOYMENT_ID` to the assigned opaque
32-digit lowercase hex ID. Use a dedicated directory and ID for each deployment. The
operator process must own the directory and database. The collector creates
them with modes `0700` and `0600`. It rejects symlinks in the path, parents
writable by other accounts without sticky-bit protection, and a store owned
by another user or tied to a different deployment. On macOS it also rejects
allowing ACLs on the store and its ancestors. Use the physical path reported
by `pwd -P` to locate a trusted parent when the shell path uses an alias.
The deployment ID is a label for isolation, so
the collector still depends on the approved source binding to authenticate
the origin of its input.

| Command | Local behavior |
| --- | --- |
| `diagnostics` | Read one normalized application diagnostic per standard input line and report accepted, duplicate, late, future and invalid counts. |
| `verified-probes` | Read one successful authenticated synthetic check per line from the trusted operator process and print intake counts. |
| `maintain` | Finalize eligible events and purge expired material. This needs an explicit invocation during quiet periods. |
| `rehearse` | Simulate delivery from finalized captures using a separate private receipt store. Print alert, recovery, duplicate and held counts only. Exit nonzero on held entries. |
| `capture` | Run maintenance, then print the private recorded transitions as newline-delimited JSON. Readback does not acknowledge or consume them. |

```sh
node cloudflare/monitor-local.mjs "$MONITOR_DIR" "$DEPLOYMENT_ID" maintain
node cloudflare/monitor-local.mjs "$MONITOR_DIR" "$DEPLOYMENT_ID" capture
```

The two intake commands take the same first two arguments. Run them with
standard input limited to synthetic data for local rehearsal. Restrict capture
output to the approved operator and avoid shell transcripts or shared logs.
The process exits nonzero on invalid, future or already-finalized timestamps.
Accepted rows in the same invocation can still commit. A replay inside the
pending window is reported as a duplicate when its event and reference are
already stored. Keep the original values on retry.

### Simulate delivery and replay

Once the capture window has closed, run the following twice with the same
private store and deployment. For the signed staging exercise, follow the
[capture and rollback procedure](staging-alert-drill.md) first.

```sh
node cloudflare/monitor-local.mjs "$MONITOR_DIR" "$DEPLOYMENT_ID" rehearse
```

The first run should accept the expected transitions. Subsequent runs
suppress confirmed entries. `rehearsal.sqlite` uses the same private path and
ownership checks as `monitor.sqlite`. A claim commits before a simulated
submission. An interruption leaves the claim on hold. A recovery requires
the corresponding earlier alert receipt. The local `maintain` command also
expires rehearsal entries after seven days. A later recovery can still appear
in capture after its alert expires, but simulated delivery holds it for review.
Never use simulated receipts as proof of provider delivery.

## Diagnostic and probe contract

Use only the normalized application record described in the
[Worker diagnostics](../CLOUDFLARE.md#investigate-a-failed-save). The allowed
fields are `event`, `service`, `route`, `release`, `time`, `status` and
`reference`, plus optional enumerated `kind` and bounded `durationMs` on failures.
Use UTC epoch milliseconds for time, the 20-digit build fingerprint and the
32-digit random request reference. The deployment's diagnostic feed carries
4xx and 5xx. Rejected requests are kept as diagnostics for correlation and
never count as outages. The collector rejects unrecognized fields, raw log
records and input lines over 1 KiB without echoing their content.

Probe input uses `workspace.probe`, a 2xx status, and its own fresh random
reference that stays fixed on retry. Only a trusted local producer may invoke
that intake. The producer must verify the approved destination, the expected
release fingerprint, the synthetic actor, and the operation result before it
creates the record. A redirect, sign-in page, denied request, ordinary 200
response or MCP error inside HTTP 200 is insufficient. If the affected route
changes state, verify readback on the synthetic record before counting it as
healthy. Keep authentication, member and record details, URLs, RPC payloads
and raw provider logs outside both intake streams.

## Ordering, retention and capture

The collector allows less than 30 seconds of arrival delay on a synchronized
clock. It orders each diagnostic by request completion, using the supplied
start time plus `durationMs` when present, and retains the original fields.
Probes use their verified completion time. Failures precede probes at the same
timestamp. The collector rejects results ahead of the current clock and
anything at or behind the persistent finalized watermark. A clock moving
backward cannot reopen a finalized interval. Late or missing diagnostics
indicate a collector coverage gap, so check the trusted source rather than
editing timestamps or replaying old incidents as current.

Three distinct 5xx references inside five minutes for one service and route
open one incident, even if the failures span releases. The alert carries the
triggering release and reference. Further 5xx results reset recovery progress
without creating another alert. Recovery requires two verified probe successes
with distinct timestamps on the same build within five minutes, both after
the latest failure. This can be the verified rollback build. The transaction
that finalizes a transition also updates incident state and inserts its
capture entry. Each pair shares an incident ID and has unique
`(incidentId, event)` keys.

Maintenance purges event rows seven days after their original timestamps and
outbox rows seven days after their transition timestamps. It uses secure
deletion within the SQLite store. It also removes expired probe
and failure details from open state. Only an opaque incident ID and its service
and route remain for an incident that outlasts the window. A later recovery
can still use that ID even when the alert has expired from capture.

Intake, capture and maintenance finalize pending events in completion order
before removing expired data. Capture reads bounded pages through its initial
finalization time so a slow output stream does not hold a database cursor.
A quiet or stopped collector needs an independently approved maintenance
runner before any live retention claim.
Do not export or back up this store into a location with broader access or
a longer retention policy. The collector does not set provider log retention
or control filesystem snapshots.

## Continuous monitoring on web staging

With approval, the staging web Worker runs a fixed internal list operation
every minute. It checks the recovery markers, sample account access, deployed
build, owner role and seeded plan. Only a platform scheduled event can do
this. HTTP requests still require the existing signed identity. No sign-in
credential is stored. This check exercises application and storage code
inside the Worker. Browser sign-in, outbound delivery, portal and MCP
availability need separate verification.

A fresh heartbeat enables best-effort capture of web staging failures.
The private staging bucket holds only timing, release, reference, fixed
categories and status in `stage-health/v1/events/`. A successful check
records the synthetic result without any plan content. The checkpoint at
`stage-health/v1/current` contains the latest check, build, observation
cutoff, per-route state and recent transitions. The next tick processes
observations through the prior 30-second cutoff. Three distinct 5xx results
within five minutes open one incident per route. Only the workspace API
gets automatic recovery from two healthy list checks on the same release.
Other routes, including saves, require separate investigation. An old
heartbeat indicates a coverage gap. A storage outage can stop both probes
and capture. No alert delivery is configured.

Each tick removes observations and transitions that have reached seven
days and clears old failure details. A private R2 expiry rule on just
`stage-health/v1/` provides fallback cleanup after a stopped schedule.
Provider deletion can lag. The rule leaves file storage, recovery markers,
drill replay protection and provider logging settings unchanged.

### Staging operator checks

1. Run `node --test cloudflare/checks/stage-health.mjs` with the locked
   dependencies. Confirm the merged main CI artifact, receipt, deployed
   bytes, isolated bindings, Access gate, empty schedule and unused prefix.
2. Keep all existing R2 rules. Add the seven-day prefix rule only to the
   verified web staging bucket and read it back. Stop on drift. Set the
   verified web staging Worker's schedule to `* * * * *` and read it back.
3. Verify two distinct automatic ticks against the accepted build, inspect
   the matching private observations, check the accessible time window and
   verify no email binding. No live fault injection is needed.
4. To stop, after authorization remove only the matching web staging
   trigger, verify no new ticks after propagation and let the heartbeat
   age out for five minutes. Leave the scoped expiry rule in place. Keep
   the ordinary staging updater and the production schedule intact.

## Activation gates for production

Keep rollout on hold pending separate approval of the exact target, named
first responder, restricted store, trusted log and probe producers, retention
runner and alert destination. Verify the deployment identity and active build
for each source, including separate portal and MCP paths. Check provider log
metadata and retention independently. Confirm the verified responder,
permissions and scheduled maintenance before connecting a live source.

Rehearse a controlled failure and recovery in the approved isolated setting.
Match the safe reference and measured build to the application's diagnostic,
check that authorized route-specific probes succeed and denied ones do not
recover, and verify expiry across a process restart. For an independently
approved delivery adapter, use the stable capture key as the deduplication
key and verify each provider acknowledgment and inbox receipt. Resolve
ambiguous receipts before retrying. Keep operational delivery, staging email
drill, rollback and release approvals separate. The local capture is evidence
of the monitoring transition, with inbox receipt and ongoing feed coverage
still to be verified under their own approvals.
