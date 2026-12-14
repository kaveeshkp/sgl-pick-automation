# Barcode Pick

Reference: `SGL MAPPING.xlsm`, `BARCODE PICK!A1:A6`, and the five workbooks in `SGL -BARCODE` supplied by the user.

Barcode preparation matches request SERIAL to inventory Supplier Hu, checks the item, and copies Pallet to CUST_PART plus inventory Color through Invoice Number 1 into GEN_ATTRIBUTE_VALUE1–11. It exports quantity 1 per serial. It does not expand Sales Order AC components. Available inventory, complete attributes, unique serials and sufficient quantity are required.

The original customer request can be uploaded directly. Qty and Item Qty are accepted quantity headers. Enter Load ID and Job ID when absent from the request; prepared requests retain their Approved No and Job Id when these settings are blank. Sales Order No is a source reference, not a Load ID. For this special sample the operator supplies SGL-261114-2 and 17257. Automatic route-based Load ID preparation for other request layouts has not been verified by this sample.

Leading zeros are significant by default. An explicit checkbox permits a unique numeric-equivalent inventory serial only when its item also matches. Multiple numeric matches remain unresolved. Export repeats validation and rejects repeated matched inventory serials.

After HighJump upload and Körber release, add the saved outbound and allocation report. Generate reconciled Summary, Item QR and Load ID QR codes. As specified by the mapping sheet, Barcode Pick has no route sticker generation, Sticker sheet or sticker sequence requirement. Quantity differences remain visible. Original report columns can be retained.

## Sample findings and verification

The raw request serials 23242100030035 and 23242100030109 correspond to inventory 0023242100030035 and 0023242100030109. Pallets are SGL-260420-E108 and SGL-260420-E109. Both items are SGLCKTE6631 with ONLINE Client So. The prepared request's COMMENTS says NOT AVAILABLE, but those comments are not the inventory availability source.

The reference Master has cached H2-prefixed STORE_ORDER_NUMBER, CUSTOMER_PO_NUMBER and LOAD_ID values inconsistent with Detail. Generated Master and Detail consistently use the explicit Load ID. Do not reproduce this sample defect. The reference Summary total has Allocated QTY 0 despite a detail allocation of 2; generated totals reconcile to 2.

Run `node --experimental-strip-types scripts/check-barcode-sample.mjs` with the private sample folder present. It checks that leading-zero matching requires confirmation, compares the entire OutBound Detail against the supplied result, verifies allocated quantity 2 and both actual location entries, decodes the three QR images and checks that Sticker is absent. The normal frontend tests cover Sales Order behavior and the Barcode final-pick endpoint using synthetic fixtures. Source workbooks are left unchanged.
