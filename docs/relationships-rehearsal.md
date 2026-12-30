# Relationships release and recovery rehearsal

Use this exercise to verify the Phase 1 upgrade, failed Worker release, and
paired storage restore with an independent operator. It runs locally using
synthetic plans, identities, and release receipts.

## Run and retain evidence

From the reviewed application checkout, use Node 24 and the locked
Cloudflare dependencies. Record the checkout, branch, and revision before
running the rehearsal. Compare the printed candidate SHA-256 if reviewing a
shared build.

```sh
git rev-parse --show-toplevel
git branch --show-current
git rev-parse HEAD
node --test cloudflare/checks/relationships-drill.mjs
```

The command should report one passing test and a JSON diagnostic. Record the
synthetic organization, Worker, database alias and UUID, private bucket,
candidate and prior versions, support reference, file hash, verified marker run
ID, recovery receipt hash, and peer result. Repeat the command from the same checkout to confirm
that build fingerprints match. Run-specific references, UUIDs, receipt hashes,
and the measured duration vary.

The rehearsal uses the release simulator's local SQLite databases for both
upgrade and recovery. The simulator calls the normal release, schema upgrade,
recovery, and diagnostics code. The staged candidate contains the compiled
Workspace Worker. The known-good prior is a compatible build of the same
source with distinct bytes and a separately verified release receipt. Each
probe executes the active simulated version's retained bytes with that version's
bindings. The release simulator's database alias maps to the recovery operator's synthetic
UUID for the same SQLite database. Private bucket bytes and markers live in a
separate in-memory store for each organization. The Time Travel adapter uses
a SQLite savepoint. JWTs are signed locally and the key lookup is intercepted.
Cloudflare traffic switching, D1 Time Travel, R2 durability, and incident
notification delivery require their own authorized verification.

## Read the rehearsal result

| Checkpoint | Evidence the second operator verifies |
| --- | --- |
| Inspect and interrupt | A separate pre-upgrade capture records the legacy revisions and file hashes. A read-only preview finds steps 1 and 2. A planned interruption leaves only step 1. A fresh preview supplies the retry digest. On completion, version 2 is verified with both features off. The pre-upgrade and post-upgrade legacy application schema, rows, grants, and project object hashes match. The later restore uses a separate post-upgrade checkpoint. |
| Confirm the other store | The dedicated peer remains at schema version 1. The exercise compares its application schema and rows, object hashes, release version, and receipt before and after. Its recovery markers remain absent. |
| Preview and release | The known-good Worker answers a signed status request and the test viewer can open the synthetic plan. Candidate preview performs no mutation. The simulator changes the candidate's file bucket binding after staging and the candidate's actual Worker reports a 503. |
| Correlate and stop rollout | The response body and `X-Workspace-Reference` match one safe diagnostic. Its fingerprint matches the candidate's exact compiled bytes. Release verification detects the binding mismatch and confirms traffic on the prior version with the retained bindings and receipt. The simulator reads back the active source hash and the restored Worker answers a new signed probe. Recovery and readback requests use that same active deployment. |
| Recover the pair | The original D1 revision is `r1`, the damaged revision is `damaged-r2`, and the referenced file is missing. Recovery holds the Worker before the restore and checks the pinned evidence. The same run ID appears in both markers after verification. D1 is back at `r1`, the downloaded file and R2 object match the checkpoint SHA-256, and the withdrawn viewer still gets 403. |
| Measure and hand off | `verifiedRecoveryMs` is measured from the restore request through the final checks and is specific to the local run. The repair and denial counts should both be 1. Record the evidence alongside the second operator's checkout and revision. |

## Rehearse loss of both object copies in the bucket

```sh
node --test cloudflare/checks/relationships-custody.mjs
```

Expect two passing tests. The first checks Operation input and result files
and refuses an unknown grant schema. The second verifies recovery custody.
A synthetic Admin record and a separately retained
copy have different file identities. The test removes the simulated bucket
object and its archive, verifies that recovery stays closed, and checks
the [independent copy](relationships-foundation.md#independently-retained-files).
It rejects the wrong organization, source revision, record, project,
checkpoint, damaged bytes and altered receipt. The simulated operator
replenishes the archive only after successful readback. Recovery resumes once
with the original receipt. Check that the source bytes, project UUID, revision
and current grants survive. Stop if any assertion fails. Temporary directories
exercise the custody protocol without opening a real share.

## Stop conditions

1. Stop before applying an upgrade if the exact organization, Worker, database
   UUID, private bucket, writer hold, current schema, or reviewed digest cannot
   be verified. After interruption, inspect the same store. Resume from the
   verified applied step after reviewing a fresh digest.
2. Stop rollout if the candidate fails verification. Verify the exact prior
   traffic version, bindings, receipt, and a fresh signed probe. If the prior
   version cannot be confirmed, retain the failure evidence and investigate the
   current deployment before any retry. A support reference proves a request's
   identity for diagnosis and requires matching release evidence.
3. Keep the affected pair under its hold if the checkpoint, access snapshot,
   restored revision, current grants, or object hashes differ. A newer
   Relationships event, changed schema or setting, or missing independent
   copy requires review before recovery can finish. Use the retained run
   receipt to verify or resume the same confirmed restore.
4. Close the rehearsal only after the withdrawn user is denied and the
   independent store comparison passes. A local pass is evidence for review.
   Scheduled work, deployment, access changes, and live restores require
   separate authorization for the exact destination.

## Operator handoff for a separately approved release

Keep this section outside the local drill. Use the configured release Mac,
clean reviewed primary main and original private receipts. The following
path is limited to the RUDI base web application. It leaves Relationships
disabled and grants no migration, client, portal, MCP or schedule authority.

| Step | Operator action and expected result | Stop when |
| --- | --- | --- |
| Preview | Run `node cloudflare/keychain.mjs --plan-base` with read permission. Match the exact Worker, current version, storage and proposed change to the approved scope. | The destination, receipts, deployment or schema differ. |
| Verify staging | Run `node cloudflare/keychain.mjs --verify-web-staging` and `node cloudflare/production-approval.mjs --status`. Match the staged commit, full digest and browser results. | Any check fails, the candidate changes or the monitoring owner and alert delivery remain unverified. |
| Obtain approval | Present the exact commit, SHA-256 and evidence to the human approver. Only after approval run `node cloudflare/production-approval.mjs --approve COMMIT SHA256` using the reviewed values and confirm interactively. | Approval is missing, expired, used or superseded. |
| Publish | For that approved base release run `node cloudflare/keychain.mjs --publish-base` once. Repeat the preview and verify the current version and allowed and denied sign-ins. | Any result is uncertain. Preserve both release receipts. |
| Diagnose and recover | Match the support reference and release fingerprint in the authorized private logs. A failed switch attempts to restore the prior Worker. Repeat the read-only base preview, verify active bytes, bindings and a signed probe, then compare revisions and file hashes. | The version cannot be confirmed, another deployment intervened, a file is missing or withdrawn access returns. Hold further changes for review. |

Follow the [staging and approval procedure](web-staging.md) and the
[publisher's recovery rules](../CLOUDFLARE.md#migration-and-recovery).
Keep a Worker rollback separate from a database restore. A storage repair
requires its own scoped approval and matching retained evidence.

Related procedures are the [Relationships foundation](relationships-foundation.md),
[verified deployment and recovery](../CLOUDFLARE.md#guarded-database-recovery),
and [support references](../CLOUDFLARE.md#investigate-a-failed-save).
