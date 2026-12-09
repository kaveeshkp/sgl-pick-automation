"""Generate outbound sheets and operator review reports from validated serial or Sales Order requests."""
from collections import defaultdict
from datetime import date
from decimal import Decimal, InvalidOperation
from io import BytesIO
import json
from pathlib import Path

from openpyxl import Workbook
from openpyxl.styles import Font, PatternFill

from backend.excel import ATTRIBUTE_LABELS, match_serials, read_table, text, validate_sales_order

SCHEMAS = json.loads(Path(__file__).with_name("schemas.json").read_text(encoding="utf-8"))


def _style_sheet(sheet, *, trusted_formulas=None):
    for row in sheet:
        for cell in row:
            if isinstance(cell.value, str):
                cell.data_type = "s"
    # Input strings remain literal (including strings starting with '='); only
    # formulas constructed by our exporter are restored as executable formulas.
    for address, formula in (trusted_formulas or {}).items():
        sheet[address] = formula
    for cell in sheet[1]:
        cell.font = Font(bold=True, color="FFFFFF")
        cell.fill = PatternFill("solid", fgColor="146647")
    sheet.freeze_panes = "A2"
    sheet.auto_filter.ref = sheet.dimensions


def _write_outbound_workbook(flow, master_rows, detail_rows):
    workbook = Workbook()
    workbook.remove(workbook.active)
    for name, data in [("OutBound MASTER", master_rows), ("OutBound Detail", detail_rows)]:
        sheet = workbook.create_sheet(name)
        headers = SCHEMAS[flow][name]
        sheet.append(headers)
        for row in data:
            sheet.append([row.get(header) for header in headers])
        _style_sheet(sheet)
    output = BytesIO()
    workbook.save(output)
    return output.getvalue()


def build_outbound(request_content, inventory_content, flow, delivery_date, arrival_date, week, pick_label):
    if not pick_label.strip():
        raise ValueError("Pick label is required")
    result = match_serials(request_content, inventory_content, flow)
    if not result["request_rows"] or result["matched"] != result["request_rows"]:
        raise ValueError("Resolve all serial and item matching issues before exporting")
    records = read_table(request_content, {"serial", "item code", "approved no", "job id", "req qty"},
                         {"serial1": "serial"})
    master_rows = {}
    detail_rows = []
    line_numbers = defaultdict(int)
    used_serials = set()
    for request, match in zip(records, result["rows"], strict=True):
        values = request["values"]
        load = text(values["approved no"])
        job = text(values["job id"])
        if not load or not job:
            raise ValueError(f"Load ID and Job ID required at row {request['row']}")
        try:
            quantity = Decimal(text(values["req qty"]))
        except InvalidOperation as error:
            raise ValueError(f"Invalid quantity at row {request['row']}") from error
        if not quantity.is_finite() or quantity != 1:
            raise ValueError(f"This serial export currently supports quantity 1 per row; review row {request['row']}")
        if match["serial"] in used_serials:
            raise ValueError(f"Serial requested more than once at row {request['row']}")
        used_serials.add(match["serial"])
        candidate = match["candidates"][0]
        try:
            available = Decimal(candidate["actual_qty"]) - Decimal(candidate["unavailable_qty"])
        except InvalidOperation as error:
            raise ValueError(f"Missing or invalid inventory quantity at row {candidate['row']}") from error
        if not available.is_finite() or available < quantity or candidate["stock_status"].lower() != "available":
            raise ValueError(f"Inventory row {candidate['row']} has insufficient available stock")
        if not candidate["pallet"] or any(not value for value in candidate["attributes"]):
            raise ValueError(f"Missing pallet or inventory attribute at inventory row {candidate['row']}")
        route = text(values.get("route")) or "NO-ROUTE"
        outlet = text(values.get("req location")) or "NO-OUTLET"
        master = {"PROCESSING_CODE": "NEW", "WH_ID": "ESKD", "CLIENT_CODE": "SGL",
                  "DISPLAY_ORDER_NUMBER": load, "STORE_ORDER_NUMBER": load,
                  "ORDER_TYPE": "Sample Orders", "CUSTOMER_PO_NUMBER": load, "LOAD_ID": load,
                  "ARRIVE_DATE": arrival_date, "BACKORDER": "N", "SHIP_TO_NAME": f"DD:{delivery_date:%m/%d/%Y}",
                  "SHIP_TO_ADDR1": week, "SHIP_TO_ADDR2": pick_label.strip(), "SHIP_TO_ADDR3": route,
                  "SHIP_TO_CITY": outlet, "SHIP_TO_ZIP": job, "PARTIAL_ORDER_FLAG": "Y"}
        for flag in ["SAT_DELIVERY_FLAG", "REGISTERED_MAIL_FLAG", "RESTRICTED_MAIL_FLAG", "COD_FLAG",
                     "COD_PAY_TYPE", "COD_OPTION", "INSURANCE_FLAG", "SHIP_TO_RESIDENTIAL_FLAG"]:
            master[flag] = "N"
        if load in master_rows and master_rows[load] != master:
            raise ValueError(f"Conflicting metadata for Load ID {load}")
        master_rows[load] = master
        line_numbers[load] += 1
        detail = {"PROCESSING_CODE": "NEW", "WH_ID": "ESKD", "CLIENT_CODE": "SGL",
                  "DISPLAY_ORDER_NMBER": load, "LINE_NUMBER": line_numbers[load],
                  "DISPLAY_ITEM_NUMBER": match["item"], "QTY": 1, "ORDER_UOM": "NOS",
                  "Pallet" if flow == "month_end" else "CUST_PART": candidate["pallet"]}
        detail.update({f"GEN_ATTRIBUTE_VALUE{i}": value for i, value in enumerate(candidate["attributes"], 1)})
        detail_rows.append(detail)
    return _write_outbound_workbook(flow, master_rows.values(), detail_rows)


def build_sales_order_outbound(request_content: bytes, inventory_content: bytes,
                               delivery_date: date, arrival_date: date,
                               week: int, pick_label: str,
                               item_master_content: bytes | None = None,
                               load_date: date | None = None,
                               route_override: str = "",
                               job_id_override: str = "",
                               resolutions: str | dict | None = None,
                               request_filename: str = "request.xlsx",
                               inventory_filename: str = "inventory.xlsx",
                               item_master_filename: str = ""):
    if not pick_label.strip():
        raise ValueError("Pick label is required")
    validation = validate_sales_order(
        request_content, inventory_content, item_master_content=item_master_content,
        load_date=load_date, expand_variants=True, resolutions=resolutions,
        request_filename=request_filename, inventory_filename=inventory_filename,
        item_master_filename=item_master_filename,
    )
    rows = validation["rows"]
    if not rows:
        raise ValueError("Sales Order request contains no rows")

    active_rows = []
    for row in rows:
        if row["status"] == "excluded":
            continue
        if row["status"] != "matched" or not row["selected_attributes"]:
            raise ValueError(
                f"Unresolved Sales Order item '{row['item']}' at row {row['row']} (status: {row['status']})"
            )
        blocking = [issue for issue in row["issues"] if not issue.startswith("Backordered")]
        if blocking:
            raise ValueError(f"Row {row['row']} ({row['item']}): {'; '.join(blocking)}")
        active_rows.append(row)

    if not active_rows:
        raise ValueError("No valid included Sales Order rows remain for export")

    master_rows = {}
    detail_rows = []
    for line_idx, row in enumerate(active_rows, 1):
        load = row["load_id"]
        outlet = row["outlet"]
        route = route_override.strip() or row["route"]
        job = job_id_override.strip() or row["job_id"]
        if not load:
            raise ValueError(f"Load ID required at row {row['row']}")
        if not route:
            raise ValueError(f"Route required at row {row['row']} (supply in workbook or Route field)")
        if not job:
            raise ValueError(f"Job ID required at row {row['row']} (supply in workbook or Job ID field)")
        qty = int(Decimal(row["qty"]))
        attrs = row["selected_attributes"]
        master = {
            "PROCESSING_CODE": "NEW",
            "WH_ID": "ESKD",
            "CLIENT_CODE": "SGL",
            "DISPLAY_ORDER_NUMBER": load,
            "STORE_ORDER_NUMBER": load,
            "ORDER_TYPE": "Sales Orders",
            "CUSTOMER_PO_NUMBER": load,
            "LOAD_ID": load,
            "LOAD_SEQ": row.get("sticker_sequence") or None,
            "ARRIVE_DATE": arrival_date,
            "BACKORDER": "N",
            "SHIP_TO_NAME": f"DD:{delivery_date:%m/%d/%Y}",
            "SHIP_TO_ADDR1": week,
            "SHIP_TO_ADDR2": pick_label.strip(),
            "SHIP_TO_ADDR3": route,
            "SHIP_TO_CITY": outlet,
            "SHIP_TO_ZIP": job,
            "PARTIAL_ORDER_FLAG": "Y",
        }
        for flag in ["SAT_DELIVERY_FLAG", "REGISTERED_MAIL_FLAG", "RESTRICTED_MAIL_FLAG", "COD_FLAG",
                     "COD_PAY_TYPE", "COD_OPTION", "INSURANCE_FLAG", "SHIP_TO_RESIDENTIAL_FLAG"]:
            master[flag] = "N"
        if load in master_rows and master_rows[load] != master:
            raise ValueError(f"Conflicting metadata for Load ID {load}")
        master_rows[load] = master

        detail = {
            "PROCESSING_CODE": "NEW",
            "WH_ID": "ESKD",
            "CLIENT_CODE": "SGL",
            "DISPLAY_ORDER_NMBER": load,
            "LINE_NUMBER": line_idx,
            "DISPLAY_ITEM_NUMBER": row["item"],
            "QTY": qty,
            "ORDER_UOM": row["uom"] or "NOS",
        }
        detail.update({f"GEN_ATTRIBUTE_VALUE{i}": value for i, value in enumerate(attrs, 1)})
        detail_rows.append(detail)

    return _write_outbound_workbook("sales_order", master_rows.values(), detail_rows)


def build_sales_order_review_report(request_content: bytes, inventory_content: bytes,
                                    item_master_content: bytes | None = None,
                                    load_date: date | None = None,
                                    resolutions: str | dict | None = None,
                                    request_filename: str = "request.xlsx",
                                    inventory_filename: str = "inventory.xlsx",
                                    item_master_filename: str = ""):
    validation = validate_sales_order(
        request_content, inventory_content, item_master_content=item_master_content,
        load_date=load_date, expand_variants=True, resolutions=resolutions,
        request_filename=request_filename, inventory_filename=inventory_filename,
        item_master_filename=item_master_filename,
    )
    wb = Workbook()
    wb.remove(wb.active)

    # 1. Decisions & Row Review Sheet
    ws_decisions = wb.create_sheet("Review Decisions")
    decision_headers = [
        "Row Key", "Source Workbook", "Sheet", "Source Row", "Row Type", "Parent Row", "Parent Item",
        "Load ID", "Outlet", "Item Code", "Requested Qty", "UOM", "Initial Status", "Final Status",
        "Resolution Action", "Operator Reason / Note", "Selected Tuple Key", "Inventory Source Rows",
        "Stock Before Line", "Stock After Line", "Shortfall Qty", *ATTRIBUTE_LABELS
    ]
    ws_decisions.append(decision_headers)
    for row in validation["rows"]:
        res = row["resolution"] or {}
        attrs = row["selected_attributes"] or [""] * len(ATTRIBUTE_LABELS)
        src_rows_str = ",".join(str(r) for r in row["selected_source_rows"][:20])
        if len(row["selected_source_rows"]) > 20:
            src_rows_str += f"... (+{len(row['selected_source_rows']) - 20} more)"
        ws_decisions.append([
            row["row_key"],
            row["source_workbook"],
            row["sheet"],
            row["row"],
            "Generated Variant" if row["is_variant"] else "Original Request",
            row["parent_row"] or "",
            row["variant_of"] or "",
            row["load_id"],
            row["outlet"],
            row["item"],
            row["qty_int"],
            row["uom"],
            row["base_status"],
            row["status"],
            res.get("action", "auto"),
            res.get("reason", row["actionable_reason"]),
            row["selected_tuple_key"] or "",
            src_rows_str,
            "" if row["stock_before_line"] is None else row["stock_before_line"],
            "" if row["stock_after_line"] is None else row["stock_after_line"],
            row["stock_shortfall"],
            *attrs,
        ])
    _style_sheet(ws_decisions)

    # 2. Quantity Summary by Load ID
    ws_load = wb.create_sheet("Summary by Load ID")
    ws_load.append(["Load ID", "Requested Rows", "Included Rows", "Excluded Rows",
                    "Requested Qty", "Included Qty", "Excluded Qty"])
    for entry in validation["summary_by_load"]:
        ws_load.append([
            entry["key"], entry["requested_rows"], entry["included_rows"], entry["excluded_rows"],
            entry["requested_qty"], entry["included_qty"], entry["excluded_qty"],
        ])
    _style_sheet(ws_load)

    # 3. Quantity Summary by Item
    ws_item = wb.create_sheet("Summary by Item")
    ws_item.append(["Item Code", "Requested Rows", "Included Rows", "Excluded Rows",
                    "Requested Qty", "Included Qty", "Excluded Qty"])
    for entry in validation["summary_by_item"]:
        ws_item.append([
            entry["key"], entry["requested_rows"], entry["included_rows"], entry["excluded_rows"],
            entry["requested_qty"], entry["included_qty"], entry["excluded_qty"],
        ])
    _style_sheet(ws_item)

    # 4. File Hashes & Audit Metadata
    ws_meta = wb.create_sheet("Audit Metadata")
    ws_meta.append(["Input Role", "Filename", "SHA-256 Hash"])
    ws_meta.append(["Customer Request", request_filename, validation["file_hashes"]["request"]])
    ws_meta.append(["Inventory Report", inventory_filename, validation["file_hashes"]["inventory"]])
    ws_meta.append(["Item Master", item_master_filename or "(embedded/none)", validation["file_hashes"]["item_master"]])
    _style_sheet(ws_meta)

    output = BytesIO()
    wb.save(output)
    return output.getvalue()
