# Follow Codex progress in RUDI Workspace

Open **Overview → Organization → Codex activity** in the protected owner dashboard. The latest checkpoint for each of up to three tasks appears after the first delivery. Open **Show recent activity** for up to 30 entries or choose a row to open the task. An unmatched local task links to the initiative activity log. The dashboard checks every ten seconds while visible. A failed check clears the rows and shows a retry message.

An update describes an observed request, progress, review, scope change, blocker, result, tool activity or verified local save. A tool returning does not imply completion. Local work can continue when delivery is offline. Only an accepted receipt proves the owner feed received the event. Plan totals change only after a separately permitted edit.

## Owner setup

1. Use an approved working-directory integration. Verify the organization, exact directory or registered repository, initiative, work task, manager and supervisor. Link only authorized work. Skip questions, review-only sessions, tests alone and opt-outs. A directory name or similar title cannot establish the binding. Host instructions, enrollment, hook trust and private journals are managed separately.
2. In the base Workspace check the online plan number, immutable UUID, title and type against the approved pairing. Projects use `project`, Campaigns use `campaign` and Operations use `role`. The signed-in Workspace owner must have current owner membership and an approved per-plan `codex:` source. Use a reporting-only source with `allow_status=0`. This sender cannot issue grants, change tasks or create plans.
3. To use the optional foreground relay, install Python 3.10+, Playwright and its Chromium browser. Use the absolute path to the approved private connection directory on a Unix host. Start a dedicated relay for the selected connection. Example values below are fictitious.

```sh
python3 -IB tools/codex-progress/relay.py --connection "$CONNECTION" \
  --plan-id 42 --plan-uuid 12345678-1234-4234-8234-123456789abc \
  --type campaign --source codex:example
```

Enter the verified title locally and sign in yourself in the temporary browser. The relay checks the existing grant before opening a private socket. The separate browser session handles Access. Never give a hook an Access cookie, password, browser profile or session token. Close the browser or stop the relay to disconnect. Revoke the source to stop delivery at the Worker. The owner activity log retains past entries.

4. Preview the exact destination through the host integration, then explicitly enable the pair. If the grant is missing, the browser is signed out, the receipt is ambiguous or the identity differs, keep the event local. Retry the identical payload and ID after recovery. Never repurpose an old queue for a new destination. For Codex, [review each hook](https://developers.openai.com/codex/hooks/) separately. A configured hook may still be waiting for trust.

## Producer contract

`adapter.py` validates progress-only events independently of the host. Use a private per-connection outbox and an approved destination. In the relay directory, connect to `progress.sock`, send one UTF-8 JSON array of at most 2048 bytes, then shut down the write half of the socket. A pairing check sends `["task-manager/42", null]` and receives only the approved identity, title and source. Delivery sends `["codex-progress", checkpoint]` using the fields from `Destination.checkpoint`. The ID is 64 lowercase hex digits and must be stable across retries. Use observation time in Unix seconds. Check `accepted` and the returned `data.eventId` before acknowledging locally.

Keep summaries short and non-sensitive. Never include prompts, tool inputs, outputs, transcripts, personal details, credentials, paths or file contents. Screening catches common mistakes but cannot determine whether a statement is confidential. The relay rejects other routes, destinations and fields, including status changes. The Worker checks live ownership and source approval on every write. See the [operator guide](../../CLOUDFLARE.md#codex-progress).

## Verify with synthetic data

```sh
python3 -IB tools/codex-progress/test_adapter.py
node --test cloudflare/checks/codex-progress.mjs cloudflare/checks/manager.mjs
python3 -B test/codex_progress.py
```

The browser test exercises relay dispatch, the local Worker and the owner dashboard at four widths. It substitutes the sign-in transport and exercises separately authorized edits independently. Verify the actual signed-in connection, hook trust and a real receipt after deployment.
