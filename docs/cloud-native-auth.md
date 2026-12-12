# Cloud authentication and D1

The main React login and administrator interface now has a Python-free hosting path. See [Vercel + Cloudflare deployment](vercel-cloudflare-hosting.md) for the current setup, environment variables and commands.

`worker-proof/src/cloud.mjs` manages registration, pending approval, administrator approval/rejection/disable, CSRF-protected HttpOnly sessions, eight-hour expiry, password changes, session revocation, database-backed rate limits, access audit records and owner-scoped job metadata. The Worker calls a private Vercel Node function for scrypt hashing instead of spending the Workers Free CPU budget on hashing. Existing scrypt parameters remain N=32768/r=8/p=3. Empty passwords are rejected; non-empty passwords up to 128 characters are supported.

Both services require separate matching gateway and password-service secrets. The browser uses only its own Vercel origin; cookies are never moved into localStorage. There is no public administrator bootstrap endpoint. Seed a cloud administrator privately with `worker-proof/create_cloud_admin.py`. Local SQLite accounts are not silently uploaded or migrated.

The complete Node gateway -> private hashing function -> workerd -> D1 flow is tested locally by `node tests/cloud-hosting-integration.mjs`, with synthetic accounts only. `LOCAL_AUTH_TEST` must not be set in deployed environments; public requests using it are rejected. The older direct-Worker local test needs `--var LOCAL_AUTH_TEST:true` when starting its local Worker.

No live resource, deployment, billing setting or production account was changed by this implementation. `AUTH_WRITES_ENABLED` remains false in the deployment template until connection setup is complete. Live limits and hosting plan eligibility must still be checked.

Workbook binaries remain in account-scoped browser storage. Cloud job metadata endpoints do not provide cross-device file storage. Optional AI is disabled in this hosting path. Real job verification is deferred until hosting is complete.
