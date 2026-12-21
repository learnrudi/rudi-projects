# Private client projects on Cloudflare

The first live target is **Building RUDI Projects** in the RUDI account. The code permits only this pilot. The separate setup preview at `/launch` is a planning tool. It cannot deploy a Worker or grant access.

## Organization

Use `<company>-projects.learnrudi.com/projects/<slug>`. The RUDI pilot is `rudi-projects.learnrudi.com/projects/building-rudi-projects`. Reserve `/campaigns/<slug>` for a future campaign adapter. A role belongs to the signed-in identity and project membership. A URL cannot grant a role.

Each company gets one Worker, one [D1 database](https://developers.cloudflare.com/d1/) for SQLite data, one [private R2 bucket](https://developers.cloudflare.com/r2/buckets/public-buckets/) for document bytes and one [Access application](https://developers.cloudflare.com/api/zero-trust/access/applications/methods/create/) protecting the hostname. Other projects for that company can share the deployment with independent memberships, rows and file prefixes. Adding those projects is future work.

| Pilot resource | Purpose |
| --- | --- |
| `rudi-projects` | Worker serving the shared Projects editor |
| `rudi-projects-db` | Project snapshots, active flag, membership, revisions and edit log |
| `rudi-projects-files` | Private objects under `projects/building-rudi-projects/files/` |
| RUDI Projects pilot | Owner-only Access app on the dedicated hostname |

## Operator workflow

Use Node 24 and a signed-in Wrangler session. Confirm the intended RUDI account and operator before a live action. Wrangler supplies the owner email. The operator can supply a separate RUDI-scoped `PROJECTS_ACCESS_TOKEN` to the activation process for the Access endpoints only. It needs [Access Apps and Policies write](https://developers.cloudflare.com/cloudflare-one/access-controls/policies/policy-management/), organization read and identity provider read. An existing Zero Trust organization and login provider are required. Never put tokens in the project, repository, logs or a command argument.

From the repository root, install the isolated dependencies and verify the code.

```sh
npm ci --prefix cloudflare --ignore-scripts
npm test --prefix cloudflare
npm run build --prefix cloudflare
node cloudflare/activate.mjs --plan
```

- **Plan** checks the account, zone, Worker, routes, storage ownership and Access conflicts. It makes no changes. Recorded checkpoints alone do not prove current access.
- **Stage** with `node cloudflare/activate.mjs --stage` only for an authorized deployment. It creates isolated resources, validates private bucket settings, seeds the public example once, and uploads a Worker with no login audience or route. The project stays disabled. Staging refuses an active configuration.
- **Apply** with `node cloudflare/activate.mjs --apply` only for an authorized activation. It resumes from the same receipt. It checks the owner policy, app, issuer and login provider, verifies Worker bindings and disabled alternate URLs, and refuses conflicting DNS changes. It requires a redirect to the verified Access issuer before enabling the D1 record. Retry after DNS or certificate propagation. Confirm the signed-in owner can open the project, edit a test item, reload, and access a library file. Confirm a different identity and an anonymous browser cannot read the plan.
- **Recovery** uses the local, ignored `private/cloudflare-rudi.local.json` receipt. Keep it beside the checkout. It contains provider identifiers and an account/owner fingerprint. If a write result is uncertain, reconcile provider state before continuing. Existing resources without a matching checkpoint are never adopted automatically. No cleanup or deletion is automatic. A live Worker update or a new client needs its own review.

## Dashboard-managed Access

A Wrangler OAuth session can manage Workers, D1 and R2 while returning an empty Access list or refusing policy writes. An empty result cannot establish the absence of Access applications. Check the RUDI dashboard for exact, wildcard and overlapping destinations first. If the operator uses the dashboard for Access, verify the RUDI account and email against Wrangler, create the dedicated owner policy and app for the whole host, hide the launcher tile, and read back the email, single attached policy, session duration, provider, team domain and audience. Leave existing apps unchanged.

The initial RUDI pilot used this dashboard route. Its private receipt records the app and policy IDs. The Worker uses the app's audience and RUDI's verified team domain. CLI verification of those Access records still requires the extra Access scope. Once the site is live, use the read-only plan and the dashboard to inspect it. Do not stage again or recreate the app.

## Security and limits

The Worker [verifies the Access JWT](https://developers.cloudflare.com/cloudflare-one/access-controls/applications/http-apps/authorization-cookie/validating-json/) with Cloudflare's public signing keys, issuer, audience, subject and time bounds. It checks D1 membership and enabled state on every read and write. Saves require the same origin, JSON, the current revision and an active owner grant. The D1 write rechecks membership after object uploads and records the edit in the same transaction. A stale write returns a conflict. Save an offline copy before reloading.

Only the owner can open the whole editor. Agent assignments, contributor and viewer profiles remain planning data. They confer no sign-in or server access. The editor assembles allowed files into its full snapshot. Anyone receiving an exported editable copy gets all its contents. There is no public bucket or file endpoint.

The existing plan size limits apply. D1 metadata is capped at 1.8 MB and the request at 4.1 MB. File bytes use content-addressed R2 keys. Removing a document drops the current reference. Superseded or unreferenced objects remain private pending a retention policy. This pilot has no automatic deletion, campaign route, general client provisioning or live synchronization with RUDI Cloud.
