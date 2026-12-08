# Local Cloudflare Worker feasibility test

This prototype leaves the current Python app unchanged. It tests the proposed architecture against the completed PICK job: client-side Excel reading with SheetJS, then stock matching and HighJump XLSX creation inside local Cloudflare workerd.

## Browser background-processing trial

Run `npm run dev:browser` from this directory and open `http://127.0.0.1:18788/`. This separate experimental page reads the three source files, retains the parsed data, applies operator stock choices and creates the HighJump file inside a browser Web Worker. It makes no data requests to Cloudflare or the Python backend. `npm run build:browser` creates its static build in `browser-dist` for a later hosting trial; nothing is deployed automatically. The shared Vite toolchain is supplied by the existing `frontend/node_modules` installation.

On 2026-12-08 the real PICK job was tested through the in-app browser: 60,783 inventory rows, 557 relevant rows, four expanded demand rows and six ordered units. Background processing took 33.8 seconds in that browser; its UI heartbeat advanced while processing. All four company-recorded choices and reference metadata were entered explicitly. The downloaded browser-generated Master and Detail sheets matched every normalized cell value in the verified Python export. No browser console errors were observed. Evidence is recorded in `artifacts/worker-proof/browser-test-result.json` from the workspace root. These timings are specific to this browser and file, not a speed guarantee.

This browser trial avoids cloud CPU use for Excel parsing and writing, but it has not been integrated into the main application. A future server API still needs authenticated inventory versioning and validation; client-side matching is not authoritative shared stock control.

## Run

Private real-job checks require `SGL_PRIVATE_PICK_DIR` to point to your own completed-job folder. These files and evidence artifacts are excluded from Git. For cloud authentication experiments, copy `wrangler.cloud.jsonc.example` to the ignored `wrangler.cloud.jsonc`, insert your own test D1 identifier, and read [cloud preparation](../docs/cloud-native-auth.md). No paid plan is enabled.

From the workspace root:

```powershell
.\.venv\Scripts\python.exe worker-proof/test/prepare_baseline.py
```

In `worker-proof`, install the locked dependencies with `npm ci`, run `npm test`, then `npm run dev`. In another terminal in that directory run `npm run test:real`. Finally, from the workspace root:

```powershell
.\.venv\Scripts\python.exe worker-proof/test/compare_outbound.py
```

`npm run build` is a dry-run bundle only. There is no deployment script. The Worker rejects non-local hostnames and has no public customer-data API.

## What the test establishes

- Reads the original CUS REQ, 18 MB inventory, and Items catalogue using a client-compatible parser. `test:real` runs that parser in Node; the separate browser trial above verifies its browser Web Worker path.
- Sends only inventory records for the requested parent and component codes to the local Worker.
- Compares every candidate tuple, its source rows, category eligibility, total available quantity and unallocated quantity against an independent Python baseline.
- Reproduces the company-recorded operator choices as explicit test inputs; it does not claim to infer them.
- Generates both HighJump sheets in workerd, using the existing schema, and compares every saved cell value to the verified Python workbook. Formatting is not identical.

## Scope and limitations

The proof supports the current single-load job, explicit metadata, default AC suffixes, and whole-number inventory/demand quantities. Decimal quantities fail explicitly. Custom mapping, IM-sheet suffixes, automatic route/load construction, full metadata validation, source hash binding, D1 persistence, authentication, large-file upload history, allocation reconciliation, QR and sticker generation are not ported.

The caller-supplied filtered inventory is suitable only for a local proof. A production implementation must use authenticated, versioned inventory stored on the server and bind review decisions to that version.

Local workerd wall timings are not measurements of deployed Worker CPU usage or memory. Workers Free has a 10 ms CPU limit per HTTP request and 128 MB memory; successful local execution does not demonstrate compliance. Heavy Excel reading and writing should run in a browser Web Worker for a free-tier design, while the Cloudflare Worker handles small authenticated data requests and D1 persistence. The existing Python processing path stays authoritative until migration coverage and deployed limits are verified.

No company files are uploaded to Cloudflare by these tests. No Cloudflare database, bucket or deployment is created.

References: [Workers limits](https://developers.cloudflare.com/workers/platform/limits/), [SheetJS installation](https://docs.sheetjs.com/docs/getting-started/installation/nodejs/).
