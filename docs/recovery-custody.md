# Verify restricted recovery custody

Use this read-only check for one RUDI-owned Library record and its paired
checkpoint. Run it under the registered owner account on a trusted filesystem
that enforces its owner and ACL metadata. The registered operator must also
be the file owner in this version. If a separate account operates the recovery
or the filesystem cannot establish owner-only access, hold the check for review.

Resolve the authoritative RUDI record location and current read permission
before running this check. Obtain independent authorization for the exact record,
source revision, checksum, retained copy and checkpoint. The location and
authorization must come from the owning restricted record store and current
approver through an authorized channel. A candidate copy or the files stored
alongside it cannot establish either. Use the registration's existing directory
identities. Do not refresh the identities from a candidate path to make it pass.

## Operator inputs

Prepare the following JSON fields through the trusted operator configuration.
Keep the input and original receipts in restricted custody.

| Field | Required values |
| --- | --- |
| `registration` | `organization` is `rudi`. `sourceRoot` and `custodyRoot` are exact canonical absolute locations in the approved registration. The roots are distinct and neither contains the other. The custody root is outside the live D1 and R2 pair. `sourceRootIdentity` and `custodyRootIdentity` each contain independently registered `dev` and `ino` as decimal strings. `ownerUid` and `operatorUid` both match the executing account's real and effective numeric UID. |
| `expected` | Current independently verified `organization`, `project` slug, Library item ID `record`, opaque `source` identifier, `sourceRevision`, SHA-256 `digest` and pinned paired `checkpoint` hash. The caller obtains these values independently of the retained copy and its manifest. |
| `approval` | Approved `operatorUid` and `expiresAt` in Unix milliseconds. `provenance` has the seven fields in `expected`. `point` is the pinned recovery checkpoint receipt with `id` and `hash`. Its hash must equal `provenance.checkpoint`. `sourcePath` is relative to the registered source root. `copyPath`, `manifestPath` and `checkpointPath` are distinct paths relative to the registered custody root. |

The retained manifest is a JSON object with exactly the fields of
`expected`. The retained checkpoint receipt has exactly `id` and `hash`,
as returned by the recovery operator's checkpoint capture. The retained
copy is a regular Library file up to 1 MiB. The checker verifies the
original's file identity and permissions without reading its contents. It
reads the approved copy and the two retained receipts. All four must have
separate file identities with one link each. Registered directories and
their descendants must be owner-only. Symbolic links, parent traversal,
aliased files and added ACL grants fail verification.

Run from the reviewed checkout with Node 24. Pass the prepared input via
standard input so paths and identifiers stay out of command arguments.

```sh
node cloudflare/recovery-custody.mjs < "$PRIVATE_CUSTODY_INPUT"
```

Success prints a JSON object with `verified` and the `bytes` count. Failure
sets a nonzero exit status and prints a redacted error. Keep a failed check
on hold for the owner to reconcile with the independent registration,
approval and checkpoint. The programmatic entry point
`verifyRecoveryCustody({registration,approval,expected})` returns the digest
and byte count for use by the authorized operator. Keep the digest with the
private evidence.

Duplicate JSON properties in the manifest or checkpoint are rejected even
when the final value matches the approved record.

The custody result verifies only the local retained evidence. The migration
operator must separately recheck the live D1/R2 pair, current schema, Library
record and paired checkpoint. During a held restore, use the existing private
`recoveryOperator.verifyCopy(runReceipt, approval, manifest, bytes)` to verify
the live hold, stored checkpoint and restored record before any separately
authorized repair. The custody check does not copy, restore, repair, alter
access or lift a hold. Follow the
[independent recovery procedure](relationships-foundation.md#independently-retained-files).

Run the local synthetic filesystem checks with
`node --test cloudflare/checks/recovery-custody.mjs`.

## Retain migration receipts independently

The migration supervisor can use `openMigrationReceipts(registration)` from
`cloudflare/recovery-custody-receipts.mjs`. Use a separately registered owner-only
directory outside the live D1 and R2 pair. Its registration contains
`organization` set to `rudi`, the exact canonical `root` and registered
`rootIdentity` with decimal `dev` and `ino`, numeric `ownerUid` and
`operatorUid` for the active account, the single reviewed migration `key`
and the authorization `expiresAt` in Unix milliseconds. The key is the
reviewed evidence hash of the deployment and pre-upgrade checkpoint receipt.
This registration provides a receipt destination. The migration still
requires its own current human approval and writer hold.

Pass the returned store to the supervised migration operator. It keeps
`origin` and `verified` as separate private files under the exact registered
key. The verified receipt must identify the matching origin, version-two
migration ledger and post-upgrade checkpoint. The store writes each phase
at most once and flushes it and the directory before writing a matching
`.durable` marker. Preserve the file and marker together. A phase is absent
only if both are absent. Before accepting a visible marker on read, the
operator flushes its verified file descriptor and registered parent directory
again. A failed flush or a missing or mismatched marker stops the upgrade,
even when the JSON appears complete. A changed, ambiguous
or unreadable phase raises a redacted error. If a write is interrupted,
preserve the reserved file and hold migration for review. The operator
requires a current receipt registration for every read or retention.

Run the independent storage check with
`node --test cloudflare/checks/recovery-custody-receipts.mjs`.
