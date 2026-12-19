# Operations Desk interface

The approved dark liquid-glass layout is shared by Sales Order, Barcode and Month End. Existing Segoe UI sizes and desktop density/zoom remain in place. EFL artwork and Phosphor icons are reused.

- **Operations board:** compact job counts, searchable saved jobs and a selected-job inspector. Storage remains the current account's last 10 jobs on this browser.
- **Add files:** source files on the left, job/stock settings on the right. Replace and download the selected originals. Format checks describe columns, not stock readiness.
- **Check items:** a searchable table and selected-row inspector. Sales Order retains category/tuple choices and component information. Serial flows retain exact matching, leading-zero confirmation and reason-based exclusions. The bottom action remains disabled until export requirements pass.
- **HighJump file:** editable order metadata beside a real load summary. Dates and order details require confirmation. HighJump upload and load release remain external.
- **Allocation:** ordered/allocated differences by load/item. Select a load to inspect its accepted Pick IDs, HUs and source locations. Existing date, completeness and blocking checks still control final export.
- **Final pick:** reads quantities, locations and metadata from the saved final workbook. QR preview shows the first Summary group; the workbook retains all codes. Barcode/Month End have no route stickers; Sales Order retains stickers. Up to 200 Summary groups are shown in the preview, with totals calculated over all groups. Unknown quantities remain unknown.

Open **Saved work & files** below the page title for saved jobs, reusable templates and the generated-file archive. **Issues report** in the review toolbar opens the complete current issue list; Issues Excel remains downloadable. Load/outlet sequencing is available under its review disclosure.

Navigation marks the active page and shows its name in the desktop header. Selecting the current pick type keeps the job and its current step, including when returning from Operations board or Administration. Starting another job remains available under **Saved work & files**. Selecting a different pick type saves the current work before opening a new job. On screens up to 800px wide, use **Open navigation** in the header; selecting a destination or pressing Escape closes the menu. Escape returns focus to its toggle. Run `node tests/navigation-browser.cjs` against the local preview to check these interactions.

Desktop navigation uses a sliding amber marker, a reflection that follows the mouse and a short page fade and slide. Completed steps show a checkmark and fill the connecting line on wide layouts. The mobile menu keeps its existing reveal. Reduced motion disables movement. See `frontend/src/navigation-effects.css` and `frontend/src/navigationMotion.ts`.

On narrow screens the inspector follows the table; long tables scroll within their own region. All source files and generated workbook bytes are preserved. The redesign does not introduce team storage, approvals, shipment dispatch tracking or arbitrary serial reassignment.

Readability refinements retain the approved font sizes and desktop zoom. The shell and navigation retain liquid glass; data tables, inputs and inspectors use steadier surfaces with clearer secondary text. Detected request metadata is grouped by field and labelled as source values or calculated values. Active table rows and filters use a pale selection treatment, while blocking issues use red, warnings use amber and ready states use green, with text labels retained. The Issues report expands in normal page flow above review controls; it does not cover the selected-item inspector. Its list scrolls independently, and the review footer follows normal flow on small screens.

Display dates use an unambiguous `02 Dec 2026` format. Saved times and activity use 24-hour Sri Lanka time with an explicit `UTC+05:30` label. Operations-board date filters use that same timezone. Native date inputs and workbook values remain unchanged. Final-ready guidance means the workbook is ready; dispatch remains external.

## Verification

Request format checks also detect Job ID, route, Load ID and explicit load/delivery/arrival dates. Complete, consistent values fill empty fields; the delivery date supplies the ISO week when no week is supplied. Manual edits, including a deliberately cleared field, remain protected when other files are checked or a saved job is resumed. Replacing the request clears values previously filled automatically. Missing, conflicting, incomplete or ambiguous date values require review; filenames are not used to guess order details. Multiple routes and Load IDs stay on their request rows. Only Barcode can populate its global Load ID field from a single consistent source value. Export confirmation is still required.

Run `npm --prefix frontend test` and `npm --prefix frontend run build`. With the local preview running, use `node tests/autofill-browser.cjs`, `node tests/workspace-browser.cjs`, `node tests/operations-browser.cjs` and the optional private `node tests/barcode-browser.cjs`. These verify detected fields/manual overrides, saved jobs/templates, filters, exclusions/restoration, downloads, allocation, final generation and responsive layouts. Screenshots and comparison images remain under ignored `tmp/` directories. The visual review is recorded in the repository-root design-qa.md.
