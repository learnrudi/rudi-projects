# Activity pilot release review

This is a local candidate for independent review. Enrollment is disabled.
Release Review owns shared staging and production. The owner has asked to
retain the current trusted digest while review is pending.

## Proposed PR

**Capture initiative activity independently of task edits**

The web app adds a private inbox to Overview and keeps filed events in the
existing log. The Owner connector exposes two activity tools. The separate
delivery Worker accepts narrowly scoped device reports and review queries.
Codex and Claude Code can queue a first change locally and recover a lost
response. Non-hook clients must call the Owner tool explicitly.

The base schema adds three tables, two filing triggers and three indexes.
An old base can upgrade without changing a plan revision. Partial or altered
definitions hold release. No client portal receives the extension. An enrolled
GitHub import keeps its merge receipt without creating a completed task.
Existing unenrolled imports keep their behavior.

## Verify the exact Owner candidate

The earlier 0.9.52 measurements below are historical. The 0.9.57 candidate integrates the 0.9.54 Owner changes from main, version history and automatic checkpoints and requires a fresh review and explicit approval before changing any trusted build.

The original review used Git revision
`16ce1fd47c0a1183ae58a6c8f4dba9e2d0346d56` plus the activity changes.
The digest is SHA-256 of the final stamped UTF-8 module, including its
diagnostic build marker. A Git revision or the short diagnostic marker alone
does not identify this bundle.

| Build | SHA-256 |
| --- | --- |
| Reviewed Owner 0.9.51 | `f3abf82d6f7120f5eab8ad164def521b74bc625b5ef534e9f8505b6134a60c6a` |
| Blocked first review | `19069591036dc36e5287c29cbd6f6ce7ce622bc89d69d4e706676bce2ebbaf7b` |
| Revised Owner 0.9.52 for fresh review | `07b2bb3e0998c3677d2291d2b7f0107220a00fab993dac68910d1349c32b7dd3` |

The revised candidate is 936,703 bytes from 273 inputs with diagnostic marker
`de8326123d9c03971833`. The earlier 936,261-byte candidate is blocked.
Rebuild after any source or dependency change. Neither the previous independent
measurement nor a passing local test grants approval for this new digest.

Seven changed inputs reach the Owner bundle. Paths below are relative to
`cloudflare/`.

| Input | What to review |
| --- | --- |
| `remote-mcp/owner.mjs` | Version, registration and instructions for supervised reporting |
| `remote-mcp/agent-tools.mjs` | Strict event schema, bounded reads and `log_activity` plus `activity_list` |
| `remote-mcp/owner-schema.mjs` | Tool field discovery, including nested event fields |
| `remote-mcp/owner-organizations.mjs` | RUDI-only routing, verified owner identity and excluded portals |
| `remote-mcp/owner-changes.mjs` | Optional `tasks_save.activityOutcome` request key |
| `remote-mcp/owner-store.mjs` | One atomic task claim, matching preview, evidence on completion and rejection of reviewer gaps as new work |
| `agent-store.mjs` | Live enrollment, membership, deduplication, receipt visibility and rejection of a conflicting task ID |

The local CLI contract remains at 68 tools. Owner discovery increases from
56 to 58 tools, with 36 reads or previews and 22 writes. Evidence remains
an unverified report until the supervisor checks the actual artifact and
acceptance criteria. Human intent cannot be established from an outcome key.

### Changes since the blocked review

Two runtime files changed. In `remote-mcp/owner-store.mjs` an outcome claim
requires a current RUDI organization account and enabled pilot, in addition to
the existing project access and identity checks. Preview, existing-claim lookup,
request replay and the conditional update check the same grant. A retry can
still return its original task after a revision change while access remains
valid. Editing a task on an active pilot also requires a current account.

In `agent-store.mjs` a suggestion retry must have the same task reference,
including absence of a task. A named task must exist in the selected initiative
and respect any prior outcome claim. A missing or removed task cannot receive
another suggestion's receipt. Valid retries of accepted or dismissed suggestions
remain idempotent.

Run `node --test cloudflare/checks/agent-activity.mjs`. The synthetic cases
exercise account suspension, removal, revoked enrollment, changes immediately
before the write batch, retry after restoration and different task identities.
Check the unchanged revision, document and receipt count on denial. This change
does not establish the access policy or deployed exposure of unbound workflows.
The independent reviewer owns that assessment.

### Independent reproduction

Use Node 24 and locked Worker dependencies. Run this in the clean accepted
tree and in the proposed tree with all new files included. Review the full
diff and untracked paths. Run the following from each repository root.

```sh
git status --short --untracked-files=all
node --input-type=module <<'JS'
import {createHash} from "node:crypto";
import {bundleMcp} from "./cloudflare/remote-mcp/bundle.mjs";
import {reviewedBuild} from "./cloudflare/remote-mcp/owner-release.mjs";
const first=await bundleMcp("owner");
if(first!==await bundleMcp("owner"))throw Error("Build changed");
console.log({reviewedBuild, bytes:Buffer.byteLength(first),
  candidate:createHash("sha256").update(first,"utf8").digest("hex")});
JS
node --test cloudflare/checks/remote-mcp-release.mjs
```

All four release checks passed on the unchanged base. On the candidate,
`releaseOwner` stops at the digest comparison before any simulated update,
binding drift check, failed-promotion restore or identity migration. These
paths remain unverified on this candidate. Do not change the expected errors,
skip a test, or trust a computed digest automatically.

## Coordination with Customer Operations

At the shared base above, the pending Customer Operations work and activity
changes both touch `cloudflare/worker.mjs`, `docs/release-checks.md` and
`docs/remote-mcp.md`. A read-only three-way comparison found no conflicting
lines. Customer Operations also changes the trusted Owner build in its own
checkout. Keep the candidates separate. If the release order or either source
tree changes, review the combined code, regenerate the Owner digest, check the
actual retained deployment and repeat the gates. Do not carry either feature's
approval into a combined release.

## Evidence and remaining decisions

- Local checks passed for 227 app tests, 158 synthetic review cases, 13 Python
  transport and pilot tests, the two-device end-to-end test and the desktop
  and touch inbox journeys. The synthetic cases overlap the Worker suite.
  All 11 focused activity cases passed. Of 530 Worker tests, 526 passed.
  The four failures all stopped at the unreviewed Owner digest check.
- The independent reviewer should inspect the seven inputs and the broader
  web, database, recovery and delivery diff. Reproduce the digest and verify
  the retained version and rollback bindings with the release operator.
  The synthetic review is separate from that decision.
- Only after independent review and explicit approval for this exact digest
  change the single `reviewedBuild` value. Leave retained versions, prior
  digests, deployment destinations, authentication and recovery guards intact.
  Run the four checks, full Worker suite and build again. Any code drift
  requires a fresh comparison. A passing build alone grants no release rights.
- With separate Git approval, include all new sources and tests, check CI
  and request PR review. Coordinate merges with Release Review. Recheck
  the current base and both Mac revisions before scheduling a shared release.
- With staging approval, rehearse the additive migration using isolated
  sample data. Verify empty enrollment, access snapshots, a rejected partial
  upgrade, unchanged portal schemas, device revocation across restore and
  private inbox isolation. Verify the actual staged revision. Leave real
  grants and schedules off.
- With production approval, check the current deployment and retained
  rollback target, base access, recovery evidence and rollout order. Apply
  only the reviewed base schema and release. Verify the Owner connector
  and separate delivery service under their own approved release steps.
  Recheck all existing integrations and permissions. Stop on drift.
- Installation, grants and pilot activation each need separate authorization.
  Follow the [two-Mac acceptance steps](agent-activity.md#two-mac-acceptance)
  and [seven-day measurement plan](agent-activity.md#daily-review-and-measurement).
  Stop on a privacy error, incorrect attribution, duplicate task or unsupported
  completion. Preserve evidence and follow the [rollback procedure](agent-activity.md#rollback).
