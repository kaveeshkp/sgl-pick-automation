# Month End Pick

Reference: `SGL MAPPING.xlsm`, `MONTH END PICK!A1:A6`, and the five private workbooks in `SGL -MONTH END`.

The Month End screen uses the serial workflow with `month_end_workflow=true`. Original requests accept Item Code, Item Qty, Serial1 / SERIAL / SERIALS, DE LOCATION / LOCATION, ROUTE and ROUTE SEQ. XLS, XLSX and XLSM files are selectable. Enter Job ID and Load date when missing from the request. Existing Approved No is retained. Otherwise, Load ID combines the uppercase location prefix, YYMMDD load date and supplied positive route sequence. Missing sequence/date stays unresolved; no route sequence is guessed. Route can be entered or corrected when absent.

Choose the template explicitly. `legacy` (the default) uses four location characters, Detail `Pallet` and line numbering per load. `company_5` uses five characters, Detail `CUST_PART` and continuous line numbering, as in the December company workbook. This preserves the earlier sample without silently applying its conventions to every job. Line order follows the imported original request; the manually prepared company output may reorder rows.

A repeated request header inside a prepared worksheet blocks import with the header's source row. The operator can choose **Use first request table only**. Later records are then outside the selected import, with a visible count and a Request Scope sheet in the exported workbook. Selecting a new request resets this choice. An appended component table is not automatically interpreted as serial demand or expanded into -IN rows.

Match SERIAL to inventory Supplier Hu, check Display Item Number, Available status, usable quantity, Pallet and all eleven inventory attributes. One row represents one serial and one unit. Leading zeros are significant unless the operator explicitly permits a unique numeric-equivalent match for the same item. Ambiguous inventory matches are blocked. Included rows cannot consume the same matched serial twice.

Copy inventory Pallet to the selected template's Detail column. Copy Color through Invoice Number 1 into GEN_ATTRIBUTE_VALUE1–11 without inferring a stock category from the request's Item Status. The default label is MONTH END. Master uses Sample Orders and NO-OUTLET as in the reference; route comes from request or explicit correction. Master and Detail share consistent Load IDs, without the older reference's cached H-row prefixes. Delivery date, arrival date and ISO week remain separate settings. The Month End export form requires confirmation of job details and dates. Color 0 is shown as a review warning and preserved, not replaced with 1.

Rows are never removed based on COMMENTS. The operator may exclude a row with a required reason; it remains visible and can be restored. Missing serials can also be excluded together after entering an explicit reason. Nothing is excluded automatically. Export repeats validation and is blocked while any included row has an unresolved issue. Exclusions are listed with source row, serial, item, Load ID and reason in an Excluded Rows sheet, which the final workbook retains. File and preparation setting changes clear review decisions in the UI. An unknown exclusion key is rejected. All-excluded requests cannot export.

After HighJump upload and Körber release, use the saved outbound and matching complete allocation report. The final file contains reconciled Summary and item/load QR codes, with no Sticker sheet or route macro. The allocation check and final generator reject a report containing none of the job's Load IDs. Existing guards prevent duplicates, overallocations and unknown items. Partial allocation remains a shortage after report completeness confirmation.

For Month End, Summary aggregates once per load/item. Full attributes remain in OutBound Detail; Sheet1 displays every distinct Color/Size value if they differ. Multiple attribute tuples are permitted only when allocation HU IDs identify requested pallets. A supplied HU must be present in the requested load/item, and its cumulative allocation cannot exceed that pallet's demand. Missing HU for multiple tuples, unknown pallets and per-pallet overallocations block both review and final export. These checks are shared by both stages. Sales Order and Barcode tuple handling is unchanged. Allocation Data includes source rows and HU/pallet traceability for Month End. Month End Review records old arrival dates and source Color 0 values without correcting them automatically.

## Sample limits

The following limitations describe the original November sample. December job verification is recorded separately below.

The raw and prepared requests each contain 446 rows, with 23 changed serial values between them. The saved outbound contains 429 details. The reason for those 17 omitted rows has not been supplied. The supplied inventory is downloaded on November 13, after the November 1 Load date. Using exact matching, raw input has 69 ready rows, 375 missing serial matches and 2 item mismatches. Prepared input has 78 ready rows, 363 missing matches, 2 item mismatches and 3 ambiguous matches. These files do not establish a complete historical inventory reconciliation, so the application does not attempt to reproduce 429 included rows by guessing.

The supplied allocation report contains none of the intended Month End Load IDs. The user confirmed the matching report is currently unavailable. Live job final-output verification therefore remains pending that report. Synthetic tests cover full preparation, exclusion/restoration, Pallet export, consistent Master IDs, allocation/QR generation and absence of stickers. Real samples are only read, never overwritten.

Run `node --experimental-strip-types scripts/check-month-end-sample.mjs` with the private sample folder present to verify Load ID preparation, visible unresolved rows and wrong-report detection. Run `npm --prefix frontend test` and `npm --prefix frontend run build` for regression and build checks.

## December job 17564 verification

Verified on 16 December 2026 using the original CUSTOMER REQ.xls, 20261201.xlsx, inventory snapshot and company outbound from the private MONTH END folder, plus the later allocation report named Allocation_Monitoring - 2026-12-01T165850.562.xlsx. That report matches all 12 job Load IDs and 604 requested pallets/HU IDs.

The raw request contains 640 serials: 604 match usable inventory; 36 are absent. With `company_5`, explicit route JAFFNA and load date 2026-12-01, generated Load IDs match the company. Prepared first-section import also produces 640 rows and leaves 80 later records outside the selected import. No AC component rows are added.

For test comparison only, the 36 absent serials were explicitly excluded with recorded test reasons. Export produced 604 details and 12 masters. At the matched load/item/pallet level, all business fields agree with the company reference except one Color: inventory 0 versus reference 1. Line order follows the original request, so line numbers can differ from the manually reordered company output while remaining continuous.

The generated outbound reconciles to 604 allocated units with zero blocking allocation issues. All 32 Summary groups' quantities and location totals match the company result. All 56 generated QR images were decoded successfully. Final generation also succeeds directly from the saved company outbound. No Sticker sheet is created. A headless local-browser test covered login, original XLS upload, template selection, review, explicit exclusion of the 36 missing serials, metadata confirmation, outbound download, allocation review and final download with no page errors.

Test outputs are ignored under output/month-end-17564/fixed-preview and marked TEST_ONLY. They preserve the company's old arrival date 2025-09-17 for comparison, and retain the inventory Color 0. Confirm the real arrival date, the source Color discrepancy and operational exclusion reasons before using these previews for a live job. Original source files were hash-checked and remained unchanged.
