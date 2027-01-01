# Production Workspace monitoring

Release Review owns setup, rollback, adoption on both Macs and all delivery
decisions. This procedure covers only the RUDI web Worker `rudi-projects`.
There is no portal, Owner MCP or Read MCP enrollment. Keep the existing
[staging monitor and its expiry check](monitoring-readiness.md) separate.

## Scope and evidence

The web publisher retains the exact reviewed `worker.mjs` and adds
`health-web.mjs`. Public fetches still go through the original application,
including Access, origin and permission checks. Its GitHub schedule is
unchanged. A private binding forwards only classified failures with a
server-generated reference. A failed diagnostic write cannot change the
Workspace response. The collector rejects successes on this channel, wrong
builds, wrong Worker versions, late events and unexpected fields. No raw log
subscription, browser credential, client data, new membership or user grant
is needed.

The private `SyntheticRead.check()` entry point takes no arguments. The
one-minute collector invokes it through a service binding. The check reads
the real recovery markers before and after the operation and verifies real
D1 schema metadata. It executes the Workspace list operation against the
same D1 engine with temporary query rows for a single synthetic viewer.
A pinned query hash and statement-local tables isolate this operation.
The result must have one expected plan, viewer access, no creator ability,
no unrelated workspace and the expected progress. Only the result category,
time, release and opaque reference leave the entry point. Review any change
to the underlying list SQL and its pinned digest before release.

This tests the application's internal list and storage path. It does not
exercise an external login, real account, customer record or write. Three
distinct server failures on one route within five minutes open one incident.
Two successful checks on the same build after the latest failure can close
only a Workspace API incident. Save failures and other routes need independent
review. A gap interrupts recovery. A missing probe does not suppress independently
recorded failure alerts. Version drift holds the integration for review.
A stopped scheduler or unavailable bucket can interrupt both collection and
reporting. Check freshness separately.

## Missing observations

Use `node cloudflare/health-operator.mjs status` without `--apply`. A tick
marker proves that the scheduled handler started. A saved observation
proves a result was accepted. A gap leaves availability unknown. A classified
synthetic 503 still counts toward the application incident threshold.

The private checkpoint retains at most 60 recent exceptions to the usual
check flow, for up to seven days. Status returns only `tick` (UTC epoch
milliseconds), `health` and a fixed `reason` for each. Read the outcome as
well as the reason. An accepted observation can include a retry or clock wait.
No exception text, payload, address or record identifier is included.

| Reason | Interpretation |
| --- | --- |
| `clock-wait` | The producer timestamp was briefly ahead. The collector waited for its own clock and accepted the original time. |
| `clock-ahead`, `stale-result` | Still ahead after waiting, more than one second ahead, or at least 30 seconds late. Reject the observation. |
| `rpc-retry`, `rpc-error`, `rpc-timeout` | The private call recovered after one retry, rejected without recovery, or exceeded its ten-second deadline. |
| `empty-result`, `invalid-result` | No synthetic proof or an unexpected result. Check the approved binding and isolated list contract. |
| `source-drift` | The web version or release differs. Hold dispatch and review the active pair. |
| `write-retry`, `write-confirmed` | An identical conditional write succeeded on retry or its exact stored metadata confirmed a previously uncertain write. |
| `event-conflict`, `write-error` | An existing event or unconfirmed storage failure prevented a new observation. |
| `missed-tick` | The next checkpoint detected skipped minutes. Its health refers to the resumed check. |

Only a rejected private call can trigger a second read. No retries occur for
classified failures, empty responses, version drift, timeouts or invalid
results. Only a scheduled response with an original timestamp up to one
second ahead can wait for the clock. No time is rewritten. The independent
failure intake still rejects any future completion immediately.

In delivery mode, two missing minutes within five minutes open one
monitoring coverage incident, including alternating gaps or missed scheduler
minutes detected on resumption. A single gap interrupts application recovery.
Independently classified application failure alerts remain eligible. An open
coverage incident suppresses duplicate notices. Two consecutive healthy
scheduled checks clear it. A restoration message requires the matching
accepted alert. An uncertain claim stays on hold. Coverage state starts
fresh on a version or delivery transition. Capture and exercise history
cannot trigger later coverage mail. `coverageOpen` is separate from the
application incident count. A prolonged scheduler or storage outage can
prevent this collector from notifying anyone until service returns.

### Collector-only update

Release Review verifies the staged base and producer against the current
live pair, the recipient and prior verified delivery proof, schedule, bucket,
retention, provider controls and current collector receipt. Retain the prior
collector version and both original receipts for rollback. Stop on an
unexpected change, open incident or unresolved delivery. For a collector-only
change skip bootstrap, web attachment, trigger creation and the email
exercise. Use the approved `capture` and subsequent `deliver` procedure below,
with `resumeVerifiedPair: true`. This briefly pauses outbound mail. Leave the
existing minute schedule in place. Require two fresh healthy checks in each
mode, confirm the deployment and compare the sanitized diagnostics after
activation. Never force a gap or repeat the test pair. A failed promotion
restores the preceding collector version automatically when it is still
safe to do so. Verify that version and receipt. If verification fails or
the latest accepted mode is capture, keep delivery held for Release Review
until the approved collector and matching receipt are confirmed.

## Release sequence

Use the accepted clean primary main checkout with the existing RUDI operator
and approved exact revision. Complete CI, staging verification and the
ordinary release checks first. Preserve both existing base receipts, the
prior active version and the original Access, storage, invite and schedule
configuration. Stop on drift. The local collector receipt is private to
the release Mac. Never copy it or store approval inputs in Git.

Run `node cloudflare/health-operator.mjs ACTION` for the local action plan.
Compare the collector and bucket names, commit, module hashes, deployment
version and prior mode with the release review. The plan prints a state-bound
`pin`. For an authorized step only, run the same command with `--apply`
and supply one private JSON object on standard input. Each step requires
`action`, the exact printed `pin` and `approved: true`. Replan after any
change. Supply no tokens, cookies or credentials. Use the private operator
input channel for the responder address. A pin alone grants no authority.

1. **Bootstrap.** Run `bootstrap` before attaching the web module. It refuses
   an existing unknown Worker or bucket, creates the private
   `rudi-workspace-health-web-events` bucket and preserves its multipart
   rule. It applies the scoped seven-day rule and installs an inert
   `rudi-workspace-health-web` receiver with no storage, schedule or mail
   binding. This establishes the first half of the service binding pair.
   Verify no public routes, custom domain, preview, broad access, log export
   or longer-lived backup. Stop for manual review on partial provisioning.
2. **Attach to the base only.** Obtain the exact digests from
   `node cloudflare/production-approval.mjs --status`. With release approval,
   run `node cloudflare/production-approval.mjs --approve COMMIT BASE_DIGEST PRODUCER_DIGEST`
   and the existing `node cloudflare/keychain.mjs --plan-base` and
   `node cloudflare/keychain.mjs --publish-base` procedure. Verify the
   active version, both module payloads, bindings and both publisher receipts.
   Do not enable or replace the existing GitHub schedule. No database migration
   or client publication belongs in this transition.
3. **Capture.** Review platform log metadata and retention, the dedicated
   bucket permissions and the absence of an unapproved sink. Run `capture`
   with the additional field `providerReviewed: true` only after that review.
   This pins the exact active web version and build, installs the private
   reverse binding and leaves delivery disabled. Run `start` to create the
   one-minute trigger only on the collector. Do not replace another schedule.
4. **Read back.** Use `node cloudflare/health-operator.mjs status` without
   `--apply`. Require two consecutive healthy scheduled observations,
   a fresh checkpoint, no missed ticks, no held claims and the intended
   build. Confirm `ready`, `current` and `scheduled` are all true. A new web
   version or collector mode needs two fresh ticks, even for an identical build.
   If propagation is delayed, inspect the existing schedule and
   checkpoint. Never trigger an extra check or send to fill a gap.
5. **One labeled pair.** Only with separate authorization, run `exercise`.
   Additional fields are `providerReviewed: true`, `deliveryApproved: true`
   and `recipient` matching the verified RUDI responder and registered
   alternate exactly. The operator checks the approved sender domain and
   limits the binding to that single sender and destination. Retain the
   returned exercise ID privately. The next eligible scheduled run attempts
   one [TEST] alert and one [TEST] recovery within a 15-minute window.
   It does not cause a live outage. The operator reserves the exercise before
   promotion and the Worker claims it before sending. No second pair is
   allowed, including after a crash or a lost receipt.
6. **Reconcile.** Require `pair=acknowledged` in status and independently
   verify one correctly ordered labeled pair for the same exercise in the
   approved inbox. Two distinct provider acknowledgments alone are
   insufficient. If either result is uncertain, stop. Compare the incident
   key, event kind and time with the provider's private receipt. Hash the
   provider ID locally to compare with the stored digest. A reused provider
   receipt cannot acknowledge two messages. Never export
   identifiers, delete a claim, force a replay or assume delivery. Escalate
   ambiguous or missing receipts to the release owner.
7. **Operational delivery.** Only after both receipts, inbox confirmation
   and separate authorization, run `deliver` with the same additional fields
   as exercise plus `inboxExercise` matching the returned ID,
   `alertReceived: true`, `recoveryReceived: true` and
   `operationalApproval: true`. No historical incidents are sent.
   Recheck status after two scheduled observations. Record only sanitized
   evidence and keep any unresolved claims with the responder.

## Interrupted first setup

If the bucket receipt was saved and the inert receiver was uploaded but
verification stopped, **do not repeat bootstrap**. Record the original
attempt and privately reconcile its timestamps and identifiers against
the operator, bucket, deployment and version history. The combined
script settings response may omit observability. Check the Worker resource
for explicit disabled logging, tracing, sinks, tails and Logpush. Missing
or contradictory effective controls stop recovery.

Only for an independently verified interrupted first upload, review
`node cloudflare/health-operator.mjs recover` from the accepted primary
checkout. Check the original partial receipt, private empty bucket, exact
expiry rule, sole unbound version, deployment at full traffic, exact inert
module and empty schedules, domains, routes and service references.
Compare the returned `recovery` fingerprint with the previously verified
attempt. Require an exact match and separate recovery authorization.
Supply the reviewed `recovery` and `reconcileOnly: true` with the usual
action, approval and pin to `recover --apply`. This action writes only
the local bootstrap receipt after a second matching read. It cannot
provision, attach the web module, schedule a check or send mail.
Verify the receiver is still idle with `status`, then continue at
the base attachment step. Never hand-edit a receipt.

## Retention, later releases and rollback

The collector uses the private `health/v1/<deployment>/` prefix. It removes
expired observations, ticks, claims and receipt digests during maintenance,
including during probe outages. The checkpoint keeps recent transitions
and drops old failure detail. The bucket lifecycle rule is a fallback.
Provider cleanup may lag. After seven days, compare the original minute's
keys with later surviving records without changing data. Check provider log
retention independently. Do not enable raw logs for troubleshooting.

Before a later release, switch to `capture` under approval and record the
last healthy check. Preserve the publisher's monitored configuration and
approve the new exact producer. After publication or rollback, run
`capture` again from the matching accepted build to pin the active version.
An existing minute trigger needs no replacement. Verify two fresh checks.
Only a previously verified deployment with the identical recipient may use
`deliver` with fresh operational approval, the ordinary recipient and
provider fields and `resumeVerifiedPair: true`. Never repeat the exercise.
If the pair was interrupted, keep mail disabled pending human reconciliation.

For an approved stop use `stop` first. Check that the sole recognized
collector trigger is gone. Wait for in-flight work and verify no new ticks,
then run `disarm` to replace the collector with the inert receiver. Keep
the private bucket and expiry rule. To remove monitoring from the base,
use the same base approval workflow with `detach` in place of the producer
digest. Verify the unwrapped build, normal schedule and prior bindings.
An unexpected active version, occupied name, changed access policy or
receipt mismatch requires investigation before any further change. Never
restore a database, remove a bucket, change an Access grant or modify a
portal to roll this back.

### Moving monitored Workspace from #189 to the private address build

The rollback target is Workspace v80 from #189, release `506a436cc641b3697467`.
The web and producer modules for that version and the #174 candidate
(`7bc24f2d289dc3e72e5b`) are pinned in `cloudflare/health-retained.mjs`.
The collector code stays unchanged. Verify the live version and bindings
against the retained receipt before planning. A new build requires a new review.
Keep the private hostname and Access setup separate from the web release.
Verify both publisher records, the original binding fingerprint, healthy
scheduled checks, no open incidents or held mail, and the existing verified
recipient before starting. A mismatch stops the release. Keep the minute
trigger running. Do not run another mail exercise.

Serialize changes to the web Worker and collector. The action plan includes
the current collector deployment ID, including for disarm. The operator
checks it again after verifying the web modules and before switching.
Before saving or automatically restoring the previous collector, it
requires the returned deployment ID,
100% allocation and the expected preceding deployment. If a response is lost,
the deployment changes or history disagrees, stop and compare live traffic
with the receipts before taking further action. Never retry an uncertain
switch automatically. A conflicting observation invalidates this attempt
even if a later response appears to match. If saving or reading back the
receipt fails, keep traffic unchanged. Reconcile the effective deployment
and the stored receipt with Release Review before any new action.

1. On accepted main with matching verified staging, plan `capture-retained`.
   Check the prior version, current deployment, staged digest, collector and
   recipient proof. Apply only with approval of the exact plan. Verify
   capture without a mail binding before the separately approved web switch.
2. After promotion, use ordinary `capture` to pin the new live version.
   Verify two fresh healthy scheduled checks. Resume `deliver` only with
   explicit operational approval and `resumeVerifiedPair: true` for the
   same responder. Verify two more healthy checks and no missed or held mail.
3. If promotion fails and #189 remains live or is restored, verify the
   original publisher receipts and traffic before replanning. The upload
   catalog may show the single reviewed successor while #189 serves all
   traffic. In that case the operator checks the catalog against the new
   pair and fetches the old modules by version ID. An unexpected upload,
   split traffic, changed deployment or mismatched bytes requires a hold.
   With recovery approval, repeat `capture-retained` if needed, then use
   `deliver-retained` with the same recipient and two-check rules. Replan
   after every change. These actions cannot change web traffic, replace
   the schedule, modify access or restore data.
