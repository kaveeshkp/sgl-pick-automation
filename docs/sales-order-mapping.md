> Current Job ID rule (2026-12-09): workbook contents are authoritative; filenames are ignored. Historical filename discrepancies below are evidence notes, not confirmation requirements. Ask only when IDs inside the workbook are missing or conflicting.

# Sales Order Pick Mapping & Workflow Specification

This document traces the existing Sales Order workflow across `SGL macro code.txt`, `SGL MAPPING.xlsm`, and the six sample workbooks in `SGL -SALES ORDER/`, separating **verified code rules**, **example-only observations**, and **unresolved business rules or missing inputs**.

---

## 1. VBA Button Call Chains (`SGL_PICK_CREATION_V.0.1 - 3rd step.xlsm`)

In `SGL_PICK_CREATION_V.0.1 - 3rd step.xlsm`, the `BUTTONS` worksheet binds five picture shapes (`xl/drawings/drawing1.xml`) to macros in module `bt` (`SGL macro code.txt`):

| Button Label (`BUTTONS` Sheet) | Shape Name | Assigned Macro (`bt` module) | Subroutines Called in Order |
| :--- | :--- | :--- | :--- |
| **Update Order** (Row 3, Col H) | `Picture 1` | `OB_Hasitha` | 1. `Import_ITEM_MASTER`<br>2. `CopyInventory_ob`<br>3. `InsertVariantsUsingRequamentData`<br>4. `co_cl` |
| **Import Data** (Row 2, Col B) | `Picture 2` | `b_01_import_data` | 1. `CopyInventory`<br>2. `DeleteRowsAboveWhId`<br>3. `data`<br>4. `DeleteRowsIfConditionMet`<br>5. `AddConcatenateToInventory`<br>6. `Import_ITEM_MASTER`<br>7. `Import_portal_pick`<br>8. `DeleteBlankRowsInPick`<br>9. `RemoveSGLPrefixInPick`<br>10. `AddFormulasToPICK`<br>11. `HighlightMissingVariantsPerItem` |
| **Genarate Pick** (Row 9, Col B) | `Picture 8` | `b_02_ob` | 1. `CopyHJPICKLPS_To_OutBoundMASTER`<br>2. `RemoveDuplicates_OutBoundMASTER`<br>3. `FillFixedValues_OutBoundMASTER`<br>4. `CopyHJPICKLPS_To_OutBoundDetail_Final`<br>5. `FillFixedValues_OutBoundDetail`<br>6. `AddXLookupToPICK_AndFillDown`<br>7. `HighlightRowsWithNotAvailable` |
| **Export Pick** (Row 16, Col B) | `Picture 4` | `b_03_export_data` | 1. `BT_iv_CopySheetsToActivePickFolder` |
| **Clear Data** (Row 23, Col B) | `Picture 6` | `b_04_clear` | 1. `ClearDataKeepHeaderFormatting` |

> **Important architectural finding**: The macro workbook contains **two distinct workflows**:
> 1. **The `Update Order` (`OB_Hasitha`) workflow** used in the supplied 6-step Sales Order sample (`SGL MAPPING.xlsm` -> `SALES ORDER PICK`), which expands item variants on `OB_REQUEST` using `ITEM_MASTER` and `IM`, followed by manual preparation of `20261112 - 4th step.xlsx` and `SGL SO Pick - JOB ID -17248 5th step.xlsx`.
> 2. **The `Import Data` / `Genarate Pick` (`b_01_import_data` -> `b_02_ob`) workflow**, which expects an external `PORTAL_EXPORT_FILE` workbook containing a sheet named `Worksheet` (copied into `PICK`), strips `"SGL-"` prefixes from `Item Number`, builds a composite key `C-F-G-J`, looks up inventory attributes from `INVENTORY!BI:BI`, and populates `OutBound MASTER` and `OutBound Detail`. No `PORTAL_EXPORT_FILE` sample workbook is present in the repository.

---

## 2. Processing Stages & Input Workbooks/Sheets

| Stage | Purpose | Input Workbook / Sheet | Output Workbook / Sheet | Status |
| :--- | :--- | :--- | :--- | :--- |
| **Stage 1: Customer Request** | Raw MRNA / Sales Order request with outlet route sequences | `CUSTOMER REQ - 1st.xlsx` -> `Sheet1` (107 rows) & `Sheet2` (14 outlet route sequence mappings) | `Sheet1` (`Route Seq` populated via `=VLOOKUP(D:D,Sheet2!A:B,2,0)`) | **Observed in sample & `SGL MAPPING.xlsm`** |
| **Stage 2: OB Request Formatting** | Generate Load ID (`Request No`) from `Requested Location`, date code (`YYMMDD`), and `Route Seq` | `CUSTOMER REQ - 1st.xlsx` (`Sheet1`) + explicit Load Date | `DEEP SOUTH 13 10 025 -  20 10 2025 - 2 step.xlsx` -> `Sheet1` (107 rows) | **Observed in sample & `SGL MAPPING.xlsm`** (Note: `REPORT`, `SUMMARY`, and `SheeDt1` in that workbook contain unrelated Oct 2025 Deep South data; only `Sheet1` is used for the Nov 13 Kandy order). |
| **Stage 3: Variant Expansion (`OB_Hasitha`)** | Expand base items into component variants (`-IN`, `-CA`, `-CS`, `-M`, `-BB`) when present in `ITEM_MASTER` | `2nd step` `Sheet1` (copied into `OB_REQUEST`), `ITEM_MASTER` sheet (874 items), `IM` sheet (5 suffixes) | `SGL_PICK_CREATION_V.0.1 - 3rd step.xlsm` -> `OB_REQUEST` (107 base rows + 9 inserted `-IN` rows = 116 rows) | **Verified from VBA (`InsertVariantsUsingRequamentData`) & sample** |
| **Stage 4: Stock & Attribute Check / Prepared Order** | Attach `Job Id`, `Route`, and check inventory availability (`COMMENTS`: `NO ISSUE`, `BACK ORDERED`, `#N/A`) | `3rd step` `OB_REQUEST` (116 rows) + Inventory Report + manual `Job Id` (`17248`) & `Route` (`KANDY`) | `20261112 - 4th step.xlsx` -> `ot` (116 rows) | **Observed in sample** (7 `#N/A` rows later removed before Stage 5) |
| **Stage 5: Outbound Master & Detail Generation** | Filter out `#N/A` rows (leaving 109 detail rows across 14 Load IDs), attach inventory `GEN_ATTRIBUTE_VALUE1..11` and `ORDER_UOM`, deduplicate Master rows | `4th step` `ot` (or `3rd step` + `ITEM_MASTER` + Inventory Report) + explicit Delivery Date, Arrival Date, Week, Pick Label, Route, Job ID | `SGL SO Pick - JOB ID -17248 5th step.xlsx` -> `OutBound MASTER` (14 orders) & `OutBound Detail` (109 lines) | **Partially verified from VBA & sample** (see Section 5 & 6 for manual steps and `17248` vs `17247` mismatch) |
| **Stage 6: Middleware Allocation, Summary & Stickers** | Join Koober allocation report (`Pick Location`, `Quantity`) with `OutBound Detail`, generate QR images and route stickers | `Allocation_Monitoring 6 th step.xlsx` -> `Sheet1` (843 rows; 108 match the 14 Load IDs) + `OutBound Detail` | `SGL SO Pick - JOB ID -17248 5th step.xlsx` -> `Summary` (108 rows + QR drawings) & `Sticker` (341 active rows + 13 blank template rows) | **Observed in sample; macros (`SGL QR`, `SGL ROUTE`) missing** |

---

## 3. Required Columns and Matching Keys

### Stage 1 -> Stage 2 (`CUSTOMER REQ - 1st.xlsx` -> `OB_REQUEST`)
- **Stage 1 (`Sheet1`) Required Columns**:
  - `Requested Location` (Col D, e.g. `SGPSL`)
  - `Item Code` (Col F, e.g. `CNDWM721058SN`)
  - `Approved Qty` (Col G, integer/decimal > 0)
  - `Route Seq` (Col H, integer sequence `1..14`, looked up from `Sheet2` by `Requested Location`)
- **Generated Load ID (`Request No` / `Approved No`)**:
  - Format: `{Requested Location}-{YYMMDD}-{Route Seq}` (e.g. `SGPSL-261113-1`).
  - Every one of the 107 rows in `CUSTOMER REQ - 1st.xlsx` maps 1:1 in row order to `Sheet1` of `DEEP SOUTH ... 2 step.xlsx` (`Request No`, `Requested Location`, `Item Code`, `Sum of Approved Qty`, `Route Seq`).

### Stage 3 (`OB_Hasitha` Variant Expansion)
- **`OB_REQUEST` Required Columns**:
  - Col A: `Request No` (or `Approved No` / `Load ID`)
  - Col B: `Requested Location` (or `Req Location`)
  - Col C: `Item Code`
  - Col D: `Sum of Approved Qty` (or `Req Qty` / `Approved Qty`)
  - Col E: `Route Seq` (or `route sq`)
- **`ITEM_MASTER` Required Columns**:
  - Col C (`Display Item Number`): matching key for base and suffixed item codes.
  - Col G (`UOM`): unit of measure (always `NOS` in sample; looked up in `b_02_ob` via `=XLOOKUP(L2,ITEM_MASTER!C:C,ITEM_MASTER!G:G)`).
- **`IM` Required Columns**:
  - Col A (`Item `): list of variant suffixes in rows `A2:A6`: `["-IN", "-CA", "-CS", "-M", "-BB"]`.

### Stage 4 & 5 (Inventory & Prepared Order Matching)
- **Prepared Sales Order (`20261112 - 4th step.xlsx` -> `ot`) Columns**:
  - `Job Id`, `Approved No`, `Req Location`, `Route`, `Item Code`, `Req Qty`, `route sq`, `COMMENTS`.
- **Inventory Report (`Inventory_Report 3rd.xlsx`) Required Columns**:
  - `Display Item Number` (Col AY / Col 51; in VBA `CopyInventory`, `Item Number` Col F has `"SGL-"` or display code, while `Display Item Number` holds the unprefixed item code).
  - `Status` (Col L), `Actual Qty` (Col I), `Unavailable Qty` (Col J), `Order Number` (Col AG / Col 33).
  - 11 Generic Attributes (Cols T..AD / Cols 20..30): `Color`, `Size`, `Style`, `Supplier`, `Plant`, `Client So`, `Client So Line`, `Po Cust Dec`, `Customer Ref Number`, `Item Id`, `Invoice Number 1`.

---

## 4. Exact AC Indoor/Outdoor Variant Rules & Quantity Handling

### Verified from VBA (`InsertVariantsUsingRequamentData` in `SGL macro code.txt`, lines 1080–1138)
1. **Bottom-to-Top Iteration**: The macro loops `i = lastRowPick To 2 Step -1` over `OB_REQUEST` (where `baseCode = Trim(wsPick.Cells(i, "C").Value)`).
2. **Suffix List (`IM` Sheet)**: Reads `variantList = wsIM.Range("A2:A" & lastRowIM).Value`, which contains `["-IN", "-CA", "-CS", "-M", "-BB"]` in order.
3. **Exact Lookup in `ITEM_MASTER`**: For each non-empty suffix in `variantList`, constructs `variantCode = baseCode & Trim(variantList(j, 1))` and searches `ITEM_MASTER` Column C (`Display Item Number`) with `LookAt:=xlWhole`.
4. **Row Insertion & Quantity Preservation**:
   - Maintaining `insertRow = i + 1` (incremented after each match), inserts a new row immediately below row `i` in `IM` suffix order.
   - Copies columns `A:B` (`Request No`, `Requested Location`) and `D:T` (`Sum of Approved Qty`, `Route Seq`, etc.) **unchanged** from the parent row `i`.
   - Sets Column C (`Item Code`) to `variantCode` and highlights the inserted row light blue (`RGB(173, 216, 230)` / `#ADD8E6`).
   - **Quantity is preserved 1:1**: If a parent row requests quantity `Q` of an AC unit, each inserted variant row also receives quantity `Q`.

### Critical Finding from Sample Data (Non-AC False Positives in `ITEM_MASTER`)
- Because `InsertVariantsUsingRequamentData` checks **every** item against `ITEM_MASTER` without filtering by category (`AC`), any non-AC item that happens to have a suffixed code in `ITEM_MASTER` also gets expanded in Step 3:
  - In the sample (`OB_REQUEST`, 107 base rows), **9 rows** were inserted (total 116 rows):
    - **3 genuine AC indoor unit rows**:
      - Row 93: `HNACIN18TW4RGSKG02WP-IN` (Qty 1, Load `SGNTB-261113-12`)
      - Row 98: `PNACINSTEU18AXYXW8-IN` (Qty 1, Load `SGNTB-261113-12`)
      - Row 101: `HNACIN24TW4RXTKG00WP-IN` (Qty 1, Load `SGNTB-261113-12`)
    - **6 Rice Cooker (`PNCKRC...`) rows** that had `-IN` entries in `ITEM_MASTER` (`PANASONIC BRAND ELECTRIC RICE COOKER`):
      - Rows 13, 41, 44, 79, 107: `PNCKRCSRG28-IN` (Qtys 2, 3, 4, 3, 3)
      - Row 48: `PNCKRCSR3NAPNK-IN` (Qty 1, Load `SGDGN-261113-6`)
- **What happened in Step 4 (`20261112 - 4th step.xlsx`) and Step 5 (`SGL SO Pick - JOB ID -17248 5th step.xlsx`)**:
  - In Inventory (`Inventory_Report 3rd.xlsx`), `HNACIN18TW4RGSKG02WP-IN`, `PNACINSTEU18AXYXW8-IN`, and `HNACIN24TW4RXTKG00WP-IN` exist with available stock (`COMMENTS = "NO ISSUE"` in Step 4) and are **kept** in Step 5 `OutBound Detail`.
  - Neither `PNCKRCSRG28-IN` nor `PNCKRCSR3NAPNK-IN` exists in the Inventory Report (`0` rows). Furthermore, `PNCKRCSR3NAPNK` (row 47) only has 7 inventory rows with `Client So = "ONLINE"` (0 normal stock rows where `Client So = "NA"`).
  - Consequently, in Step 4 `20261112 - 4th step.xlsx`, those **7 rows** (the 5 `PNCKRCSRG28-IN` rows, plus `PNCKRCSR3NAPNK` and `PNCKRCSR3NAPNK-IN`) are marked `#N/A` in `COMMENTS`, and all 7 are **excluded** from Step 5 `OutBound Detail` (`116 - 7 = 109` rows).
  - By contrast, the 2 rows marked `BACK ORDERED` in Step 4 (Row 2 `CNDWM721058SN` Qty 1 and Row 10 `SGLCKSS2BLP` Qty 3) **are included** in Step 5 `OutBound Detail` (and later show `Allocated QTY = 0, Locations = "Not Available"` in Step 5 `Summary`).

---

## 5. Inventory Attribute Mapping & Duplicate-Match Behaviour

### Inventory Columns to `OutBound Detail` `GEN_ATTRIBUTE_VALUE1..11`
Both serial flows and Sales Order map Inventory Report columns `T` through `AD` (columns 20–30) to `OutBound Detail` columns `AB` through `AL` (`GEN_ATTRIBUTE_VALUE1` to `GEN_ATTRIBUTE_VALUE11`):

| OutBound Detail Column | Inventory Report Header | VBA `PICK` Lookup Source (`AddFormulasToPICK`) | Observed Value in 5th Step Sample (`109` rows) |
| :--- | :--- | :--- | :--- |
| `GEN_ATTRIBUTE_VALUE1` (Col AB) | `Color` (Col T) | Supplied in `PICK` Col F (part of key `C-F-G-J`) | Always `1` across all 109 sample rows |
| `GEN_ATTRIBUTE_VALUE2` (Col AC) | `Size ` / `Size` (Col U) | Supplied in `PICK` Col G (part of key `C-F-G-J`) | Model/size string from inventory (e.g., `CATL721058SN`, `32A4Q`, `FA75TL`, `AS-18TW4RGSKG02EWP`) |
| `GEN_ATTRIBUTE_VALUE3` (Col AD) | `Style` (Col V) | `=XLOOKUP(T2, INVENTORY!BI:BI, INVENTORY!V:V)` | Always `"NA"` |
| `GEN_ATTRIBUTE_VALUE4` (Col AE) | `Supplier` (Col W) | `=XLOOKUP(T2, INVENTORY!BI:BI, INVENTORY!W:W)` | Always `"NA"` |
| `GEN_ATTRIBUTE_VALUE5` (Col AF) | `Plant` (Col X) | Supplied in `PICK` Col J (part of key `C-F-G-J`) | Always `"GOD"` |
| `GEN_ATTRIBUTE_VALUE6` (Col AG) | `Client So` (Col Y) | `=XLOOKUP(T2, INVENTORY!BI:BI, INVENTORY!Y:Y)` | Always `"NA"` (Normal stock; `"ONLINE"` is excluded for normal route picks) |
| `GEN_ATTRIBUTE_VALUE7` (Col AH) | `Client So Line` (Col Z) | `=XLOOKUP(T2, INVENTORY!BI:BI, INVENTORY!Z:Z)` | Always `"NA"` |
| `GEN_ATTRIBUTE_VALUE8` (Col AI) | `Po Cust Dec` (Col AA) | `=XLOOKUP(T2, INVENTORY!BI:BI, INVENTORY!AA:AA)` | Always `"NA"` |
| `GEN_ATTRIBUTE_VALUE9` (Col AJ) | `Customer Ref Number` (Col AB) | `=XLOOKUP(T2, INVENTORY!BI:BI, INVENTORY!AB:AB)` | Always `"NA"` |
| `GEN_ATTRIBUTE_VALUE10` (Col AK) | `Item Id` (Col AC) | `=XLOOKUP(T2, INVENTORY!BI:BI, INVENTORY!AC:AC)` | Always `"NA"` |
| `GEN_ATTRIBUTE_VALUE11` (Col AL) | `Invoice Number 1` (Col AD) | `=XLOOKUP(T2, INVENTORY!BI:BI, INVENTORY!AD:AD)` | Always `"NA"` |

### Duplicate-Match & Filtering Behaviour (Code Evidence vs. Inferred Sample Rules)
1. **Verified in VBA (`b_01_import_data` in `SGL macro code.txt`)**:
   - `DeleteRowsIfConditionMet` (lines 153–179) loops over `INVENTORY` and deletes rows where Column `BG` (`ws.Cells(i, "BG").Value > 0`).
     - **Important Column-Index Discrepancy**: In the 60-column `Inventory_Report 3rd.xlsx` (and the 3rd-step `INVENTORY` sheet), Column **33 (`AG`)** is `"Order Number"`, whereas Column **59 (`BG`)** is `"Pick Id"`. Thus, the VBA code literally checks `Pick Id > 0` (Column `BG`), NOT `"Order Number"` (Column `AG`). Any check on `"Order Number"` is an additional inference, whereas `Pick Id > 0` is directly verified from line 171 of `SGL macro code.txt`.
   - `AddConcatenateToInventory` (lines 180–204) creates composite key `BI = CONCATENATE(F2, "-", T2, "-", U2, "-", X2)` (`Item Number - Color - Size - Plant`).
   - `AddFormulasToPICK` (lines 431–475) uses `XLOOKUP(T2, INVENTORY!BI:BI, ...)` which expects the portal export (`PICK` sheet) to already supply `Color` (Col F), `Size` (Col G), and `Plant` (Col J), and looks up `Style` (Col V), `Supplier` (Col W), and `Client So`..`Invoice Number 1` (Cols Y..AD) from the **first matching row** in `INVENTORY`.
2. **Inferred from Sample Workbooks & `SGL MAPPING.xlsm` (NOT in `SGL macro code.txt`)**:
   - In the `OB_Hasitha` / 4th-step / 5th-step sample workflow, the input request (`CUSTOMER REQ - 1st.xlsx` / `OB_REQUEST`) only supplies `Item Code` and `Qty`—it does **not** supply `Color`, `Size`, or `Plant`.
   - `SGL MAPPING.xlsm` (`SALES ORDER PICK` row 7) notes: *"1st filling these columns manually to outbound details sheet - DISPLAY_ORDER_NMBER(Load ID) - DISPLAY_ITEM_NUMBER - QTY after that run the macro to get from which location online or normal"*. That external macro is **not** included in `SGL macro code.txt`.
   - Comparing `Inventory_Report 3rd.xlsx` against `SGL SO Pick - JOB ID -17248 5th step.xlsx` (`OutBound Detail`) shows that the sample output always has `GEN_ATTRIBUTE_VALUE1 (Color) = "1"`, `GEN_ATTRIBUTE_VALUE5 (Plant) = "GOD"`, `GEN_ATTRIBUTE_VALUE6 (Client So) = "NA"`, and `GEN_ATTRIBUTE_VALUE3,4,7..11 = "NA"`.
   - **Why `preferred_matches` (`Plant="GOD"`, `Client So="NA"`, `Color="1"`, `Style..Invoice="NA"`) is an INFERRED rule, not a verified code rule**:
     - Because the external `"online or normal"` macro is absent from the repository, narrowing inventory candidates to `Plant="GOD"`, `Client So="NA"`, `Color="1"`, `Supplier="NA"` is an **inferred heuristic observed from the 5th-step example**, not a rule verified from VBA code.
     - Furthermore, when an item has multiple distinct attribute tuples in `Inventory_Report 3rd.xlsx` (even within normal stock, such as `SGLAFRYID3401A` having `Size="ID3401A"` and `Size="32TF7ASN"`, or items having both `Supplier="NA"` and `Supplier="SGEPL-DO-..."` / `Color="NO FIFO"`), the operator must be shown all matching inventory attribute tuples and explicitly choose the intended tuple if more than one eligible normal tuple exists.
3. **Why `CNDWM721058SN` and `SGLCKSS2BLP` Were Marked `BACK ORDERED` in Step 4 and `Not Available` in Step 5 `Summary` (Evidence Audit — Unverified Hypotheses)**:
   - An earlier draft stated that their `GOD/NA` rows had `Order Number` / `Pick Id > 0`. Direct inspection of `Inventory_Report 3rd.xlsx` disproves that claim:
     - `CNDWM721058SN` has **2** rows with `Status="Available"`, `Plant="GOD"`, `Client So="NA"`, `Pick Id=0`, and empty `Order Number`: Row 3 (`Location Id = "2G-01-01"`, Qty 1) and Row 7031 (`Location Id = "SAUNP"`, Qty 1).
     - `SGLCKSS2BLP` has **4** rows with `Status="Available"`, `Plant="GOD"`, `Client So="NA"`, `Pick Id=0`, and empty `Order Number`: Row 7103 (`Location Id = "SAUNP"`), Row 7230 (`Location Id = "SGL-3G-DM"`), Row 7764 (`Location Id = "SGL-TOBE-CHECK"`), and Row 12625 (`Location Id = "W3M-12-06-04"`, `Supplier = "SGEPL-DO-25-01119"`).
   - In `Allocation_Monitoring 6 th step.xlsx` (Col R `Pick Rule`), the WMS allocation procedure is named `"usp_PkSampleOrderAlloc"`. However, **neither the SQL source code of `usp_PkSampleOrderAlloc` nor an authoritative WMS location/zone rule table has been supplied in the workspace**.
   - Therefore, any explanation of why `usp_PkSampleOrderAlloc` allocated `0` units for `CNDWM721058SN` and `SGLCKSS2BLP` (for example, hypothesizing that `SAUNP`, `SGL-3G-DM`, `SGL-TOBE-CHECK`, or `2G-01-01` are excluded by the stored procedure, or that `Supplier = "SGEPL-DO-25-01119"` failed an exact attribute match) is strictly an **unverified hypothesis**, not a verified rule.
   - **Scope Boundary**: No location-prefix filtering is applied in the TypeScript validator. Furthermore, **matching a `Plant="GOD"` / `Client So="NA"` attribute tuple (a sample-derived assumption) or passing row checks in this tool does NOT guarantee WMS wave allocation by `usp_PkSampleOrderAlloc` or middleware acceptance**.
4. **Aggregate Stock Consumption Across Repeated Lines and Multiple Load IDs**:
   - In Sales Order requests, the same `Item Code` frequently appears across multiple outlet Load IDs (or even twice within the same Load ID, such as `SGLWMFA75TL` appearing twice in `SGNTB-261113-12` with Qty 5 + Qty 5 = 10, and 10 times across all Load IDs for a total of 37 units).
   - Available stock for a selected `(Item Code, Attribute Tuple)` pool is **shared across the entire request**. Each included line consumes its requested quantity from the shared available balance in row order; if cumulative requested quantity exceeds the tuple's available stock, the line where exhaustion occurs (and subsequent lines for that item/tuple) must be flagged as exceeding available stock / backordered.

---

## 6. Master and Detail Field Mappings (`OutBound MASTER` & `OutBound Detail`)

### `OutBound MASTER` (101 Columns — identical header schema to `barcode` and `month_end`)

| Field Name | Col | Value / Rule in Sales Order (`5th step.xlsx`) | Source / Verification Status |
| :--- | :--- | :--- | :--- |
| `PROCESSING_CODE` | D (4) | `"NEW"` | Verified (`FillFixedValues_OutBoundMASTER` & sample) |
| `WH_ID` | E (5) | `"ESKD"` | Verified (`FillFixedValues_OutBoundMASTER` & sample) |
| `CLIENT_CODE` | F (6) | `"SGL"` | Verified (`FillFixedValues_OutBoundMASTER` & sample) |
| `DISPLAY_ORDER_NUMBER` | H (8) | `Load ID` (e.g. `"SGPSL-261113-1"`) — unique per outlet load in first-seen order | Verified (`CopyHJPICKLPS_To_OutBoundMASTER` & sample) |
| `STORE_ORDER_NUMBER` | I (9) | `Load ID` (cached value of `=H{row}`) | Verified (`CopyHJPICKLPS_To_OutBoundMASTER` & sample) |
| `ORDER_TYPE` | J (10) | `"Sales Orders"` (note plural, vs `"Sample Orders"` in Barcode/Month End) | Verified (`FillFixedValues_OutBoundMASTER` & sample) |
| `CUSTOMER_PO_NUMBER` | L (12) | `Load ID` (cached value of `=H{row}`) | Verified (`CopyHJPICKLPS_To_OutBoundMASTER` & sample) |
| `LOAD_ID` | N (14) | `Load ID` (cached value of `=H{row}`) | Verified (`CopyHJPICKLPS_To_OutBoundMASTER` & sample) |
| `ARRIVE_DATE` | X (24) | Explicit arrival `date` (`2025-09-17` in sample; `=TODAY()` in VBA macro) | Verified (Explicit input required per project rules) |
| `BACKORDER` | AD (30) | `"N"` | Verified (`FillFixedValues_OutBoundMASTER` & sample) |
| `SHIP_TO_NAME` | AK (37) | `f"DD:{delivery_date:%m/%d/%Y}"` (e.g. `"DD:11/17/2026"`) | Observed in sample & `SGL MAPPING.xlsm` (explicit input) |
| `SHIP_TO_ADDR1` | AL (38) | `week` (integer `1..53`, e.g. `47`) | Observed in sample & `SGL MAPPING.xlsm` (explicit input) |
| `SHIP_TO_ADDR2` | AM (39) | `pick_label` (e.g. `"ROUTE PICK"`) | Observed in sample & `SGL MAPPING.xlsm` (explicit input) |
| `SHIP_TO_ADDR3` | AN (40) | `Route` (e.g. `"KANDY"`) | Observed in sample & `SGL MAPPING.xlsm` |
| `SHIP_TO_CITY` | AO (41) | `Requested Location` / Outlet code (e.g. `"SGPSL"`) | Observed in sample & `SGL MAPPING.xlsm` |
| `SHIP_TO_ZIP` | AQ (43) | `Job ID` (`17248` from 4th step `ot` Col A and 5th step filename vs `17247` in 5th step `OutBound MASTER` Col AQ) | **Intentional sample difference #1**: Supply `17248` for the sample request; `17247` in the reference Master sheet is an unresolved sample discrepancy |
| `PARTIAL_ORDER_FLAG` | CC (81) | `"Y"` in 5th step sample (`"N"` in VBA `FillFixedValues_OutBoundMASTER`) | Observed `"Y"` in all 5th step sample workbooks (Barcode, Month End, Sales Order) |
| `SAT_DELIVERY_FLAG` .. `INSURANCE_FLAG`, `SHIP_TO_RESIDENTIAL_FLAG` | CL..CR, CT | `"N"` | Verified (`FillFixedValues_OutBoundMASTER` & sample) |

### `OutBound Detail` (39 Columns — identical header schema to `barcode`)

| Field Name | Col | Value / Rule in Sales Order (`5th step.xlsx`) | Source / Verification Status |
| :--- | :--- | :--- | :--- |
| `PROCESSING_CODE` | E (5) | `"NEW"` | Verified (`FillFixedValues_OutBoundDetail` & sample) |
| `WH_ID` | F (6) | `"ESKD"` | Verified (`FillFixedValues_OutBoundDetail` & sample) |
| `CLIENT_CODE` | G (7) | `"SGL"` | Verified (`FillFixedValues_OutBoundDetail` & sample) |
| `DISPLAY_ORDER_NMBER` | I (9) | `Load ID` (e.g. `"SGPSL-261113-1"`) | Verified (`CopyHJPICKLPS_To_OutBoundDetail_Final` & sample) |
| `LINE_NUMBER` | J (10) | Sequential integer `1..109` (`FillFixedValues_OutBoundDetail` `i - 1`); 5th-step reference workbook has `1..116` with 7 gaps (`12, 41, 45, 49, 50, 82, 111`) where the 7 `#N/A` rows were manually deleted after numbering | **Intentional sample difference #2**: Clean generation numbers lines sequentially `1..109` without deleted-row gaps |
| `ITEM_NUMBER` | K (11) | Header is `"ITEM_NUMBER"` in `schemas.json` and 3rd-step `OutBound Detail` (cell values are blank/`None`); in the 5th-step reference workbook, header cell `K1` was accidentally cleared to `None` | **Intentional sample difference #3**: Preserves standard `"ITEM_NUMBER"` header in `K1` per middleware schema |
| `DISPLAY_ITEM_NUMBER` | L (12) | Item code (including expanded `-IN` suffix where applicable) | Verified (`CopyHJPICKLPS_To_OutBoundDetail_Final` & sample) |
| `CUST_PART` | N (14) | `None` (blank in Sales Order; holds Pallet ID in Barcode) | Verified from sample & VBA |
| `QTY` | P (16) | Requested quantity (`Req Qty` / `Sum of Approved Qty`, e.g. `1..10`) | Verified (`CopyHJPICKLPS_To_OutBoundDetail_Final` & sample) |
| `ORDER_UOM` | X (24) | `"NOS"` (looked up from `ITEM_MASTER` Col G `UOM` by `Display Item Number`) | Verified (`AddXLookupToPICK_AndFillDown` & sample) |
| `GEN_ATTRIBUTE_VALUE1..11` | AB..AL (28..38) | Inventory attributes `Color`..`Invoice Number 1` formatted as strings | Verified from sample & VBA |

---

## 7. Verification Classification Summary

### A. Verified from Code & Confirmed by Sample Data
1. **Variant Expansion (`InsertVariantsUsingRequamentData`)**: Loops bottom-to-top over `OB_REQUEST`, checks suffixes from `IM` (`-IN`, `-CA`, `-CS`, `-M`, `-BB`) against `ITEM_MASTER!C:C` (`Display Item Number`), inserts matching variant rows immediately below the base item, and preserves `Request No`, `Requested Location`, `Sum of Approved Qty`, and `Route Seq`.
2. **Stage 1 -> Stage 2 Load ID Generation**: `Request No` (`Approved No`) is constructed as `{Requested Location}-{YYMMDD}-{Route Seq}`, where `Route Seq` is looked up from `Sheet2` by `Requested Location`.
- **Order UOM Lookup (`AddXLookupToPICK_AndFillDown`)**: `ORDER_UOM` is looked up from `ITEM_MASTER` Column G (`UOM`) using `DISPLAY_ITEM_NUMBER` against `ITEM_MASTER` Column C (`Display Item Number`). In the 3rd-step sample (`ITEM_MASTER`, 874 items), 7 item codes present in the request (`PANTV43E3FQ`, `SGLIRSGLIRES898`, `SGLIRSGLIRES2068`, `HNTV32Q5S`, `SGLIRSGLIRES128`, `PANTV55Q4H`, `PANTV32E3ER`, totaling 21 request rows) are absent from `ITEM_MASTER` but exist in `Inventory_Report 3rd.xlsx` with `Uom = "NOS"` and receive `ORDER_UOM = "NOS"` in the 5th-step `OutBound Detail`.
4. **Unallocated Inventory Filtering (`DeleteRowsIfConditionMet`)**: Inventory rows with `Pick Id > 0` (Column BG in the 60-column report) or `Status != "Available"` are excluded from available stock.
5. **Master Deduplication**: `OutBound MASTER` contains one row per distinct `DISPLAY_ORDER_NUMBER` (`Load ID`) in order of appearance, with `STORE_ORDER_NUMBER`, `CUSTOMER_PO_NUMBER`, and `LOAD_ID` equal to `DISPLAY_ORDER_NUMBER` and `ORDER_TYPE = "Sales Orders"`.

### B. Observed Only in Examples (Not Present in `SGL macro code.txt`)
1. **Elimination of False-Positive Non-AC Variants & `#N/A` Items**: `InsertVariantsUsingRequamentData` expands `PNCKRCSRG28-IN` (5 rows) and `PNCKRCSR3NAPNK-IN` (1 row) because those codes exist in `ITEM_MASTER`, even though `SGL MAPPING.xlsm` states *"Identifying the AC items from Customer request file ... to identify the AC indoor/ Out door units"*. In Step 4 (`20261112 - 4th step.xlsx`), those 6 rows plus `PNCKRCSR3NAPNK` (which has only `ONLINE` stock, no `Client So = "NA"` stock) evaluate to `#N/A` in `COMMENTS` and are manually deleted after line numbers `1..116` were assigned (leaving 109 rows in Step 5 with line number gaps at `12, 41, 45, 49, 50, 82, 111`).
2. **Normal vs. Online Inventory Attribute Selection**: `SGL MAPPING.xlsm` states *"run the macro to get from which location online or normal"*. That macro is not in `SGL macro code.txt`, but the 5th step sample consistently selects the unique attribute tuple from `Inventory_Report 3rd.xlsx` where `Plant = "GOD"`, `Client So = "NA"` (normal stock, not `"ONLINE"`), `Color = "1"`, and `Supplier = "NA"`.
3. **Inclusion of `BACK ORDERED` / Stock-Shortfall Rows in `OutBound Detail` (Non-Blocking Warning vs. Blocking Errors)**:
   - **Evidence from Sample Workbooks**: In Step 4 (`20261112 - 4th step.xlsx` -> `ot`), Row 2 (`CNDWM721058SN`, Req Qty 1) and Row 10 (`SGLCKSS2BLP`, Req Qty 3) are annotated `COMMENTS = "BACK ORDERED"`. Unlike the 7 rows annotated `#N/A` (which were removed prior to Step 5), both `CNDWM721058SN` and `SGLCKSS2BLP` **are included** in Step 5 (`SGL SO Pick - JOB ID -17248 5th step.xlsx` -> `OutBound Detail` rows 2 and 10), and subsequently appear in Step 5 `Summary` with `Allocated QTY = 0, Locations = "Not Available"`.
   - **Why Only 1 Row (`SGLCKSS2BLP`) Triggers an Inventory-Report Stock Shortfall Warning**:
     - For `SGLCKSS2BLP` (Req Qty 3), `Inventory_Report 3rd.xlsx` contains 2 unallocated (`Pick Id == 0`, empty `Order Number`) rows matching the standard normal tuple (`Color="1"`, `Size="SS2B"`, `Plant="GOD"`, `Client So="NA"`, `Supplier="NA"`), plus 4 allocated rows (`Pick Id > 0`). Because `2 unallocated < 3 requested`, `validateSales` records a stock shortfall of `1` (`stock_before_line = 2`, `stock_after_line = 0`, `stock_shortfall = 1`).
     - For `CNDWM721058SN` (Req Qty 1), `Inventory_Report 3rd.xlsx` contains 2 unallocated (`Pick Id == 0`) rows matching the standard normal tuple (`Color="1"`, `Size="CATL721058SN"`, `Plant="GOD"`, `Client So="NA"`, `Supplier="NA"`). Because `2 unallocated >= 1 requested`, the Inventory Report alone shows sufficient unallocated stock (`stock_before_line = 2`, `stock_after_line = 1`, `stock_shortfall = 0`), even though Step 4 labeled it `BACK ORDERED` and the external WMS (`usp_PkSampleOrderAlloc`) later allocated `0` units.
   - **Code Trace (`frontend/src/excel/validate.ts` & `frontend/src/excel/export.ts`)**:
     - In `frontend/src/excel/validate.ts` (`validateSales`), when an included row matches an eligible attribute tuple (`status == "matched"`) but `stock_before_line < qty_int`, the validator appends `"Backordered / insufficient remaining unallocated stock for selected tuple ..."` to `row["issues"]` and increments `result["backordered"]`.
     - Both `frontend/src/excel/validate.ts` (`blocking_issues = [i for i in issues if not i.startswith("Backordered")]`) and `frontend/src/excel/export.ts` (`outbound`: `blocking = [issue for issue in row["issues"] if not issue.startswith("Backordered")]`) treat stock shortfalls as **non-blocking warnings** (consistent with Step 5 `OutBound Detail` including backordered rows so the WMS can record the order line and attempt allocation), whereas `not_found`, `no_normal_stock`, `ambiguous_attributes`, missing metadata (`Load ID`, `Route`, `Job ID`), or incomplete generic attributes are **blocking errors** that prevent outbound export until resolved or excluded.
   - **UI Distinction**: The Sales Order UI distinguishes four separate counts so "outbound eligible" is never confused with "stock available" or "guaranteed WMS allocation":
     1. **Total evaluated rows** (`request_rows`: 116 after variant expansion)
     2. **Matched / Eligible for outbound export** (`included_ready`: rows with an unambiguous/selected attribute tuple that will be written to `OutBound Detail`, including any with stock shortfalls)
     3. **Stock shortfall warnings** (`backordered`: included rows whose cumulative requested quantity exceeds unallocated `Pick Id == 0` inventory for their selected attribute tuple, e.g., `1` row `SGLCKSS2BLP` in the sample)
     4. **Unresolved blocking rows** (`unresolved`: rows requiring tuple selection or explicit exclusion before export is enabled, plus the count of `excluded` rows)
4. **Post-Allocation `Summary` and `Sticker` Sheets**:
   - `Sheet1` in `5th step.xlsx` is an Excel PivotTable (`xl/pivotTables/pivotTable1.xml`) summarizing `OutBound Detail` (`DISPLAY_ORDER_NMBER`, `DISPLAY_ITEM_NUMBER`, `GEN_ATTRIBUTE_VALUE1`, `GEN_ATTRIBUTE_VALUE2`, `Sum of QTY`). Notice that in Load `SGNTB-261113-12`, `SGLWMFA75TL` appears twice in `OutBound Detail` (line 84 with qty 5 and line 90 with qty 5), which the PivotTable collapses into a single row (`Sum of QTY = 10`), reducing 109 detail rows to 108 summary rows.
   - `Summary` joins those 108 grouped order-item lines with `Allocation_Monitoring 6 th step.xlsx` (`Col U` key `{Load ID}-{Item Number}`, `Col V` aggregated `Pick Location(Quantity)` string) and embeds 324 PNG QR code images (`QR_B_2..109`, `QR_A_2..109`, `QR_H_2..109`).
   - `Sticker` generates one row per unit for each Load ID (`1-N`..`N-N`), where `Route Code = "KAND"`, `Total QTY = 341`, and Load `SGPSL-261113-1` has 21 stickers (25 ordered units minus the 4 backordered units from `CNDWM721058SN` (1) and `SGLCKSS2BLP` (3)).

### C. Unresolved Business Rules & Missing Inputs
1. **Job ID `17248` vs `17247` Mismatch**: The 4th step sheet (`20261112 - 4th step.xlsx` -> `ot` Col A) and 5th step filename specify Job ID `17248`, whereas `OutBound MASTER` Col AQ (`SHIP_TO_ZIP`) in `SGL SO Pick - JOB ID -17248 5th step.xlsx` contains `17247` on all 14 rows. Treated as unresolved sample data; `Job Id` must be provided/verified explicitly rather than hardcoded.
2. **Route Lookup Source for Kandy Outlets**: The `Outlets` sheet in `5th step.xlsx` lists outlets for `Chilaw`, `Colombo`, `Jaffna`, and `Down South`, plus a validation list `"NO-ROUTE,COLOMBO,DOWN SOUTH,DEEP SOUTH,JAFFNA,CHILAW,KANDY"`, but contains **no rows mapping the 14 Kandy outlets (`SGPSL`, `SGNUE`, etc.) to `"KANDY"`**. Route must therefore be supplied in the prepared request (`Route` column) or explicitly by the user.
3. **Missing `PORTAL_EXPORT_FILE`**: The `b_01_import_data` macro imports from `D:\SGL_SO_PICK_CREATION\PORTAL_EXPORT_FILE\*.xlsx` (sheet `Worksheet`). No sample file for this path exists in the workspace.
4. **Missing `SGL QR` and `SGL ROUTE` Macros**: Referenced in `SGL MAPPING.xlsm` Rows 8–9 for generating the `Summary` QR images and `Sticker` sheet, but absent from `SGL macro code.txt` and `vbaProject.bin`.
5. **Ambiguous Attribute Fallback When Multiple Normal (`GOD`/`NA`) Attribute Tuples Exist**: For items where `Inventory_Report 3rd.xlsx` contains multiple distinct `Supplier` values (e.g. `SGLRC28MH` has `Supplier = "NA"` and `Supplier = "SGEPL-DO-25-00213"`), the sample always picks `Color = "1"` and `Supplier = "NA"`. Even after filtering to `Status = "Available"`, `Plant = "GOD"`, `Client So = "NA"`, `Color = "1"`, and `Supplier = "NA"`, item `SGLAFRYID3401A` (Load `SGKND-261113-5`, row 42) has **two** distinct `Size` values in `Inventory_Report 3rd.xlsx` (`"ID3401A"` and `"32TF7ASN"`, where `"32TF7ASN"` is a mis-tagged row from TV model `SGLTV32TF7ASN`). Our validation flags `SGLAFRYID3401A` as `ambiguous_attributes` with both candidate source rows rather than silently guessing.
