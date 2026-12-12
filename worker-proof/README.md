# SGL Cloudflare API

This folder contains the active Worker/D1 backend. The older isolated Excel prototype has been removed; Excel processing now lives in `frontend/src/excel`.

Follow [deployment instructions](../docs/vercel-cloudflare-hosting.md). Copy `wrangler.cloud.jsonc.example` to the ignored `wrangler.cloud.jsonc` and configure your own database, origins and server secrets. Do not deploy the localhost-only test configuration.

From the repository root:

```powershell
npm --prefix worker-proof ci
npm run test:cloud
npm run setup:admin
```

The integration check starts only localhost services, creates synthetic accounts in a separate local D1 database and tests the actual gateway, hashing, approval and session flow. The administrator command prepares an ignored SQL seed without updating a database. No paid plan or live deployment is enabled by these commands.
