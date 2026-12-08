# Cloud authentication and D1: deployment preparation

The current main app remains on the local Python account store. The cloud API implementation is in `worker-proof/src/cloud.mjs` and has been exercised against local workerd/D1 with synthetic data. There is no live deployment from this work.

Implemented: first-party registration, pending approval, administrator listing/approval/rejection/disable, CSRF-protected HttpOnly sessions, eight-hour expiry, password change/session revocation, database-backed rate limits, access-change audit records, and owner-scoped job metadata create/list/read. Passwords may be any non-empty value up to 128 characters, per the product requirement. Admin status is never selectable during registration. Public bootstrap endpoints do not exist. Server-only checks protect all administrator routes.

Files and workbook binaries are **not** uploaded by the job endpoints. There are no job update/delete/file APIs yet, and the main frontend is not connected to these cloud metadata endpoints. This does not replace the original health-only deployed Worker until explicitly deployed later.

## Hosting decision before enabling sign-in

Cloudflare documents 10 ms CPU per request on Workers Free. Secure password hashing can exceed that budget. The Worker uses Node scrypt N=32768/r=8/p=3 (32 MiB working memory), an OWASP alternative, to fit more comfortably than the local Python 128 MiB variant within the Worker memory budget. Local workerd success is **not** proof of Free CPU compliance. Do not weaken password hashing to fit Free. Test deployed CPU on a suitable plan before enabling cloud sign-in. This task has not enabled billing or a paid plan.

`AUTH_WRITES_ENABLED` defaults to `false` in `wrangler.cloud.jsonc`. Registration, login and password change return 503 while disabled. There is no public password benchmark endpoint. Deploying the prepared file without deliberate origin and hosting settings will not enable account registration. `workers_dev` and previews are disabled by default.

## Reproduce local tests

From `worker-proof`:

```powershell
node node_modules/wrangler/bin/wrangler.js d1 execute sgl-pick-test --local --config wrangler.cloud.jsonc --file schema.sql
node node_modules/wrangler/bin/wrangler.js d1 execute sgl-pick-test --local --config wrangler.cloud.jsonc --file cloud-schema.sql
node node_modules/wrangler/bin/wrangler.js dev --local --config wrangler.cloud.jsonc --ip 127.0.0.1 --port 18789 --var AUTH_WRITES_ENABLED:true
```

In another terminal in that directory run `node test/cloud-integration.mjs`. The script is hardcoded to localhost, seeds disposable synthetic admin data in local D1, then tests the API with synthetic operators/jobs. Never change it to point at production.

## Later remote setup

1. Decide the password-hashing hosting plan and final frontend hostname. Keep all frontend API calls on the **same origin** through a proxy; do not point the cookie frontend at a different workers.dev domain. Set `APP_ORIGIN` to the exact frontend HTTPS origin. This API deliberately has no cross-origin credential CORS allowance.
2. Apply `schema.sql` and `cloud-schema.sql` to the chosen test D1 database. These are additive, not destructive migrations. Back up any existing database first. Do not run synthetic local test seed files remotely.
3. From the workspace root run `.venv/Scripts/python.exe worker-proof/create_cloud_admin.py`. Enter cloud admin credentials privately. The generated `worker-proof/private/cloud-admin.sql` contains a salted hash, not plaintext. Execute it on the intended test D1 database. It refuses to add an administrator if one already exists. Do not share or commit it.
4. Build/check the Worker before deploying it. Enable authentication writes only after deployed performance is verified. Connecting an account to Wrangler and deploying are separate steps; this repository has not done either.
5. Connect a staging frontend to the cloud API, repeat user approval checks, then add file storage and main-app browser processing before replacing the Python workbook path.

The existing local administrator is not silently copied to Cloudflare. The Python and cloud scrypt formats differ. A cloud administrator is seeded separately; account migration requires deliberate handling, not uploading the local SQLite file.

References: [Cloudflare limits](https://developers.cloudflare.com/workers/platform/limits/), [Worker node:crypto](https://developers.cloudflare.com/workers/runtime-apis/nodejs/crypto/), [OWASP password storage](https://cheatsheetseries.owasp.org/cheatsheets/Password_Storage_Cheat_Sheet.html).
