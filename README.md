# SGL Pick Automation

Warehouse order preparation with a React/TypeScript interface and a Python/FastAPI backend. The main workflow prepares Sales Order HighJump workbooks, reconciles released-load allocations, and generates final picks with QR codes and unit stickers. Barcode and Month End validation/export are also included.

## Current status

- The supported application runs locally, with first-party login, administrator approval and local SQLite account/session storage.
- A Python-free hosting setup is prepared: Vercel serves the frontend and Node gateway/password hashing, while a Cloudflare Worker manages accounts and sessions in D1. See [deployment steps](docs/vercel-cloudflare-hosting.md). It has not been deployed by this change.
- Excel processing defaults to a browser Web Worker running the shared Python rules through Pyodide. Reviewed inventory and Item Master files and recent job outputs can be retained in browser storage per account.
- `worker-proof/` retains the isolated browser prototype and the Worker/D1 backend used by the prepared hosting path. The cloud connection is tested locally and is not deployed yet.
- No HighJump upload, load release or email delivery is automated. An operator performs those external steps.
- A GitHub push does not deploy this application. Production hosting, cloud file persistence and deployed authentication performance remain unfinished.

## Browser Excel processing

The browser downloads a self-hosted Python runtime on first use, then processes workbooks locally without uploading them to Excel API endpoints. Initial loading can take longer; processing runs outside the interface thread. Each workbook is limited to 25 MB. The build packages pinned openpyxl, et-xmlfile and qrcode libraries from the Python environment; runtime assets are generated and excluded from Git.

Under **Processing settings**, choose **Python server** when needed. There is no automatic server fallback. Final-pick workbooks containing drawings on sheets that must be retained require this option to preserve their images. Summary QR images are generated locally in browser mode. AI file identification is available only in server processing mode.

Login, account approval and optional AI still use the backend. Browser Excel processing alone does not make authentication or cloud persistence ready for static hosting.

## Requirements

Python 3.12, Node.js 22 and npm. PowerShell commands below run from the repository root. Customer workbooks, local credentials, account databases and generated outputs are intentionally excluded from this repository.

## First local setup (Windows)

```powershell
python -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r requirements.txt
cd frontend
npm ci
npm run build
cd ..
.\setup-admin.ps1
.\start-local.ps1 -Port 18082
```

During administrator setup, enter your email, name and password privately. No default account is shipped. Open [http://127.0.0.1:18082](http://127.0.0.1:18082) and sign in. New operators use **Request an account**; an administrator approves them in **Administration > User management**. Stop the server with Ctrl+C.

Clerk, Cloudflare accounts and API tokens are not required for this local setup. The first administrator is stored in `data/accounts.sqlite3`. Preserve a private backup of this file. It is not included in Git and is not a cloud database.

After a fresh clone, every computer needs its own local setup and administrator unless a deliberate private database migration is performed. Existing company workbooks remain outside Git and are selected through the application.

## Configuration

Defaults work without an environment file. For optional backend settings, copy `.env.example` to `.env` and edit locally. `start-local.ps1` loads a limited list of backend variables and always starts with native authentication. Keep the default account database path when running `setup-admin.ps1` unless you explicitly configure the same `SGL_AUTH_DB` for both commands.

`frontend/.env.example` documents public Vite settings. Leave `VITE_API_BASE_URL` empty for same-origin requests. Never put passwords or server API tokens in `VITE_*` variables.

The older `start-ai-preview.ps1` loads a private `.env.ai` and requires Workers AI credentials. Use `start-local.ps1` for the normal application without AI. AI suggestions are optional, and experimental stock suggestions remain disabled by default.

## Development

Build the frontend once, then run `./start-local.ps1 -Port 8000` for the backend. In a second terminal:

```powershell
cd frontend
npm run dev
```

Vite listens on port 5300 and proxies `/api` to port 8000. After frontend source changes, run `npm run build` to update the Python-served interface.

## Checks

```powershell
.\.venv\Scripts\python.exe -m pytest -q
cd frontend
npm ci
npm run build
node --experimental-strip-types --test ../tests/isoWeek.test.mjs ../tests/requestMetadata.test.mjs ../tests/browserExcel.test.mjs
node ../tests/browser-engine-parity.mjs
```

GitHub Actions runs synthetic Python tests and the frontend build. Three company-workbook comparison tests are skipped when their private fixtures are absent; they are not replaced by fabricated company data. Other tests create synthetic workbooks at runtime. Cloud integration checks require local Wrangler/D1 and are documented separately.

Before pushing, stage the intended changes and run:

```powershell
.\.venv\Scripts\python.exe scripts/check_repository.py
git diff --cached --stat
```

The repository check rejects tracked customer workbooks, private environment files, databases and recognized credential patterns. Review the staged diff as well; pattern scanning cannot identify every secret. This repository is public at the owner's request; keep credentials, account databases and customer records outside Git. No open-source license is granted by this repository preparation.

## Workflow

1. Add customer request, current inventory and Item Master; choose Normal/SGL or Online stock.
2. Resolve ambiguous stock choices and confirm job/load metadata.
3. Download the HighJump Master/Detail workbook, upload through the company process and release the load externally.
4. Import the saved outbound workbook and complete allocation export.
5. Generate the final pick workbook, summary QR codes and allocated-unit stickers.

Stock-category selection remains an operator decision. The main app automatically chooses the eligible stock-attribute group with the highest remaining available quantity; operators can override any choice. Production WMS acceptance and printer output still require operator verification.

## Documentation

- [First-party accounts and recovery](docs/native-auth.md)
- [Cloud Worker/D1 preparation and limitations](docs/cloud-native-auth.md)
- [Sales Order final logic](docs/sales-order-final-logic.md)
- [Workbook mapping analysis](docs/sales-order-mapping.md)
- [Optional AI trial](docs/workers-ai-trial.md)
- [Isolated Worker/browser experiments](worker-proof/README.md)
- [Security and private data](SECURITY.md)

`docs/cloud-r2-auth-setup.md` is historical Clerk/R2 architecture, not the current local setup. Paid hosting is not assumed or enabled. Do not deploy experimental cloud authentication until password-hashing capacity and same-origin session routing are verified.
