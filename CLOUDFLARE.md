# Private client projects on Cloudflare

**Design proposal.** Run `node scripts/demo.mjs` and open the printed `/launch` preview. It runs locally and can export a planning summary. Nothing signs in, checks availability, spends money or provisions infrastructure.

## One client, several projects

For the first pilot, give each client a dedicated Worker, one [D1 database](https://developers.cloudflare.com/d1/) for SQLite data and one [private R2 bucket](https://developers.cloudflare.com/r2/buckets/public-buckets/) for files. Use a [custom domain](https://developers.cloudflare.com/workers/configuration/routing/custom-domains/) per client on a zone you control. For example, two projects could share `rudi.example.com` with separate paths `/projects/editor` and `/projects/launch`. A second client gets a separate hostname and separate storage. Confirm isolation, retention, region, cost and backup requirements before choosing this layout. Split a sensitive project into its own deployment when required.

Use the same connected editor and permission contract as RUDI Cloud. Build a Worker adapter for the host API, conditional writes, audit log and file downloads. The current Cloud package depends on its host and database. Port and test that contract before use. A standalone HTML file contains the complete plan, so it cannot enforce a user's permissions.

## Proposed activation

1. A signed-in operator selects an authorized client or creates one. Enter the project, branding, owner identity and access rules. Validate names and uniqueness. Bind immutable client and project IDs to a reviewed plan and a request ID. Resolve an existing client by verified account and resource IDs, never by display name.
2. On explicit approval, a separate provisioner creates or resumes the operation. For a new client, [create D1](https://developers.cloudflare.com/api/d1/methods/create/) and [create R2](https://developers.cloudflare.com/api/r2/buckets/methods/create/). Persist resource IDs at each step. Apply versioned migrations and bind only that client's resources to its Worker via [bindings](https://developers.cloudflare.com/workers/runtime-apis/bindings/). Keep provisioning credentials out of the browser and serving Worker. For another project, reuse the verified bindings, add a project row and reserve a new object prefix.
3. Protect the entire hostname with a [self-hosted Access application](https://developers.cloudflare.com/api/zero-trust/access/applications/methods/create/) and [explicit allow policy](https://developers.cloudflare.com/cloudflare-one/access-controls/policies/). Start with the verified owner. Require Access before exposing the route. Disable [workers.dev](https://developers.cloudflare.com/workers/configuration/routing/workers-dev/) and [version URLs](https://developers.cloudflare.com/workers/configuration/previews/). Keep R2 public access disabled.
4. The Worker must [validate each Access token](https://developers.cloudflare.com/cloudflare-one/access-controls/applications/http-apps/authorization-cookie/validating-json/) including signature, issuer, application audience and time bounds. Resolve the verified subject and client. Check active project membership, tab and operation on every read, write and download. A display name, an email in a plan or a browser preview grants nothing.
5. Store projects, memberships, tab grants, tasks, dependencies, comments, decisions and file metadata in D1. Include the project ID in keys, lookups and constraints. Serve files through the Worker using object keys derived from authorized project and file IDs. Check revisions on updates. Record the actor, action and outcome without logging credentials.
6. Test with synthetic data. Confirm the owner can edit, a contributor cannot change access, a viewer cannot write and a revoked member loses access. Deny an unassigned agent, an uninvited person and direct requests for another project's task or file. Repeat against a second client. Mark the project ready and return the URL only after checks pass.

## Default permissions

| Identity | Allowed scope |
| --- | --- |
| Owner | Manage the project, branding, tabs, membership and grants |
| Contributor | View approved tabs and write only in explicitly enabled areas |
| Viewer | Read approved tabs and documents only |
| Agent | No sign-in from an assignment. Require a separate scoped identity, supervisor and revocable grant for any future automation |

If any step fails, leave the project disabled, keep the checkpoints and return a clear reason. Retry using the same request ID. Keep other projects running. Disable a failed new route without deleting shared resources. Require separate approval for removal or rollback that discards data.
