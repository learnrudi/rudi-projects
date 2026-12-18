## Projects, campaigns and agent tools

Choose **New project** or **New campaign** on the start screen. Overview tracks the brief, next available task and progress. In Team, add a human first, then add an agent with a supervisor. Expand any member and choose Add task. Profile fields are instructions for a host, not credentials or access grants. The host decides what to run. This application never invokes a model or sends outreach.

### Shared editing

On macOS, open **Shared Projects.command** beside the starter. Use a unique lowercase ID such as hiring-pilot. A new ID opens a blank plan. Reusing an ID opens that saved plan. Close the terminal with Control-C after saving. The editor binds to loopback only. Keep the URL private. Reload after CLI or agent changes. If a revision conflict occurs, save a copy before refreshing and reapply the intended edits.

Choose the intended private plan folder with RUDI_PROJECTS_DIR or the --dir option. On macOS the launcher can prompt for a folder. The MCP host must supply this setting explicitly. Keep separate folders for unrelated clients. Each plan is an ID.rudi.json file. The editor never imports other files automatically.

### CLI

From the source folder use Node 24. Run the CLI from this checkout. For an isolated trial:

```sh
export RUDI_PROJECTS_DIR="$(mktemp -d)"
node scripts/projects.mjs create '{"id":"pilot","name":"Pilot","type":"campaign","month":"2027-01"}'
node scripts/projects.mjs read '{"id":"pilot"}'
node scripts/projects.mjs serve pilot
```

Pass the latest revision from read to each edit. For example, member takes id, revision and member (name, type and optional role, skills, connectors, context, permissions and supervisor). Pass previous to update a member by name. Task takes id, revision and task (name, start, optional end, assignee and needs). Include task.id to patch rather than create. Inbox takes id and name. Provide JSON as one argument or on stdin. Use mcp for stdio transport with the same directory. Use the central RUDI router for agent registration.

### Offline copies

Standalone HTML remains browser-local. Choose **More → Export JSON** and place the new file in the configured folder under its exact exported ID to share an offline plan. Do not replace an existing plan. **More → Save copy** creates a standalone HTML snapshot. The shared server only accepts its current revision. A leftover .lock after a crash blocks writing until checked by the operator.


## Working with records

Campaigns have Prospects, Sequences, Pipeline and Analytics. Projects have Deliverables and Analytics. These records live in the shared plan and in its standalone snapshots. The campaign's source workbook stays unchanged. A draft does not count as outreach. Pipeline totals show current stages per contact, not historical conversions or CRM activity.

The CLI uses the same operations as MCP. Prefix the names below with projects_ for MCP. In the examples rudi-projects requires --dir or RUDI_PROJECTS_DIR pointing to the authorized plan folder.

- prospects accepts query, wave, stage or recordId. prospect creates with a prospect object containing name and company. Pass prospect.id to edit. Add optional role, profile, opening, jobUrl, email, priority (string), owner, tools, notes and wave.
- sequences accepts query, prospectId or recordId. sequence takes a sequence object with name, optional prospectId and at least one of connection, followup or email. Subject and notes are optional. Leave prospectId empty for a reusable draft.
- pipeline lists contacts and counts by current stage. move takes prospectId and stage. Optional followUp (YYYY-MM-DD) and nextAction fields record a reminder. Changes append a timestamped stage transition. Do not contact is a suppression label. No messages are sent.
- deliverables lists project outputs. deliverable takes an object with name and optional owner, due date (due), status, criteria, link and notes. Supply deliverable.id for edits.
- analytics calculates current contact or deliverable counts and task statuses.

Every operation takes the plan id. Reads use numeric offset and limit (default 10, maximum 50) for record lists. All writes need the current revision from the latest read or successful edit. Read returns the brief, team and tasks plus record counts. Use the paginated tools for individual records. Reload an open editor after an external edit.
