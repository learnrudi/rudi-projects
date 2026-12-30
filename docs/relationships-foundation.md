# Relationships foundation

The first release candidate supports a read-only status check for the RUDI
Workspace owner and isolated upgrade rehearsals. Relationships and Opportunities
start off. No web route, launch script, portable plan or MCP tool installs the
schema, enables a feature or sends a message.

## Ownership and identifiers

| Store | Content and checks |
| --- | --- |
| Organization D1 | Use one approved Worker and database UUID per organization. Bind the RUDI base to `rudi` and its online project partition to `rudi-online`. A customer database requires exactly one `client_workspace_identity` row with the registered client and organization UUID. A client label, email or plan name never selects a store. |
| D1 migration history | Each `relationship_migrations` row records the organization, ordered step ID, definition checksum and application time. A row proves a successful commit. A failed atomic step leaves no partial history. A preview reports the verified prefix, object counts, pending steps and any hold. |
| D1 application data | `relationship_settings` pins identity and feature flags. A disposable record has an organization, project slug, stable ID and positive version. Its separate audit event and receipt share an organization, authenticated principal and request key. The input fingerprint covers project, record, expected version and value. |
| Private R2 | Pin the bucket name and creation date, confirm managed and custom public endpoints are off and check both recovery markers. Private file references continue to use the owning project and content digest. Verify byte counts and hashes before release from a hold. |
| Admin records | Keep original documents, approvals, authoritative registration and independent recovery receipts in the owning restricted store. Preserve original IDs, source and checksums. Keep approved recovery copies separate from the live pair. Credentials stay in the existing operator credential store. |

### Stable source mappings

Existing campaigns, prospects, messages and optional external CRM references
stay in their current plans. No provider credentials are required. The
following mapping defines the keys for later imports. The Phase 1 fixture
rows remain disposable and must never hold a copy of a real contact.

| Source | Stable reference and destination |
| --- | --- |
| Workspace campaign | Resolve the registered organization and immutable plan UUID to its D1 project slug. Preserve that UUID through display name changes. Hold an import with a missing or conflicting mapping. |
| Embedded prospect | Use organization, plan UUID, source kind and legacy record ID as the import key. Allocate an organization-local contact UUID separately and link it through campaign membership. A contact can have different roles and stages in different campaigns. A shared contact restriction applies to every membership. |
| Sequence, message and approval | Scope the legacy ID to its campaign and kind. Retain the message revision, actor and decision time. Draft and approval are message states. A changed revision requires fresh human approval. |
| External reference | Keep provider, external account, object kind and original ID together, scoped to the organization. Retain the source revision, observation time and evidence digest. An external reference never grants access or triggers a sync. |
| File and original record | Resolve a plan item ID to the owning project, object digest and recorded byte length. Keep original record ID, owning location, source revision and hash with the restricted record. A portable plan contains only its authorized content. |

On replay, the same source key and digest identify the same mapping. Hold
conflicting revisions or ambiguous identities for review. Reconcile counts,
links, file hashes and restrictions before any future cutover. The later
relationship and campaign phases own the domain tables and import process.

## Read and write paths

- The authenticated owner opens **Settings → Relationships**. The base Worker
  serves `GET /workspace/relationships/capabilities` after its existing host,
  audience, account and recovery checks. An unverified schema puts setup on
  hold. The response contains no customer data. There is no activation control.
- Existing Workspace and MCP outreach paths continue using their current
  project, enrollment and tab checks. There is no delegated Relationships tool.
  Permission names in `relationships-access.mjs` reserve vocabulary for later
  grants. They confer no authority.
- Only synthetic tests invoke `writeRelationshipFixture` directly. The
  restricted project and record prefixes, explicit synthetic scope, owner,
  organization, enabled setting and active campaign with visible Prospects
  must all match. Revalidate within the D1 batch and before returning a receipt.
  A matching retry returns the original result. A changed request or stale
  version conflicts. An authorization failure returns no record.
- Portable import, export, dashboard saves and project JSON remain unchanged.
  They carry no database credentials, private bucket handles, operator receipts
  or new Relationships rows. A hidden or disabled feature preserves its data.

## Rehearse an upgrade

Use disposable stores and the test resolver in
`cloudflare/checks/relationships-operator.mjs`. Use the [supervised RUDI operator](rudi-upgrade.md) for the registered base only.
The separate operator requires an approved binding session, a verified writer
hold and independent evidence. No live migration command is installed.

1. Verify the approved account, Worker, client, organization, D1 name and UUID,
   private R2 bucket and creation receipt. Resolve the Worker bindings from
   trusted deployment metadata. A mismatch stops inspection before opening D1.
2. Capture a baseline with the guarded recovery operator. Verify the same
   account, database and private bucket, the project revisions and file hashes.
   Retain the receipt separately. Validate restore support before upgrading.
3. Call `relationshipUpgrade(approved, resolve)` to inspect the selected store.
   Review the version, applied checksums, pending definitions and digest.
   Step 1 installs the disabled settings and version history. Step 2 adds
   versioned records, append-only events and immutable retry receipts.
4. Under an exclusive writer hold, the synthetic harness passes the reviewed
   digest back as the third argument. Verify binding, writer drain and schema
   again. After interruption, inspect the same store and review a fresh digest.
   Stop on an unknown table, altered definition, identity change or missing
   checkpoint. Never delete a ledger entry to force a retry.
5. Confirm version 2 with no pending steps, both features off and unchanged
   existing plans, grants and files. Capture a new matching recovery point.
   Reopen an old plan through its existing path and verify the second store
   independently. Never replay a pre-upgrade bookmark over new tables.

## Recovery and release

Both operators use the [same D1 checks](d1-migrations.md#review-one-upgrade).
A Relationships digest authorizes only its reviewed versions on an existing
standard store. Preview again after any change of operator, baseline or scope.

The shared registry in `cloudflare/schema-upgrades.mjs` uses the existing
`relationship_migrations` table. A verified store with no installation is at
version zero. A read reports applied and pending steps with their checksums.
An applied step has a commit time and an applied outcome. A failed batch
remains pending. If the reply is lost, read the committed history before
retrying. Add future definitions after existing IDs and leave earlier SQL,
checksums and recovery fingerprints intact.

Standard onboarding inspects the history before creating a new project in
an existing deployment and checks it again before activation. A new customer
project records the verified prefix in `onboardingD1` when installed. The
base pilot keeps its protected infrastructure receipt. Release preview returns
the installed version and applied history, and a successful release records
`releaseD1` alongside the schema fingerprint. Both paths reject incomplete
installs, drift and loss or replacement of any pinned history. Legacy installs
remain usable without an upgrade. Neither workflow runs a migration.

The operator verifies the D1 and R2 pair without discovering other customers.
The release comparison includes registration, migration history and settings.
Recovery verifies row fingerprints, the audit trail and retry receipts in
addition to existing D1 revisions and R2 content hashes. A missing identity,
unknown object, changed feature setting or newer write history blocks rollback.
Preserve the hold and independent receipt, investigate and reconcile forward.
Recheck the current grants and leave withdrawn access revoked before reopening.

### Independently retained files

The recovery archive key in the private bucket shares the bucket's failure
domain. Keep approved recovery copies and the pinned checkpoint and run
receipts separately in the owning restricted record store. Confirm the
registered location, operator access and approval for the exact organization
before reading any original. Keep credentials, real paths and recovery
receipts out of plan JSON, browser responses and the source tree.

If both the live object and archive are missing, keep the run on hold. For
an installed organization, supply the registered `organization` and `client`
along with the approved storage pair. The local recovery operator exposes
`verifyCopy(runReceipt, approval, manifest, bytes)`. Supply the trusted
approval independently of the proposed copy. Both must specify the same
organization, project slug, library item ID (`record`), source identifier,
`sourceRevision`, SHA-256 digest and checkpoint hash. This check reads
the held run, registered pair, D1 history and restored project. It returns
the verified digest and byte count. It cannot fetch originals, select
paths, replenish an archive, grant access or lift the hold.

Stop on any mismatch. Following a separately approved repair, use the
original run receipt to resume verification. Never repeat the database
restore to repair a missing file. Preserve the original, audit trail,
withdrawn grants and independent copy. Verify the bytes again on readback.

Run the following in an isolated checkout with the locked Worker dependencies.

```sh
node --test cloudflare/checks/relationships-*.mjs cloudflare/checks/permissions.mjs cloudflare/checks/launch.mjs cloudflare/checks/recovery.mjs cloudflare/checks/release.mjs
python3 -B test/relationships_settings.py
python3 -B test/workspace_dashboard.py
```

Run the [independent rehearsal](relationships-rehearsal.md) twice and compare
the build fingerprints. Separately run the actual prior Worker using a clean,
trusted checkout of the same application, its locked dependencies and the
full Git revision under review.

```sh
node cloudflare/relationships-compatibility.mjs "$PRIOR_CHECKOUT" "$REVIEWED_PRIOR_SHA"
```

The prior Worker must reopen the synthetic campaign, save once, return 409
on a stale retry and preserve the attachments and upgraded schema. Stop if
the checkout changes or the result differs. Confirm deployed bindings,
monitoring, the tested prior build and approval for the exact destination
before adoption. Synthetic evidence grants no live access.
