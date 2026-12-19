# SGL Pick Automation

Sales Order, Barcode and Month End pick preparation with a React/TypeScript interface. Excel files are read, validated and written in a browser Web Worker. The application no longer uses Python, FastAPI, Pyodide or a Python build step.

## Architecture

- **Browser:** SheetJS reads XLSX/XLSM inputs; TypeScript applies stock/component rules; ExcelJS writes formatted outputs and embeds QR images. Decimal.js preserves inventory arithmetic. No workbooks are uploaded for processing.
- **Vercel:** serves the app and Node functions for the same-origin API gateway and private password hashing.
- **Cloudflare Worker + D1:** registration, administrator approval, accounts, sessions, throttling and audit records.

The deployment code is prepared and tested locally. Live Vercel/Cloudflare connection remains to be completed. A GitHub push alone does not create the deployments.

## Requirements and build

Node.js 22 and npm only. From the repository root:

To try the complete app in Antigravity before deployment, install frontend and Worker dependencies once, then run `npm run dev:local`. Open `http://127.0.0.1:18790` and sign in with the localhost-only account `preview@example.test` / `test`. The launcher builds the app, starts the Node gateway and local Worker, and uses a separate local D1 store under ignored `tmp/antigravity-preview`. It does not use or change live Cloudflare data. A changed local password is retained. Stop the terminal with Ctrl+C.

Stop the local preview before running `npm ci` again. On Windows, a running Worker uses `esbuild.exe`; reinstalling while it is running can fail with `EPERM unlink`. The launcher stops its own Worker process tree on exit to release these files. Run commands from the repository root, not from `frontend`.

```powershell
npm --prefix frontend ci
npm run build
npm test
```

For the cloud integration test:

```powershell
npm --prefix worker-proof ci
npm run test:cloud
```

The frozen contract suite checks 74 synthetic legacy cases: matching, stock pools, category choices, mappings, exclusions, file-bound decisions, export values/formulas, allocation guards, QR payloads/positions and sticker quantities. It contains no company workbook data. Date/week and request metadata checks run alongside it. GitHub Actions builds the app and tests the actual Node gateway/workerd/D1 account flow.

## Hosting and accounts

Follow [Vercel + Cloudflare setup](docs/vercel-cloudflare-hosting.md). Import this repository into Vercel with Root Directory **repository root**. Build and output settings come from the root `vercel.json`.

Server configuration is documented in [cloud/.env.example](cloud/.env.example). Keep frontend API requests on the same origin. Secrets never belong in `VITE_*` variables. Create the cloud administrator with `npm run setup:admin`; it writes a salted hash to an ignored SQL seed file without changing any database. Local account databases from older versions are not migrated automatically.

`npm run preview` serves the build using Node on localhost:18082 and loads optional server settings from `cloud/.env`. Authentication requires a matching configured Worker/D1 origin. For UI development, `npm --prefix frontend run dev` proxies API calls to that Node preview server.

## Workflow

1. Add request, latest inventory and Item Master. Choose SGL/Normal or Online stock.
2. The app chooses the eligible attribute group with the highest remaining stock. Override or exclude when needed.
3. Confirm order metadata and download the HighJump Master/Detail workbook.
4. Upload/release through the company process, then import the complete allocation report.
5. Download final pick, summary QR codes and unit stickers.

Inventory, Item Master, retained outbound and recent job files are saved in account-scoped browser storage until replaced. This is not cross-device workbook storage. HighJump upload, load release and email delivery remain external operations. Real job verification is deferred until hosting is complete.

Before pushing, stage only intended files, run `npm run check:repository` and review the staged diff. Customer files, account databases, secrets and generated outputs are excluded from this public repository. No open-source license is granted.

## Details

- [Accounts and sessions](docs/native-auth.md)
- [Sales Order logic](docs/sales-order-final-logic.md)
- [Workbook mapping evidence](docs/sales-order-mapping.md)
- [Month End workflow and verified company sample](docs/month-end-pick.md)
- [Saved jobs, templates and review filters](docs/workspace.md)
- [Operations board and job details](docs/operations.md)
- [Operations Desk interface](docs/operations-desk.md)
- [File checks and Issues Excel reports](docs/issues.md)
- [Security](SECURITY.md)
