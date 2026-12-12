# Vercel + Cloudflare D1 hosting

This setup removes the **Python web server** from hosting. The Python Excel code runs in the browser through WebAssembly. Python is used only during the frontend build to package pure-Python libraries and optionally for the one-time administrator seed.

## Responsibilities

| Component | Work |
| --- | --- |
| Browser | Request and inventory matching, HighJump export, allocation review, final pick, QR and stickers |
| Vercel static frontend | Existing React interface, self-hosted browser runtime |
| Vercel Node functions | Same-origin API gateway and a private password hashing service |
| Cloudflare Worker | Login, registration, pending approval, administrator checks, sessions and CSRF |
| Cloudflare D1 | Accounts, salted password hashes, session digests, attempts and access audit |

The Worker does **not** run expensive password hashing in deployed requests. It calls the private Vercel function, which uses the existing scrypt N=32768/r=8/p=3 format. This keeps hashing strength while avoiding the Workers Free per-request CPU constraint. Deployed performance and plan eligibility still need verification; local testing is not a guarantee of free-tier capacity or availability.

The gateway and password service use **two different random server secrets**, at least 64 characters each. Both secrets are stored in Vercel and Worker settings, never in `VITE_*`, the browser, Git or workbook files. The Worker rejects requests without the gateway secret. Password hashing rejects calls without its separate secret. The browser sends requests only to the Vercel origin, so HttpOnly `__Host-sgl_session` cookies remain first-party; no cross-site cookie/CORS workaround is needed.

## Prepare the deployments

1. In Vercel, import `kaveeshkp/sgl-pick-automation`. Set **Root Directory to the repository root**, not `frontend`. The root `vercel.json` installs frontend dependencies, packages Excel libraries and builds with `VITE_CLOUD_MODE=true`. It deploys only static output and `api/*.js` Node functions. No Python HTTP service is deployed.
2. Obtain the stable HTTPS Vercel hostname. Keep `VITE_API_BASE_URL` empty. Use one exact production origin, without a trailing slash. Preview hostnames do not automatically gain authentication access.
3. Copy `worker-proof/wrangler.cloud.jsonc.example` to the ignored `worker-proof/wrangler.cloud.jsonc`. Enter the intended D1 database ID/name, `APP_ORIGIN` equal to that Vercel origin and `KDF_SERVICE_URL` equal to `https://YOUR-APP.vercel.app/api/internal/password`. Keep `AUTH_WRITES_ENABLED` as `false` until both deployments and secrets are configured. Do not copy the localhost test configuration.
4. Add these **Vercel server environment variables**, using the values in [cloud/.env.example](../cloud/.env.example) as a template:
   - `APP_ORIGIN`: exact stable frontend HTTPS origin.
   - `WORKER_API_URL`: the Worker HTTPS origin.
   - `GATEWAY_SECRET`: a random secret of at least 64 characters.
   - `KDF_SERVICE_SECRET`: a different random secret of at least 64 characters.
5. Add the same `GATEWAY_SECRET` and `KDF_SERVICE_SECRET` as **Cloudflare Worker secrets**. Keep `LOCAL_AUTH_TEST` absent in deployed settings. It is for localhost only and the Worker refuses public requests if it is enabled.

The existing local account database is not uploaded or migrated. Create a separate cloud administrator privately after applying the schema.

## Apply D1 schema and seed administrator

From `worker-proof`, after logging Wrangler into the intended personal/test account:

```powershell
node node_modules/wrangler/bin/wrangler.js d1 execute sgl-pick-test --remote --config wrangler.cloud.jsonc --file schema.sql
node node_modules/wrangler/bin/wrangler.js d1 execute sgl-pick-test --remote --config wrangler.cloud.jsonc --file cloud-schema.sql
```

Replace `sgl-pick-test` if you selected a different database. These schemas are additive and repeatable. Verify the target database before executing them. Never execute `tests` or `tmp` seed files remotely.

From the repository root, run:

```powershell
.venv/Scripts/python.exe worker-proof/create_cloud_admin.py
```

Enter email, name and password privately. Password typing is invisible. This writes a salted hash to the ignored `worker-proof/private/cloud-admin.sql`. From `worker-proof`, apply it to the selected database:

```powershell
node node_modules/wrangler/bin/wrangler.js d1 execute sgl-pick-test --remote --config wrangler.cloud.jsonc --file private/cloud-admin.sql
```

This initial seed refuses to replace an existing administrator. The user/operator list is managed through the normal admin section after sign-in.

## Deploy and connect

After settings are reviewed, deploy the Worker from `worker-proof`:

```powershell
node node_modules/wrangler/bin/wrangler.js deploy --config wrangler.cloud.jsonc
```

Redeploy Vercel after setting its environment variables. Set the Worker's `AUTH_WRITES_ENABLED` to the string `true` and deploy once both services are connected. Check `/api/health` on the **Vercel** site, then sign in, register a synthetic operator, approve it, sign out and sign back in. Direct Worker access is deliberately denied without the gateway secret.

Cloud mode hides Python processing and the experimental R2 switch. Optional AI endpoints are disabled in this hosting setup. Item Master, inventory, retained outbound files and recent job files stay in browser storage per account; this does not add cross-device/cloud workbook storage. Real job verification is intentionally deferred until hosting is complete.

## Automated checks

```powershell
node --test tests/cloud-hosting.test.mjs worker-proof/test/cloud-password.test.mjs
node tests/cloud-hosting-integration.mjs
```

The integration test uses only localhost on ports 18789/18790, disposable synthetic accounts and a separate local D1 database persisted under ignored `tmp/hosting-integration`. It exercises the actual Node gateway, private password service, workerd and D1 together. It cannot be pointed at production through an environment variable.

References: [Workers limits](https://developers.cloudflare.com/workers/platform/limits/), [Vercel Node functions](https://vercel.com/docs/functions/runtimes/node-js), [Vite on Vercel](https://vercel.com/docs/frameworks/frontend/vite). Hosting usage and plan terms must be checked for the intended company deployment.
