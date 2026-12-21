# Sales order workflow: final business logic

## Raw workbook dimension handling

Formatting alone can make an Excel worksheet declare the entire grid as used. For an oversized declared range, the reader inspects stored cells and uses the bounds of actual values/errors in memory. It preserves source row numbers, leading-zero identifiers, zero quantities, boolean values and error cells, without rewriting the upload or changing its cached declared range. Existing row/column limits remain enforced against actual data, with an additional five-million-cell scan/rectangular-expansion cap. Truly oversized data is rejected rather than silently truncated.

The supplied original Sales request now imports its 107 rows and expands to 116 evaluated lines. Regression checks cover inflated dimensions, actual out-of-limit cells, sparse error cells and formatting-only sheets. Company comparisons remain test-only: unresolved rows need explicit exclusion reasons, and historical Job ID/date discrepancies are not automatically corrected.

## Open issue retained by user — 2026-12-04

The exact filters in the video ribbon's SGL Location / ONLINE Location macros remain unverified: those two macro implementations were not found in the supplied code. The user accepts operator selection of SGL Location (Normal) / ONLINE Location for now, but explicitly requests keeping this as an unresolved issue. Do not claim exact equivalence to those macros. The supplied AddFormulasToPICK code matches Item Number + Color + Size + Plant and uses the first XLOOKUP match; this does not establish the missing macros' category filters.

Latest user decision (2026-12-04): proceed using the existing operator category selection. This is not a blocker and no company clarification is required before continuing this path. Retain job-level Normal/Online selection and per-line overrides. Tuple selection is superseded by the 2026-12-09 decision below. Do not replace operator tuple selection with automatic first-match selection merely because the supplied legacy macro uses XLOOKUP. Existing filters (Normal: Plant GOD / Client So NA; Online: Client So ONLINE) remain the current implementation, not a verified reproduction of the missing ribbon macros.

## Final decisions — 2026-12-04 (supersede conflicting older mapping notes)

Proceed with user-selected Normal/Online stock. Use the original completed workbook as the reference for QR and stickers: Item QR encodes item, Pick ID QR and Load ID QR both encode Load ID. Pick Area is not required for QR generation. Item QR appears on every demand row; the two load QR codes and displayed Load ID appear on the first row of each load.

AC expansion follows InsertVariantsUsingRequamentData: read suffixes from IM (default -IN, -CA, -CS, -M, -BB), append them to each parent code, and add only codes present in ITEM_MASTER. Retain parent and copy its quantity to each component. No independent bracket mapping is inferred. The user understands the warehouse does no work outside this macro; treat this as the current operating assumption, not independently verified completeness. Item Master is required for the UI macro mode. Preserve components already supplied for the same request/load instead of adding duplicates; one pre-expanded component must not prevent expansion of other parents.

Sticker count is allocated quantity (NOS units), with numbering restarting at 1-N for each load and the overall job sticker count repeated in Total QTY. All 14 sample loads reconcile: 345 ordered, 341 allocated, 341 stickers. Ignore non-load template rows.

## 1. Inputs and job identity

2026-12-04 special customer-order support: accept Sales Order No, Customer Name, Item Code, Qty or Serial Number and Picked Location columns. Keep Sales Order No as a source reference, not a Load ID. A custom single-load order explicitly supplies Load ID, destination/outlet and sticker outlet sequence via settings.load_details; these settings bind review decisions to the current inputs. Store explicit sequence in Master LOAD_SEQ. NO-ROUTE is preserved without truncation. Legacy NO-OUTLET outbound files without LOAD_SEQ require an explicit sequence for final stickers. Job ID policy updated 2026-12-09: use workbook SHIP_TO_ZIP only and ignore the filename entirely. A single consistent, non-empty workbook Job ID is accepted without a Job ID correction prompt. Missing values (including a blank in just one master row) or conflicting workbook IDs require user input. Date checks and date confirmation remain separate; apply explicit corrections only to the generated copy. The sample workbook Job ID is 17654; its filename does not override it.

Keep original customer request, inventory, item master and allocation uploads unchanged.
Collect Job ID, load date, delivery date, arrival date, route, route sequence, week and pick label.

Request metadata in the UI (2026-12-09): derive Job ID and Route from included validated request rows. A single consistent Job ID and route fill their fields automatically; missing/partial or conflicting Job IDs require input. Missing routes or differing routes within the same Load ID require input. Complete different routes on different loads remain per-load values unless the operator explicitly enters an override. Excluded rows do not create metadata conflicts. Selecting a new customer request clears previous manual Job ID/Route overrides; retained outbound files remain unchanged. The export preview and saved job-history labels use the effective workbook values rather than generic "From request" placeholders.

Week handling (2026-12-09): entering a Delivery date fills its ISO week number (Monday-start weeks, week 1 contains January 4), for all pick types. Clearing the date clears the computed week. The operator may override the week; changing Delivery date replaces that override with the new calculated week. Arrival date does not drive the week. Example: 2026-12-04 gives week 49. These are the agreed UI defaults, not an inferred company fiscal calendar.
Load ID = outlet code + '-' + YYMMDD(load date) + '-' + route sequence.
Keep original request reference and source row alongside generated lines.
Validate required fields; never copy stale dates or Job IDs from the template. Filenames never override workbook IDs, including the older 17248 filename / 17247 Master example.

## 2. AC component expansion

Use the final macro-based decision above. The UI sends component_mode=macro and no longer uses the previous manually confirmed three-pair list. Require an Item Master rather than silently skipping expansion. Retain the confirmed mapping mode only for existing API clients that explicitly request it.

## 3. User stock-category and attribute selection

Require a job-level category selection, with per-line overrides. Offer Normal and Online plus other actual inventory categories with their raw Plant/Client So values. Do not invent a Pickup category unless inventory or a configured mapping supports it.
Normal sample mapping: Plant=GOD, Client So=NA. Online candidates: Client So=ONLINE; show Plant explicitly. Do not change category automatically when stock is missing.
Filter candidate inventory by item and selected category. Retrieve all 11 generic attributes and UOM.

Latest user decision (2026-12-09): the main UI requests `stock_selection=highest_stock`. Select the eligible complete attribute group with the highest **remaining unallocated available quantity**, summing matching inventory rows and subtracting earlier request lines. Reserved/picked stock does not increase this balance. Equal balances use the earliest inventory source row, then tuple key. Do not switch category or split a request line across groups. If every eligible group has zero stock, select a deterministic group and retain the non-blocking shortage warning. Missing items/attributes and malformed requests still block.

Explicit operator selections and exclusions override automatic choices; the UI marks automatic selections and permits changes. Auto selections are recalculated during export with the same file hashes/settings; the review report records the automatic reason. API clients that omit `stock_selection` retain the legacy manual ambiguity behavior; `stock_selection=manual` remains available. This is a user-approved business rule, not a verified reproduction of a legacy macro.
Available stock calculation uses Available status, unallocated Pick ID, and usable quantity after unavailable quantity; do not double-subtract overlapping reservations. Track shared stock consumption across all loads and repeated lines.
Missing items, incomplete attributes or ambiguous tuples require correction or explicit exclusion with a reason. Stock shortfall is a visible warning; the sample retains backordered lines for WMS allocation.
This stage selects inventory attributes, not final physical pick bins. Körber allocation is authoritative for actual pick locations and allocated quantity.

## 4. Output A: Ready to upload HighJump

Generate OutBound MASTER (one row per Load ID) and OutBound Detail (included demand lines) using the existing 101/39-column schemas.
Use selected inventory tuples for GEN_ATTRIBUTE_VALUE1..11; use item-master UOM or verified inventory UOM. Preserve quantities and all identifiers as required by the schema.
Use explicit job metadata for Master. Check Master/Detail Load IDs and quantity totals. Save the exact exported demand snapshot for later reconciliation.
State: Ready for HighJump upload. Upload, external load release and allocation remain separate events; exporting is not proof of release.

## 5. Allocation import and summary

Import the allocation report after external release. Preserve raw columns; create a cleaned output view rather than deleting the source.
Restrict report rows to this job's Load IDs; normalize a known SGL- item prefix only, preserving actual component codes.
Build summary from the exported demand snapshot, grouping by Load ID, item and relevant selected attributes. Sum repeated demand once. Sample Sheet1 groups Load ID, item, Color and Size.
Aggregate allocation quantity and location quantities from source rows once. Do not sum repeated precomputed location strings. Preserve split-bin allocations and Pick IDs as traceable data.
Join using the strongest common keys. If the allocation report cannot distinguish multiple attribute tuples for the same load/item, flag reconciliation instead of duplicating allocation across them.
Summary fields: Load ID, item, size/model, order quantity, allocated quantity, locations and QR columns. Keep zero-allocation lines visible with Not Available; show partial allocations and shortage. Do not treat a missing allocation match as a confirmed zero until the report is accepted as complete.
Ignore pivot grand totals, blank rows and template rows when calculating quantities.

## 6. QR payloads

Decoded sample Summary row 2:
- Column C Item QR: SGLWMFA75TL (plain item code).
- Column E labelled Pick ID QR: SGPSL-261113-1 (plain Load ID, NOT numerical allocation Pick ID).
- Column G Load ID QR: SGPSL-261113-1 (plain Load ID).
Preserve this observed compatibility behavior. The misleading Pick ID QR heading needs clarification in the UI; do not silently switch its payload to a numeric Pick ID.
Generate QR images only after reconciliation. Decode generated samples to verify exact payloads; inspect all distinct payload rules. All 136 original Summary images were decoded: 107 item QR codes, 15 Pick ID QR codes containing Load ID, and 14 Load ID QR codes.

## 7. Sticker quantities and output B

Sticker count per Load ID = sum of allocated quantity for that load, not requested quantity. One sticker per allocated unit for this NOS sample. Non-integral or other UOM quantities require a defined packaging conversion before sticker creation.
Number each load independently as 1-N through N-N. Zero allocation produces zero stickers.
Fields: Load ID, Order#, Of, Route Code, Outlet Code, Outlet Seq, Delivery Date, Total QTY. Route abbreviation must be configured (sample KANDY -> KAND), not guessed by truncation.
Total QTY is the overall sticker total, repeated on sticker rows in the sample.
Sample verified: 345 ordered units, 341 allocated units, 341 active sticker rows. All 14 load-level sticker counts equal their allocated quantities. SGPSL has 21 stickers. The extra Summary grand total is excluded.
Save final workbook containing outbound snapshot, grouped data, Summary with QR and Sticker. State: Ready to email. Sending email requires a separate explicit instruction.

## 8. Acceptance checks

- Component expansion follows the supplied macro suffix and Item Master rules; no additional inferred components.
- User category selection survives preview, export and reload; no category fallback.
- No duplicated demand, allocation or stock consumption.
- Export totals reconcile to included demand; summary reconciles to that saved export.
- Per-load stickers reconcile exactly to allocated units.
- QR payloads match the sample rules, including the legacy Pick ID QR behavior.
- Original files remain unchanged; every exclusion and mapping decision is traceable.

## Evidence and limits

Sources: SGL macro code.txt InsertVariantsUsingRequamentData; step 3 ITEM_MASTER and IM; step 5 OutBound MASTER, OutBound Detail, Sheet1, Summary and Sticker; step 6 allocation report. QR images and all 14 sticker load groups were inspected. The missing Normal/Online ribbon macro filters remain unverified but are not a blocker for the agreed operator selection workflow. The original completed sample governs QR and sticker compatibility over the conflicting newer mapping and video observations.

## Sales workbook layout

The Sales export applies the company header colours and quantity highlights to the two HighJump sheets. The final workbook shows OutBound MASTER, OutBound Detail, Outlets, Sheet1, Sticker and Summary in that order. Allocation Data and any Excluded Rows remain available through Excel’s Unhide command.

The application builds Outlets from distinct route and destination pairs for the current job. Sheet1 contains grouped rows and a calculated grand total without a pivot cache. The Summary column labelled Pick ID QR retains its existing Load ID payload. Totals have no QR codes. Each sticker represents one allocated unit. The Detail print area extends through all data rows, and long location lists wrap.
