# Customer Operations result retention

**Owner decision · 1 January 2027.** The owner approved only the seven-day observation policy below. This decision authorizes no live inventory, implementation, scheduled job, deletion, change to recovery, deployment or customer activation. The current save and recovery paths leave unreferenced objects in place. Keep them private.

## Approved observation period

For a hosted Operations upload that can be proven **never committed**, start a seven-day observation period at the first complete, verified inventory that finds no reference. Recheck the same object at least seven full days later. A week gives an interrupted workflow and its retries time to finish while putting a date on review of private data. Time alone cannot establish safety. Require an explicit owner decision for the exact objects even after both checks.

## Proposed operating procedure

The storage operator should review new exceptions daily under a separately approved read-only procedure. When the second check is due, bring the count, bytes and oldest age to the owner. Escalate overdue or uncertain cases and set the next review date. Keep them private pending resolution. Escalate a conflicting customer retention requirement before enrollment.

| Situation | Treatment |
| --- | --- |
| A committed run version refers to the result or attachment | Protect it, including earlier versions, declined work and archived plans. A newer version or a lost grant does not free it. |
| A Library version was replaced or removed | Withdraw shared access immediately. Preserve private recovery for 30 days from the change, then require owner review for permanent deletion. This existing rule stays in force. |
| A run upload meets every check below | Present the exact candidate for owner review. Approval of this policy alone cannot authorize a deletion. |
| A reference, hold or ownership question remains | Exclude it and investigate. Never shorten a recovery or preservation obligation. |

Only consider the exact run result and attachment keys under `projects/<project>/runs/<run>/<digest>` in **one** verified customer bucket. Exclude Library keys, promotion copies, recovery archives, receipts, provider-owned links, embedded files and unknown paths. Link expiration never deletes stored content.

## How to establish a candidate

1. **Verify the destination.** Match the organization, dedicated host, browser and Owner MCP registrations, and the physical D1 database and R2 bucket. Stop on a mismatch, shared store, incomplete access or a recovery, migration, investigation or preservation hold. Never use another customer's store to fill a gap.
2. **Reconcile the full history.** Use complete, consistent snapshots of the exact bucket and database, including every page and every version of `operation_records`. Check both `steps[].digest` and `steps[].file.digest` by full key. [Recovery inventory](../cloudflare/recovery-files.mjs) shows how to collect committed references. It does not prove a key was never used. Check retained recovery points, outstanding uploads and retries, restore history and custody records separately. Missing history, an unexplained object, an incomplete scan or a changed snapshot blocks classification. Require positive evidence tying the object to a failed upload with no committed use.
3. **Check again.** Keep the first observation and the object's exact identity, version and size in a restricted review record. After seven days repeat the entire comparison. A new reference removes the candidate. A replacement, rewrite, changed destination or uncertain continuity invalidates the prior observation. Start over only after resolving the change.

## Conditions for any future removal

The owner must review a private, itemized dry run and separately approve the exact destination, object versions, operator and maintenance window. The release operator must be able to stop and drain every writer, including browser, MCP, retries and restores, and keep them stopped through verification. If exclusive control or an unchanged object cannot be demonstrated, defer removal.

Under that hold, recheck the approval, holds, full references and object identity immediately before each action. Any drift or ambiguous result stops the batch. Never delete on a write failure, by prefix, by age alone or through a bucket lifecycle rule. Recovery never performs cleanup.

Verify that only approved objects are absent and every protected reference still resolves with the expected digest. Confirm the peer is unaffected using synthetic controls or separately authorized evidence. Record the outcome, counts, bytes, time, reviewer, operator and opaque receipt in the private audit trail. Keep raw keys, filenames, content and identities out of alerts. On interruption, unexpected loss or failed verification, stop, preserve the evidence and escalate to the owner and Release Review. Reconcile before retry or reopening. A never-committed upload may have no restorable copy.

## Evidence before enabling cleanup

[The synthetic grant-change test](../cloudflare/checks/customer-operations.mjs) exercises a rejected publication followed by a fresh authorized retry. The same key changes from absent in the recovery inventory to required by a committed run. The peer bucket remains empty. This is why a list made just after failure is unsafe to reuse.

Before approving any cleanup implementation, demonstrate with disposable stores that an old result, an attachment, a retained recovery point, a hold, an incomplete page, a concurrent retry and a changed object each prevent removal. Include matching keys in two organizations, an interrupted batch and a verified, owner-approved synthetic candidate. Check unchanged protected bytes and peer state after each case. Production verification and customer activation require separate decisions.
