# Month End Pick

Reference: `SGL MAPPING.xlsm`, `MONTH END PICK!A1:A6`, and the five private workbooks in `SGL -MONTH END`.

The Month End screen uses the serial workflow with `month_end_workflow=true`. Original requests accept Item Code, Item Qty, Serial1, DE LOCATION, ROUTE and ROUTE SEQ. Enter Job ID and Load date when missing from the request. Existing Approved No is retained. Otherwise, Load ID is the uppercase first four location characters, YYMMDD load date and the supplied positive route sequence. All 446 generated Load IDs match the prepared sample row for row. Missing sequence/date stays unresolved; no route sequence is guessed. Route can be corrected for prepared files whose Route is blank.

Match SERIAL to inventory Supplier Hu, check Display Item Number, Available status, usable quantity, Pallet and all eleven inventory attributes. One row represents one serial and one unit. Leading zeros are significant unless the operator explicitly permits a unique numeric-equivalent match for the same item. Ambiguous inventory matches are blocked. Included rows cannot consume the same matched serial twice.

Month End copies inventory Pallet to the Detail `Pallet` column, unlike Barcode's `CUST_PART`. Copy Color through Invoice Number 1 into GEN_ATTRIBUTE_VALUE1–11 without inferring a stock category from the request's Item Status. The default label is MONTH END. Master uses Sample Orders and NO-OUTLET as in the reference; route comes from request or explicit correction. Master and Detail share consistent Load IDs, without the reference's cached H-row prefixes. Delivery date, arrival date and ISO week remain separate settings.

Rows are never removed based on COMMENTS. The operator may exclude a row with a required reason; it remains visible and can be restored. Export repeats validation and is blocked while any included row has an unresolved issue. Exclusions are listed with source row, serial, item, Load ID and reason in an Excluded Rows sheet, which the final workbook retains. File and preparation setting changes clear review decisions in the UI. An unknown exclusion key is rejected. All-excluded requests cannot export.

After HighJump upload and Körber release, use the saved outbound and matching complete allocation report. The final file contains reconciled Summary and item/load QR codes, with no Sticker sheet or route macro. The allocation check and final generator reject a report containing none of the job's Load IDs. Existing allocation guards prevent duplicates, overallocations, unknown items and indistinguishable attribute tuples. Partial allocation remains a shortage after report completeness confirmation.

## Sample limits

The raw and prepared requests each contain 446 rows, with 23 changed serial values between them. The saved outbound contains 429 details. The reason for those 17 omitted rows has not been supplied. The supplied inventory is downloaded on November 13, after the November 1 Load date. Using exact matching, raw input has 69 ready rows, 375 missing serial matches and 2 item mismatches. Prepared input has 78 ready rows, 363 missing matches, 2 item mismatches and 3 ambiguous matches. These files do not establish a complete historical inventory reconciliation, so the application does not attempt to reproduce 429 included rows by guessing.

The supplied allocation report contains none of the intended Month End Load IDs. The user confirmed the matching report is currently unavailable. Live job final-output verification therefore remains pending that report. Synthetic tests cover full preparation, exclusion/restoration, Pallet export, consistent Master IDs, allocation/QR generation and absence of stickers. Real samples are only read, never overwritten.

Run `node --experimental-strip-types scripts/check-month-end-sample.mjs` with the private sample folder present to verify Load ID preparation, visible unresolved rows and wrong-report detection. Run `npm --prefix frontend test` and `npm --prefix frontend run build` for regression and build checks.
