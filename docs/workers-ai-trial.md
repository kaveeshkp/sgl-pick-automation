# Cloudflare Workers AI trial

This is inference using an existing model, not model training. No Cloudflare resources, billing upgrades or tokens have been created automatically. The normal pick workflow remains available when AI is off or unavailable.

## Connect the local trial

1. In your Cloudflare account, open **Workers AI → Use REST API**. Get the Account ID and create a Workers AI token using the Cloudflare template (Workers AI Read and Edit, scoped to your account). R2 access keys are not AI tokens.
2. Edit the private workspace file `.env.ai`: fill `CLOUDFLARE_ACCOUNT_ID` and `CLOUDFLARE_AI_TOKEN`, then set `SGL_AI_ENABLED=true`. Never use VITE variables for these secrets. Do not send the token in chat or screenshots.
3. Stop an old preview using port 18080, then run `./start-ai-preview.ps1` from PowerShell. If that port is occupied, use `./start-ai-preview.ps1 -Port 18081`.
4. Open the shown localhost URL. On Add files, expand **AI trial** and choose up to eight XLSX/XLSM files. Review/correct the roles and click **Use these file selections**. Nothing is applied before that click.
5. Stock AI remains disabled after the quality checks below. Continue using manual stock selection. The experimental stock comparison code is retained behind `SGL_AI_STOCK_ENABLED`, but should not be enabled for operational use until it passes separate accuracy tests.

No requests are made automatically on page load, file selection or normal validation. Each AI button makes at most one provider call, without automatic retries. The first live verification should use synthetic files/options before company data.

## Request column mapping and reconciliation (2026-12-04)

For an unfamiliar customer request, open **Different request format?**, choose the worksheet/header row and inspect the displayed names. **Suggest mapping with AI** sends only those displayed names. Review each field and click **Confirm and use this mapping**. The confirmed mapping is included in validation/export settings and bound to the exact request SHA-256. Mapping memory stores worksheet/header signature and column names in this browser, scoped to the signed-in user; it never silently applies a mapping to a new request. A saved format can be reviewed and confirmed again without another AI call. Manual mapping works when AI is unavailable. Existing recognized formats do not require this step. Sales Order No remains a sales reference; it cannot be mapped to Load ID automatically.

The allocation stage now checks the saved outbound against the allocation report locally: unknown items, duplicate allocations, missing Pick IDs/bins, invalid quantities and over-allocation block output. Shortages are shown with ordered/allocated counts and source references. Other loads are ignored explicitly. Metadata warnings remain visible in the confirmation panel. These are deterministic checks, not AI guesses, and do not send allocation rows or company identifiers to Cloudflare. Missing allocation counts are interpreted as zero only after the operator confirms report completeness.

Live synthetic mapping of Product SKU / Units Requested / Outlet Code passed. Browser verification also passed for a six-column unfamiliar request: AI suggestions were confirmed, saved, used by validation and expanded into parent/component lines. The Files check panel correctly showed four ordered vs three allocated units and the exact one-unit component shortage.

## Data and limits

- File identification sends filenames, worksheet names and detected header rows only. Data rows, QR images and VBA code are not sent. It is advisory classification, not automatic support for every unknown Excel schema. Unsupported/ambiguous files can be chosen manually.
- Stock comparison sends the current item, category, up to 20 eligible attribute tuples and the operator hint. It does not send the entire inventory, customer name, job dates or other orders. Only enter stock requirements in the hint.
- Suggestions cannot change quantities, AC expansion, Load IDs, dates, exports or QR payload rules. The model may be wrong or abstain; user review is required.
- The default model is `@cf/meta/llama-3.3-70b-instruct-fp8-fast`, verified in the Cloudflare model catalogue. It is configurable because availability can change. JSON responses are checked locally; invalid results and unknown keys are rejected.
- Each backend process allows 20 uncached AI attempts per user per rolling hour. Identical context is cached for 10 minutes, scoped by user/account/model. Cache is bounded to 128 entries. This is a trial throttle, not a Cloudflare billing cap; restarting/multiple processes resets/multiplies it.
- The app does not guarantee free usage. Cloudflare applies the account's current plan, model access and daily allocation. Do not upgrade billing for this trial without deciding separately. R2, hosting and AI have separate usage limits.
- Errors are shown without tokens or raw provider response bodies. No raw prompts are logged by this module. Company credentials and original workbooks remain unchanged.

## Verification status

2026-12-04 UI smoke check: live Workers AI correctly classified four synthetic workbooks (request, inventory, Item Master and allocation). Confirmed file selections were applied through the UI, AC expansion produced two demand lines/four units, and the HighJump workbook was exported locally. Importing the synthetic partial allocation produced three allocated units, three stickers numbered 1-3 through 3-3 and four successfully decoded QR images. Fixed native required-file validation to respect AI-applied File state. No HighJump/WMS submission occurred and no company data was sent. Detailed check results are in artifacts/ai-synthetic-demo/test-result.json. Stock AI remains disabled.

Offline provider-mocked tests and frontend build are covered. On 2026-12-04, a live synthetic file-header classification passed with JSON schema output. Repeated synthetic stock comparisons did not reliably select the explicitly required supplier, so stock AI is disabled by default (`SGL_AI_STOCK_ENABLED=false`) and hidden in the UI. Stock comparisons are not production-ready; manual selection remains authoritative. No company data was sent in these checks. There is no claim of trained-model accuracy or measured time savings.

Official references:
- [REST API setup](https://developers.cloudflare.com/workers-ai/get-started/rest-api/)
- [Default model](https://developers.cloudflare.com/workers-ai/models/llama-3.3-70b-instruct-fp8-fast/)
- [JSON mode](https://developers.cloudflare.com/workers-ai/features/json-mode/)
- [Pricing](https://developers.cloudflare.com/workers-ai/platform/pricing/)
