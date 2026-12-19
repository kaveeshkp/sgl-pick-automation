# Barcode Pick

Reference: `SGL MAPPING.xlsm`, `BARCODE PICK!A1:A6`, and the five workbooks in `SGL -BARCODE` supplied by the user.

Barcode preparation matches request SERIAL to inventory Supplier Hu, checks the item, and copies Pallet to CUST_PART plus inventory Color through Invoice Number 1 into GEN_ATTRIBUTE_VALUE1–11. It exports quantity 1 per serial. It does not expand Sales Order AC components. Available inventory, complete attributes, unique serials and sufficient quantity are required.

The original customer request can be uploaded directly. Item and Item Code, Serial/Serial1/Serials, Qty/Item Qty/Req Qty and Pick location/Requested location are accepted headers. Enter Load ID and Job ID when absent from the request; prepared requests retain their Approved No and Job Id when these settings are blank. Customer Order number and Sales Order No are source references, not Load IDs. For the older special sample the operator supplies SGL-261114-2 and 17257.

When no explicit Load ID exists, supply a load date and a positive route sequence (in the request or the setup field). Barcode generates the first five location letters + YYMMDD + sequence, following the mapping's SGPSL-261113-1 pattern. It never invents a sequence. A manual Load ID takes priority. Keep Route override blank to preserve source routes. The explicit NO-OUTLET option supports special jobs without changing the original source file.

Leading zeros are significant by default. An explicit checkbox permits a unique numeric-equivalent inventory serial only when its item also matches. Multiple numeric matches remain unresolved. Export repeats validation and rejects repeated matched inventory serials.

After HighJump upload and Körber release, add the saved outbound and allocation report. Generate reconciled Summary, Item QR and Load ID QR codes. As specified by the mapping sheet, Barcode Pick has no route sticker generation, Sticker sheet or sticker sequence requirement. Quantity differences remain visible. Original report columns can be retained. A report containing none of the job's Load IDs blocks final export. Provided allocation HU IDs must match the requested pallets and quantities; mixed attribute groups require HU IDs. Summary aggregates the load/item once to avoid counting an allocation twice.

Barcode uses the same explicit serial exclusions as Month End in the current UI. Every excluded row needs a reason; exclusions can be restored and are included in Issues Excel and the outbound Excluded Rows sheet. The last included row cannot be removed and then exported. Replacing preparation inputs resets decisions. Full serial, stock and exclusion validation repeats on export.

## Sample findings and verification

The raw request serials 23242100030035 and 23242100030109 correspond to inventory 0023242100030035 and 0023242100030109. Pallets are SGL-260420-E108 and SGL-260420-E109. Both items are SGLCKTE6631 with ONLINE Client So. The prepared request's COMMENTS says NOT AVAILABLE, but those comments are not the inventory availability source.

The reference Master has cached H2-prefixed STORE_ORDER_NUMBER, CUSTOMER_PO_NUMBER and LOAD_ID values inconsistent with Detail. Generated Master and Detail consistently use the explicit Load ID. Do not reproduce this sample defect. The reference Summary total has Allocated QTY 0 despite a detail allocation of 2; generated totals reconcile to 2.

Run `node --experimental-strip-types scripts/check-barcode-sample.mjs` with the private sample folder present. It checks that leading-zero matching requires confirmation, compares the entire OutBound Detail against the supplied result, verifies allocated quantity 2 and both actual location entries, decodes the three QR images and checks that Sticker is absent. The normal frontend tests cover Sales Order behavior and the Barcode final-pick endpoint using synthetic fixtures. Source workbooks are left unchanged.

## Complete sample: job 17906

The supplied Downloads/BARCODE PICK folder contains a raw CUS REQ, inventory, allocation and approved final workbook for job 17906. The multi-job 20261215 workbook contains different jobs in its BC tab, with pallets rather than original serials. It is not imported as the request for 17906. Upload the original serial request; pallet-only prepared sheets do not establish the customer's requested serials.

To reproduce the supplied special job, enter Load ID SGL-261216-11 and Job ID 17906. The raw request says CURRIER and SGEPLO; the approved output uses DOWN SOUTH and NO-OUTLET. These differences require explicit operator choices: set Route override and the NO-OUTLET checkbox to match that approved output. Choose ONLINE ORDER, delivery and arrival 2026-12-16 and week 51. The reference contains arrival 2025-09-17 and week 50; these are retained as comparison differences rather than copied as defaults. The reference Summary has a cached allocated grand total of zero despite its allocated detail of one. Generated totals reconcile to one.

Run `node --experimental-strip-types scripts/check-barcode-17906.mjs` with the private folder present, or pass another folder path. It verifies exact outbound Detail and Summary detail values, one requested/allocated unit, the pallet match, three decoded QR images and no Sticker sheet. Private outputs and comparison JSON go under ignored output/barcode-17906. Original workbooks remain unchanged.

With dev:local running, `node tests/barcode-browser.cjs` exercises the same real job through the UI and saves screenshots under ignored tmp/barcode-acceptance. Synthetic Barcode tests cover aliases, ID generation, overrides, exclusions, wrong jobs, wrong/missing/excess HUs and mixed attributes. Do not add private workbooks or generated files to Git.
