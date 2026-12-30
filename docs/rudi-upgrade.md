# Supervised RUDI database upgrade

The Node operator reviews one registered RUDI base database and its private
bucket. It installs the two Relationships schema versions with Relationships
and Opportunities disabled. It neither publishes a release nor changes access.
It has no public handler, CLI activation switch or automatic retry.

## Verify locally

Run from a clean app checkout with Node 24 and the locked Worker dependencies.

```sh
node --test cloudflare/checks/rudi-upgrade*.mjs cloudflare/checks/recovery-custody*.mjs
node --test cloudflare/checks/d1-rollout.mjs cloudflare/checks/relationships-drill.mjs
```

These exercises use disposable databases, an in-memory object store, temporary
restricted files and simulated approvals. The binding tests check both remote
declarations and session cleanup with a simulated transport. They make no
remote connection. A local pass does not establish custody, authorization,
Time Travel availability or control of real writers.

## Before an operator session

Use only a reviewed primary release checkout. Keep all private inputs on
the authorized operator host. Stop if the approved restricted record store
is not accessible there with its actual owner and permissions. Do not copy
evidence to the release machine to work around a permissions failure.

1. Match the original RUDI account, owner and pilot checkpoint to the launch
   journal. Verify one full-traffic version, its exact tag, bindings, D1 UUID,
   private bucket creation time and absence of public endpoints. A pending
   registration, unpinned release or changed target stops the run. Every
   registered project must be seeded and live. The project list and pilot must
   match the RUDI database entries, excluding independently created online
   projects. A change to the launch journal
   invalidates the deployment fingerprint and requires a new review.
2. Acquire an independent exclusive maintenance hold that survives the
   operator process. Account for every web, MCP, scheduled and direct writer
   and wait for in-flight work to finish. Keep the hold through review,
   execution, verification and any incident investigation. A recovery marker
   alone cannot establish writer quiescence.
3. Under that hold, obtain an approved paired legacy checkpoint from the
   [recovery operator](../CLOUDFLARE.md#guarded-database-recovery). Check
   Time Travel eligibility and retain the original receipt and the approved
   independent copy for the selected Library record. Verify its exact source,
   revision, hash and ownership using [recovery custody](recovery-custody.md).
   Every referenced file and archive must also match the checkpoint. The
   independent copy check covers only the named record.
4. Register an independent, owner-only receipt directory for this one migration.
   The private key is `evidenceHash([deployment, point])`. Obtain `deployment`
   from `rudiUpgradeTarget(operator)` and `point` from the approved checkpoint.
   This fingerprint identifies the session scope and confers no permissions.

## Trusted host contract

The reviewed supervisor calls `supervisedRudiUpgrade` from
`cloudflare/rudi-upgrade-bindings.mjs`. Keep the host capabilities out of
request data. There is no default live provider, connected scheduler or
mail transport. The following inputs require independent provisioning.

| Capability | Required evidence |
| --- | --- |
| `operator` | The original signed-in account operator from `account.mjs`. Only the fixed RUDI target is eligible. |
| `custody` and `receiptRegistration` | Current independent registration, approval and evidence as described in the [custody guide](recovery-custody.md). The receipt directory must survive loss of the database and bucket. |
| `provider` | The approved account, an account-bound Wrangler auth callback, a reviewed [Wrangler binding session](https://developers.cloudflare.com/workers/wrangler/api/#startremoteproxysession) factory and a separate `authorize` callback for that exact deployment, database and bucket. Even preview may start a temporary Cloudflare proxy. Hold until explicitly approved. Never log the proxy URL or credentials. |
| `maintenance.check(deployment)` | Query the authoritative interlock on every call. It must attest the matching deployment, stable 64-character lowercase hexadecimal lease, exclusive status, current checkpoint hash, restore readiness, observation and expiry times in Unix milliseconds and a drained state for all four writer classes. Observations expire after 30 seconds. The interlock must prevent new writers for the entire run. |
| `maintenance.consume` | Independently confirm and atomically consume a one-use human approval for the exact deployment, lease, review proof and approval ID. A proof is never authority to run. |

The interlock response uses `exclusive` and `restoreReady` set to true,
`deployment`, `checkpoint`, `lease`, `observedAt`, `expiresAt`, and `writers`
with `web`, `mcp`, `scheduled` and `direct` each set to `drained`. These
values must come from verified state. If the interlock, approval service,
registered storage or binding provider is missing, leave the migration closed.

## Review, apply and recover

- Use `{action:"preview"}` with the approved host. Match the deployment
  fingerprint, current version, pending IDs, checksums and proof. Review a
  changed proof again. Verify every class of writer is still held.
- After separate human authorization, pass `{action:"apply", proof, approvalId}`.
  Both identifiers must be 64 lowercase hexadecimal characters. The operator
  records and rereads the origin before the first change. It verifies the
  hold, original evidence, private files and legacy data before each batch.
  One primary D1 session carries the schema changes and evidence reads.
  Custody approval must still be current at dispatch of each batch.
- At version one, keep the hold and original receipt. Inspect the committed
  prefix with a fresh preview and obtain a new approval for step two. Do not
  take a replacement legacy checkpoint or use ordinary recovery to bypass a
  partial schema. A changed lease, lost origin, changed application data or
  unexpected history requires supervisor review.
- At version two, verify all original rows, grants, files and audit history,
  both disabled flags and empty new data tables. Capture a new paired
  checkpoint and independently retain the verified ledger and receipt.
  If retention failed, investigate the existing files first. A fresh approval
  can complete missing verification without repeating the DDL. Never replace
  a torn or conflicting receipt.
- A completed preview checks the final receipt and stored checkpoint again.
  Do not restore across schema boundaries. The operator does not release
  the writer hold, activate a feature, or initiate a restore. Reconcile any
  failed cleanup, verify service health and follow the approved reopening
  procedure separately.
