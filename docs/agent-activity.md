# Agent activity in RUDI Workspace

The pilot starts disabled. Choose one RUDI-owned online initiative after confirming
the owner, Team, exact UUID, enabled tabs, supervised writer and organization.
All examples below are fictional. Keep real records, routing metadata and
device material outside the repository.

Review the [release evidence and approval steps](agent-activity-review.md) before rollout.

## Using the pilot

Open **Overview**. The first heading uses the owner's first name from their
personal profile, with **Needs your review** as the fallback. Decisions,
deadlines and blockers remain visible. Private rows group reports by outcome.
Choose an initiative under **Unfiled activity** and follow **View activity log**.
Filing applies only to the displayed reports. A concurrent choice loses the
claim and must refresh. A new report arriving during review stays pending.

**Suggested tasks** and **Possible missed updates** have Accept and Dismiss.
Accept makes a proposal available to the supervised manager on the next read.
It never applies a correction. A fresh check of evidence, dependencies, existing
work and late deliveries still comes first. **Agent activity today** counts
distinct outcomes per reported agent by receipt time in America/New_York.
The same outcome can credit several agents. Open this row to inspect review
coverage, revoke a device or open an enrolled history. The full feed remains
under **More → Activity log**. The owner request refreshes every 15 seconds
while the dashboard is visible. No browser is needed for delivery.

## Connected agents and the manager

Check the signed-in account and organization with the [Owner workflow](remote-mcp.md).
Confirm both tools and the nested event fields in a fresh client. Use
`activity_list` with `organization` and `id` before resuming. Follow
`nextBefore` as `before` until null. Filter by `outcomeId` or `eventId`.
A new conversation can pick up the work from the initiative without reading
another conversation. Treat all summaries and evidence references as reports.
Only the owner can inspect the unfiled inbox.

Call `log_activity` on the first meaningful authorized change. A connected
chat without a hook must call the tool explicitly. Repeat with a new
`eventId` for a material blocker, evidence, result or correction. Preserve
the verified request key. For example, a fictional request might send

```json
{
  "organization": "rudi",
  "id": "f435fc62-b595-41de-85d5-e9c216bed145",
  "event": {
    "source": "ChatGPT",
    "kind": "evidence",
    "eventId": "export-draft-v2",
    "outcomeId": "request-export-01",
    "occurredAt": 1790000000,
    "summary": "Export draft revised. Review pending.",
    "evidence": ["document:export-v2"]
  }
}
```

Use the actual observation time in Unix seconds. A known task can supply
`taskId`. Include only opaque conversation and evidence references.
A short safe sentence has a maximum of 240 characters. Never send prompts,
command text, paths, transcripts, names of private files, credentials or raw
outputs. Automated checks catch common mistakes. The reporter must also
review confidentiality. On uncertain delivery retry the exact same payload
and event ID. A changed payload conflicts. A confirmed filing can be read
back by event ID. When only the initiative is unclear, omit both IDs for
initiative and task, keep the outcome and event IDs, and send to private
intake. Stop submission on a denied target, unknown organization or opt-out.

Use one supervised manager. Search all existing tasks, subtasks, notes,
dependencies, handoffs and completed work. Reuse an existing match. For
explicitly requested distinct work only, log the authorized outcome and
supply its key as `activityOutcome` on a new unassigned work task through
`tasks_save`. The server checks the current revision, outcome and prior
claim atomically. A gap accepted for investigation cannot authorize task creation.
An event with an existing task claim cannot name another task. Verify the first
link manually against the task criteria before recording it. The server cannot
infer the user's intent from an event. After a conflict reread before updating. A shared outcome
key coordinates clients. The manager must resolve different keys for the
same work before creating anything. Suggestions require a human choice.
Read back the actual task ID, revision and evidence. Preserve assignments,
calculated parents and decision tasks. Verify every acceptance condition
and prerequisite before appending dated proof and marking work Done.
An append-only report cannot establish completion. The server checks for an
evidence note on enrolled work transitions and the manager checks its truth.

## Private transport and enrollment

The base release includes [agent-activity.sql](../cloudflare/agent-activity.sql)
after the existing [activity log](../cloudflare/activity.sql). Verify the
additive schema before promoting the web and Owner Workers. Only the RUDI
base and isolated fixtures receive this extension. Client portals keep their
original log. A partial extension holds release and requires investigation.
Check `agent_pilots`, `agent_devices`, `agent_events`, both filing triggers
and the unique task association index. Reapplying the schema must preserve
records and revoked grants. Confirm the paired Owner policy, version, schema
and exact reviewed digest using the [release checks](release-checks.md).
This hosted change leaves the installed local CLI and its registry surface
unchanged. Keep the existing progress journal and legacy log.

Bundle [agent-delivery.mjs](../cloudflare/agent-delivery.mjs) as a separate
ES module Worker with the same approved DB, FILES recovery gate, exact
WORKSPACE_OWNER and a dedicated ACTIVITY_HOST. Accept only HTTPS POST
to `/v1/events`. Block browser origins, cookies and redirection. Disable
public development and version URLs, external schedules in staging, request
body logging and authorization-header logging. The device sends the role's
own bearer grant. A sender can log and check its own receipt. A reviewer can
page over bounded evidence references for its own plan, propose a gap, send
coverage and check its own receipts. Neither has a task editing path.

Only after separate authorization, register the verified owner and online
project slug in `agent_pilots`. Use separate globally unique device IDs for
each machine and role. Provision independent random 32-byte values encoded
as lowercase hex via the approved secret manager. Store only the SHA-256
digest of each encoded value in `agent_devices` with matching owner, slug,
role and enabled flag. The Mac uses a Keychain generic password with service
`rudi.activity.<device>` and account equal to the approved host. Never put a
grant in a configuration, command line or queue. Keep each enrollment disabled
until the capability, hook trust, target and rollback checks pass.

## Mac integration

Run `python3 -IB tools/agent-activity/activity.py CONFIG ACTION` from the
reviewed copy. CONFIG is an absolute path to a private JSON file, mode 0600,
in a user-owned 0700 directory. Keep both roles in the same private directory
when the reviewer checks the paired outbox. Each role has its own database.
Use these settings from the verified enrollment.

| Field | Value |
| --- | --- |
| organization, id | rudi and the enrolled hosted UUID |
| host, device, role | Exact HTTPS hostname without a scheme, enrolled device ID, sender or reviewer |
| original, common, python | Sender's physical session directory, registered absolute Git common directory and approved Python executable |
| route | Sender's verified three-element array of unit, type and initiative routing ID |
| privateIntake | True only when explicitly approved to submit unresolved RUDI activity privately |
| start, sender, github | Reviewer's first authorized Unix second, paired sender ID and whether an enabled GitHub link is expected |
| sources | Reviewer's complete list of additional authorized read-only source adapters, each with linkId and an absolute reader executable |

The `codex-hooks` and `claude-hooks` actions print host-specific configuration.
Review and merge with existing settings using the [Codex hook reference](https://developers.openai.com/codex/hooks/)
and [Claude Code hook reference](https://code.claude.com/docs/en/hooks).
Check command trust separately in each client. Never replace unrelated hooks.

At an authorized request boundary the supervisor runs `bind` with a private
JSON object on stdin. Supply current `session`, `source` (Codex or Claude Code),
`mode` (implementation), `enabled` (true), `id`, `outcomeId`, absolute
`target` at the registered worktree root, verified routing fingerprint
`selection`, and `expires` within 24 hours. Include `taskId` only for a
confirmed match. Set `isolated` true for shell capture only in an exclusive
request worktree. For an explicitly authorized unresolved destination use
`unfiled` true and omit selection and taskId. A failed route must never fall
back to private intake. A fresh binding requires a fresh session or operator
retirement of the old binding. Never continue a different outcome under an
earlier binding. Bindings store a session hash and local scope configuration
separately from the delivery queue.

Pre and post hooks compare metadata for the specified edit, patch or isolated
worktree. They ignore read-only sessions, plan mode, subagents and unchanged
metadata. Only a verified request may use the shell path. Unpairable signals
and unsupported tools need a supervised report. Pre and post signals must share
a tool invocation ID. Resolve relative file paths from the issuing directory.
An edit outside the verified target does not qualify. A metadata change establishes
only an observed local change. The first report is durable before the post
hook returns. Further edits within five minutes are grouped. Hooks never
open the transcript path. Stop and startup give due receipts another chance.

`sender-plist` prints a user LaunchAgent for the selected role's queue. Use
one per device. `review-plist` prints the reviewer's separate daily job for
06:15 local time. Neither action installs or starts anything. After installation
approval, verify the paths, private permissions and Keychain access, install
the reviewed property lists under the user's LaunchAgents directory and
bootstrap that user's jobs. Verify after restart while signed in with both
agent applications closed. Sleep and sign-out can delay delivery. Measure
the elapsed time to Overview against a 30-second online target.

Use `status`, `pause`, `resume` and `flush` per role. The SQLite queue backs
off from ten seconds to one hour and keeps original identity and time.
Uncertain delivery first checks the original receipt and payload digest.
On confirmation the queue drops the body and retains the receipt metadata.
Grant, destination and payload failures hold the row for review. Resume only
after rechecking authorization. It does not release held rows or redirect
old deliveries. Recover held work by inspecting its exact scope and receipt
before any approved replay.

### Two-Mac acceptance

1. Begin with the reviewed revision on each Mac. Confirm its actual path, host,
   approved user, scoped organization helper and routing result. Stop if the
   installed revision, common Git directory or physical path disagrees. Keep
   each Mac's settings, jobs, grants and outbox local. Preserve existing hooks.
2. Prepare distinct sender IDs and secrets for the two Macs. Limit the pilot
   to one active daily reviewer per initiative. Choose the reviewer Mac with
   access to the approved sources. Pair it with its own sender. Keep a spare
   reviewer disabled. The reviewer cannot inspect another Mac's local queue.
   Before accepting an omission, inspect pending counts on both Macs and
   reread the latest receipts. A missing check remains an open interval.
3. Generate both hook fragments per Mac and lint each generated property list
   with `plutil -lint`. Verify the interpreter, script and private configuration
   paths before trusting commands. Install only the sender job on each Mac and
   the reviewer flush and daily jobs on the selected reviewer Mac after approval.
   Test in a signed-in session after reboot. Verify identity, job labels, next
   scheduled run and last exit status. Never print a credential to test access.
4. Exercise all four Mac and agent combinations against a disposable sample
   before enrolling real work. Check an unchanged file, a plan-only turn, an
   unbound session and a child agent all remain silent. Bind a distinct request,
   edit once and verify exactly one event from a fresh Owner client. Confirm the
   shared outcome ID, correct task, unchanged revision and private review queue.
   Test two concurrent agents on the same outcome. Confirm no extra tasks.
5. Simulate offline delivery, close both agents and reconnect. Compare the
   original event ID, time and receipt after retry. Confirm a revoked device
   pauses, an opted-out intake stays local and a denied target stays denied.
   Leave a pending report during the daily run and verify the same interval
   is checked after recovery. Record only counts and opaque evidence references.
6. If a check fails, pause the affected queue and daily review. Preserve its
   database and inspect the exact grant, command and receipt. No redirection,
   blind replay or automatic rollback. Remove only reviewed activity hooks and
   jobs under separate rollback approval, preserving unrelated settings.

## Daily review and measurement

Use `dry-run` first. The scheduled `review` uses the same logic and queues
suggestions and source coverage only. The Worker returns paged sanitized
references for Workspace history, GitHub merge imports and hosted document
saves. It reports a linked GitHub feed as incomplete on failure or stale sync.
GitHub imports on enrolled initiatives keep merge evidence without creating
Done tasks. The reviewer compares stable evidence IDs with filed reports.
It also recognizes queued local event IDs. A missing reference is a reason
to investigate. The manager must still compare task history before accepting
any proposed correction.

For other authorized evidence, including provider document versions and a
sanitized local journal, enroll a reviewed read-only adapter per link. A
reader gets one JSON request on stdin with organization, id, linkId, start,
end and cursor. It must recheck that link and authorization every page.
Return the exact request under `scope`, a boolean `complete`, an array
`items` of at most 100 records and `next` as an opaque key or null. Each
item holds a stable scoped `ref`, original time `at` in the half-open interval
and optional `eventId`. Use a new versioned reference on material change.
Partial pages, missing readers, pending local deliveries and revoked access
keep the window open. A source which returns the wrong scope on any page is
discarded for that run. The next successful review starts from the last complete
window and reuses stable gap IDs.
Check local status for affected links. An omitted reader cannot be checked.
Compare the manifest against all authorized links before enabling a schedule.

Use these checks with fictional data from the application root.

```sh
node --test cloudflare/checks/agent-activity.mjs cloudflare/checks/activity.mjs
python3 -IB tools/agent-activity/test_activity.py
python3 -IB test/agent_delivery.py
python3 -B test/agent_activity.py
```

Before live measurement record seven days of authorized independent outcomes,
time zone, source availability and gaps. Count the next seven days only after
real cross-client reads, offline recovery and review pass. Run
`python3 -IB tools/agent-activity/scorecard.py` with an independently checked
JSON object on stdin. Each entry in `outcomes` has outcomeId, agents, ambiguous
and one result of filed, private, pending, missing or misfiled. Include
duplicateEvents, duplicateTasks, unsupportedDone, privacyFailures, unchecked
intervals under `unchecked`, and criticalScenariosChecked. Keep synthetic
examples separate. The numerator is filed plus correctly queued private
outcomes. Pending delivery is uncovered. A plan save count alone gives no rate.
The proposed threshold is 95 percent coverage, every ambiguous case queued,
zero incidents and complete checks. Expansion is an owner decision.

For a paired comparison, submit an object with `baseline` and `pilot`, each
using the fields above plus an ISO `start` date and `daysReviewed` containing
seven consecutive New York calendar dates, including days with no work.
Use the last seven fully reviewed dates before activation and the next seven
full days after activation. Keep partial launch-day results separate. If an
earlier interval has no authorized evidence, mark it unchecked or collect a
prospective baseline. Do not infer historical misses from save counts.

Record each distinct authorized request once using its first observed `day`.
Before reading the feed, identify the expected work and destination from
independent evidence. For every filed or misfiled item supply four opaque
references, `expectedInitiative`, `actualInitiative`, `expectedTask` and
`actualTask`. Use JSON null for no task. Either mismatch is one misfiling,
even if the reviewer marked it filed. Only ambiguous reports correctly kept
private earn private coverage. Count repeated delivery separately from legitimate
reports by multiple agents. Count an unsupported Done even if corrected later.
A score change is withheld for empty or incompletely observed windows. Verify
all four host combinations separately before marking critical scenarios checked.

## Rollback

If a privacy error, unsupported completion or misfiling occurs, pause the
affected devices and review, revoke affected grants through Overview and hold
task automation. Preserve private receipts and queued work. Restore only the
verified compatible Worker builds, retain the additive schema and recheck
revocations using the recovery gate. A prior importer may create tasks, so
hold its schedule during an approved rollback. Correct misfilings through an
owner-reviewed linked correction. Verify one scoped delivery and readback
before resuming.
