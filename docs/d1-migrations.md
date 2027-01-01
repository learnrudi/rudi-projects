# Versioned Workspace D1 upgrades

Use the existing release preview for a read-only overview. For each verified
Worker it prints the installed D1 version and pending IDs. An incomplete or
unexpected ledger stops release. Version zero means no registered migration
has committed. It does not certify a legacy database as safe to upgrade.

## What gets recorded

Every database has its own history. Workspace retains the original
`relationship_migrations` name and the checksums of the first two migrations.
Each committed row records an integer ID, organization, checksum and UTC
application time in Unix seconds. A row is an applied outcome. Missing steps
are pending. An aborted batch leaves neither its objects nor a success receipt.

| Version | Change | Compatibility |
| --- | --- | --- |
| 1 | Bind one organization, create the history and initialize settings | Relationships and Opportunities remain off |
| 2 | Add versioned records, append-only events and retry receipts | No conversion of plan JSON, grants, campaign data or files |
| 3 | Add immutable owner-only initiative versions | Leaves existing plans, grants, files and version 2 recovery points intact |

Only an explicit, reviewed Workspace upgrade installs version 3. The narrower
Relationships operator still stops at 2. The private owner editor uses the new
table only on the base Workspace with verified schema history and active owner
membership. It fails closed on an unverified store. The version 2 recovery path
still verifies its complete prefix while the additive upgrade is pending.
Rehearse an upgrade against a disposable store and retain a new recovery point
before a pilot. Version history contributes to the recovery fingerprint, so an
older backup cannot silently discard later versions. Display names and the recoverable Trash boundary use append-only activity events. They leave the original snapshots intact. A plan restore never calls
the database recovery operator.

A bootstrap batch can prepare an explicitly new, empty customer database with
the standard project schema and the approved organization ID. Existing customer
stores need their verified identity already in place. A client name alone
cannot establish ownership. The base accepts its existing RUDI partitions.
No request handler, release preview or MCP call applies the migration series.

## Rehearse locally

From the application checkout with the locked Worker dependencies, run

```sh
node --test cloudflare/checks/d1-rollout.mjs cloudflare/checks/relationships-migrations.mjs
node --test cloudflare/checks/launch.mjs cloudflare/checks/release.mjs cloudflare/checks/recovery.mjs
node cloudflare/relationships-compatibility.mjs "$PRIOR_CHECKOUT" "$PRIOR_COMMIT"
```

The final command requires a separate, clean checkout of this repository
and the reviewed full commit ID. It builds the older Worker there and uses
temporary storage. Verify a successful edit, a rejected stale retry and
unchanged attachments. All test data is synthetic.

## Review one upgrade

The operator functions in `cloudflare/d1-rollout.mjs` take a trusted resolver.
The test harness supplies disposable D1 and R2 bindings. The [supervised base upgrade](rudi-upgrade.md) resolves the registered RUDI
pair through an explicitly approved operator session. It installs no live
migration command and never runs as part of a release.

The [Relationships operator](relationships-foundation.md#rehearse-an-upgrade)
uses the same storage, schema and recovery checks for seeded, non-portal
stores. It stops at the last Relationships version. The two entry points
require separate reviews. To resume through a different entry point, inspect
the same database again and verify its committed prefix before proceeding.

1. Supply only authorized registrations. Match account, Worker, client,
   organization, database name and UUID, private bucket and creation receipt.
   Supply the approved portal profile digest when applicable. Include the
   recorded baseline and onboarding or release evidence when present.
   Reserve `newDatabase: true` for a verified empty provisioning target.
   Only use `preLayout: true` with independent evidence that an older
   deployment predates both `original_tab_layouts` and its unique index.
   A partial pair or a different pinned baseline stops the upgrade. After
   the layout release, review the full baseline again and retire the flag.
2. Call `inspectD1Fleet(registrations, resolve)`. The resolver must return
   current binding metadata and the corresponding D1 and private R2 handles.
   Duplicate assignments stop enumeration. A held row has no proof. Check
   the binding, account partition, recovery markers, baseline or history
   before retrying. Never infer a blank database from an unavailable read.
3. Verify a paired recovery point for an existing store. Acquire the
   operator's exclusive maintenance lock and keep all writers drained.
   The resolver's `drain` callback must confirm that hold. The proof identifies
   the reviewed state. Access and change approval are separate requirements.
4. For one authorized registration, call
   `applyD1Upgrade(registration, resolve, proof)`. Each version commits its
   SQL and history row together. Reread after any interrupted operation,
   confirm the committed prefix and review a fresh proof. A current database
   is a no-op. Never remove a receipt or edit an old migration to force retry.
5. Retain the returned baseline and ledger with the deployment evidence. For
   an unseeded customer, pin the ledger as `onboardingD1` before creating the
   first project. Check the expected version, checksums, grants, revisions,
   audit rows and file hashes. Verify another store independently.

## Recover or extend

Keep the previous Worker available. Existing plan data and attachment keys
remain readable after the additive upgrade. Capture a new paired recovery
point after upgrading. Recovery refuses an older boundary or changed event
history before restoring D1. Follow the [recovery procedure](../CLOUDFLARE.md#guarded-database-recovery)
to verify the current pair while writers remain stopped.

For a forward fix, append the next contiguous ID in `schema-upgrades.mjs`.
Preserve earlier definitions and SQL order. Register any additional namespace,
classify new objects in release and recovery inventory, and cover rollback,
replay and an old Worker before shipping. Preserve the separate base schema
and Worker fingerprints. A changed checksum or unknown history requires review.
