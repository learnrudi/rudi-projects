# Independent security review of RUDI Workspace

Use this brief to scope the review before introducing real customer data.
The local suite records what the engineering team has checked. An independent
reviewer must decide how to verify each control and document the limits of
their assessment. The owner selects someone independent of the implementation
and its tests and approves contact, spending and access separately.

## Run the synthetic baseline

Use an isolated checkout of the agreed commit with Git, Node 24 and a
local filesystem. Keep account configuration, customer files, credentials
and real recovery inputs out of the checkout. From the repository root run

```sh
npm ci --prefix cloudflare --ignore-scripts --no-audit --no-fund
node cloudflare/review-baseline.mjs
```

The install uses the locked packages. The runner takes no arguments. It
uses disposable Miniflare stores, test sign-ins and temporary files. It
requires local loopback for Worker tests. It never needs a live tenant.
The five Workers build in memory. The check does not deploy them.

Keep the JSON report private. It contains the Git revision, working tree
state, platform, Node version, SHA-256 hashes of the five bundles, a combined
hash of the runner, lockfile and selected suites, and counts per file.
A modified checkout is useful for development. Repeat on a clean checkout
before attributing results to a commit. A changed build or an invalid summary
stops the command. A missing, empty, skipped, cancelled, pending or failing
suite leaves the baseline incomplete and exits nonzero. The macOS ACL check
needs a Mac. Rerun an affected suite with `node --test cloudflare/checks/NAME.mjs`
in the isolated checkout. Keep raw logs out of the report.

## Review scope

The names below match the report. Follow the [architecture](architecture.md)
and compare expected and observed behavior. Record a gap when a control
cannot be assessed.

| Area | Evidence to check |
| --- | --- |
| isolation | Identical initiative IDs and retries resolve in the selected organization only. D1 rows and R2 bytes stay separate. |
| signIn | The correct audience and active membership are required. Removing a grant ends access for an existing session. |
| tabSaves | The current role, tabs and revision govern a write. Losing edit permission prevents a stale save. Hidden fields survive an allowed edit. |
| guests | Invitations expire. A guest only sees the selected project, tabs and files. Replacing a grant retires the old invitation. |
| files | Shared links return only approved bytes. Revocation, expiry, a changed owner or mismatched digest stops a download. |
| mcpGrants | Compare Read MCP, Owner MCP and portal writes. Check explicit organization selection, current grants and replay after withdrawal. |
| redaction | Check activity history and failure events separately. Keep private inputs, raw errors, credentials and file contents out of diagnostics. |
| operations | Distinguish separately enrolled owner workspaces from portal writers. Verify retry keys, run history, result bytes, revocation and human decisions. Confirm the permitted browser and MCP roles separately. |
| recovery | Check [custody](recovery-custody.md), interrupted upgrades, restored hashes, withdrawn grants and an unchanged peer. Real custody requires its own approval. |

## Independent findings and retest

Record the reviewer, date, scope, exact commit, bundle hashes, environment,
areas covered and exclusions. For each finding include an ID, severity,
affected control, observed impact, minimal synthetic evidence, owner,
correction revision, independent retest outcome and date. Keep sensitive
details in the authorized private review record. Track unresolved items
and the owner's risk decision separately.

Deployed Access policies, Worker bindings, storage configuration, logging
and retention remain unverified until a separately authorized review of
the exact deployment. Compare deployed build identities with the reviewed
ones. Recheck affected controls after changes. Resolve and independently
retest critical and high findings before introducing real customer data.
Return residual risks to the owner. Staging, release and pilot decisions
remain separate.
