"""Reconcile saved outbound demand and released-load allocation."""
from collections import defaultdict
from decimal import Decimal, InvalidOperation
from io import BytesIO
from datetime import date

from openpyxl import load_workbook
from openpyxl.drawing.image import Image
from openpyxl.utils import get_column_letter
from openpyxl.styles import PatternFill, Font
from openpyxl.workbook.properties import CalcProperties
import qrcode

from backend.excel import read_table, text
from backend.export import _style_sheet


def quantity(value):
    try:
        number = Decimal(text(value))
    except InvalidOperation as error:
        raise ValueError("Invalid quantity") from error
    if not number.is_finite() or number < 0 or number != int(number):
        raise ValueError("Sticker generation requires whole non-negative NOS quantities")
    return int(number)


def inspect_outbound_metadata(content, filename=""):
    # filename is retained for API compatibility; workbook values are authoritative.
    wb = load_workbook(BytesIO(content), read_only=True, data_only=True)
    try:
        rows = iter(wb["OutBound MASTER"].values)
        headers = next(rows)
        records = [dict(zip(headers, row)) for row in rows if any(v is not None for v in row)]
        jobs = sorted({text(r.get("SHIP_TO_ZIP")) for r in records if text(r.get("SHIP_TO_ZIP"))})
        arrivals = sorted({str(r.get("ARRIVE_DATE"))[:10] for r in records if r.get("ARRIVE_DATE")})
        warnings = []
        needs_job_id = len(jobs) != 1 or any(not text(r.get("SHIP_TO_ZIP")) for r in records)
        if needs_job_id:
            warnings.append("The workbook must have one confirmed Job ID.")
        for value in arrivals:
            try:
                if abs((date.today() - date.fromisoformat(value)).days) > 366:
                    warnings.append(f"Arrival date {value} is more than a year from today. Confirm before using it.")
            except ValueError:
                warnings.append(f"Check arrival date: {value}.")
        return {"job_ids": jobs, "needs_job_id": needs_job_id, "arrival_dates": arrivals, "warnings": warnings,
                "loads": [text(r.get("LOAD_ID")) for r in records],
                "needs_outlet_sequence": any(text(r.get("SHIP_TO_CITY")) in ("", "NO-OUTLET") and not text(r.get("LOAD_SEQ")) for r in records)}
    finally:
        wb.close()


def build_final_pick(outbound_content, allocation_content, route_code, report_complete=False,
                     outlet_sequence="", job_id_override="", arrival_date_override=None, *, qr_image_factory=None):
    if not report_complete:
        raise ValueError("Confirm the allocation report is complete for this job")
    wb = load_workbook(BytesIO(outbound_content), data_only=True)
    if not {"OutBound MASTER", "OutBound Detail"}.issubset(wb.sheetnames):
        raise ValueError("Upload the saved HighJump outbound workbook")

    def records(name):
        rows = iter(wb[name].values)
        headers = next(rows)
        return [dict(zip(headers, row)) for row in rows if any(v is not None for v in row)]

    masters = {}
    if outlet_sequence and (not str(outlet_sequence).isdigit() or int(outlet_sequence) < 1):
        raise ValueError("Outlet sequence must be a positive whole number")
    # Apply only explicit corrections to the retained output copy, never the source file.
    master_headers = {cell.value: cell.column for cell in wb["OutBound MASTER"][1]}
    for row_number in range(2, wb["OutBound MASTER"].max_row + 1):
        for name, value in (("SHIP_TO_ZIP", job_id_override), ("ARRIVE_DATE", arrival_date_override)):
            if value and name in master_headers:
                wb["OutBound MASTER"].cell(row_number, master_headers[name], value)
    for row in records("OutBound MASTER"):
        load = text(row.get("LOAD_ID"))
        if not load or load in masters:
            raise ValueError("Master must contain one unique row per Load ID")
        masters[load] = row
    demand = defaultdict(int)
    tuples = defaultdict(set)
    for row in records("OutBound Detail"):
        load, item = text(row.get("DISPLAY_ORDER_NMBER")), text(row.get("DISPLAY_ITEM_NUMBER"))
        if load not in masters or not item:
            raise ValueError("Detail has an unknown Load ID or missing item")
        if text(row.get("ORDER_UOM")).upper() != "NOS":
            raise ValueError("Sticker conversion is only defined for NOS units")
        attrs = tuple(text(row.get(f"GEN_ATTRIBUTE_VALUE{i}")) for i in range(1, 12))
        demand[(load, item, attrs)] += quantity(row.get("QTY"))
        tuples[(load, item)].add(attrs)
    if not demand:
        raise ValueError("Outbound workbook has no demand")
    if any(len(values) > 1 for values in tuples.values()):
        raise ValueError("Allocation cannot distinguish multiple attribute tuples for the same load/item")
    report = read_table(allocation_content, {"load id", "item number", "quantity", "pick location", "pick id"})
    allocated = defaultdict(int)
    locations = defaultdict(list)
    seen, source = set(), []
    for record in report:
        row = record["values"]
        load, item = text(row.get("load id")), text(row.get("item number"))
        if load not in masters:
            continue
        if (load, item) not in tuples and item.startswith("SGL-"):
            item = item[4:]
        pair = (load, item)
        if pair not in tuples:
            raise ValueError(f"Allocation item {item} is absent from exported load {load}")
        pick = text(row.get("pick id"))
        identity = tuple(text(row.get(key)) for key in ("pick id", "work q id", "load id", "item number", "quantity", "lot number", "hu id", "pick location", "picking flow", "pick rule"))
        if not pick or identity in seen:
            raise ValueError(f"Missing Pick ID or duplicated allocation row for {pick}")
        seen.add(identity)
        qty, location = quantity(row.get("quantity")), text(row.get("pick location"))
        if qty and not location:
            raise ValueError(f"Missing location for Pick ID {pick}")
        allocated[pair] += qty
        locations[pair].append((location, qty))
        source.append([load, item, pick, qty, location, record["row"]])
    for name in ("Sheet1", "Summary", "Sticker", "Allocation Data"):
        if name in wb.sheetnames:
            del wb[name]
    grouped = wb.create_sheet("Sheet1")
    grouped.append(["DISPLAY_ORDER_NMBER", "DISPLAY_ITEM_NUMBER", "GEN_ATTRIBUTE_VALUE1", "GEN_ATTRIBUTE_VALUE2", "Sum of QTY"])
    for (load, item, attrs), qty in demand.items():
        grouped.append([load, item, attrs[0], attrs[1], qty])
    summary = wb.create_sheet("Summary")
    summary.append(["DISPLAY_ORDER_NMBER", "DISPLAY_ITEM_NUMBER", "Item QR", "GEN_ATTRIBUTE_VALUE2",
                    "Pick ID QR (Load ID)", "Load ID", "Load ID QR", "Order QTY", "Allocated QTY", "Locations"])
    by_load = defaultdict(int)
    buffers = []
    shown_loads = set()
    shortage_rows = []
    for (load, item, attrs), qty in demand.items():
        pair = (load, item)
        actual = allocated[pair]
        if actual > qty:
            raise ValueError(f"Allocation exceeds demand for {load}/{item}")
        where = " , ".join(f"{loc}({n})" for loc, n in locations[pair] if n)
        first = load not in shown_loads
        shown_loads.add(load)
        summary.append([load, item, None, attrs[1], None, load if first else None, None, qty, actual, where or "Not Available"])
        number = summary.max_row
        summary.row_dimensions[number].height = 66
        if actual < qty:
            shortage_rows.append(number)
        codes = [(3, item)]
        if first:
            codes.extend([(5, load), (7, load)])
        for column, value in codes:
            if qr_image_factory:
                image = qr_image_factory(value)
            else:
                buffer = BytesIO()
                qrcode.make(value).save(buffer, format="PNG")
                buffer.seek(0)
                buffers.append(buffer)
                image = Image(buffer)
            image.width = image.height = 82
            summary.add_image(image, f"{get_column_letter(column)}{number}")
        by_load[load] += actual
    last_data_row = summary.max_row
    summary.append(["Grand Total", None, None, None, None, None, None,
                    f"=SUM(H2:H{last_data_row})", f"=SUM(I2:I{last_data_row})"])
    total_formulas = {
        f"H{summary.max_row}": f"=SUM(H2:H{last_data_row})",
        f"I{summary.max_row}": f"=SUM(I2:I{last_data_row})",
    }
    sticker = wb.create_sheet("Sticker")
    sticker.append(["Load ID", "Order#", "Of", "Route Code", "Outlet Code", "Outlet Seq", "Delivery Date", "Total QTY"])
    total = sum(by_load.values())
    for load, master in masters.items():
        count = by_load[load]
        for number in range(1, count + 1):
            route = text(master.get("SHIP_TO_ADDR3"))
            code = (route if route.upper() == "NO-ROUTE" else route[:4]) or route_code.strip()
            if not code:
                raise ValueError(f"Missing route for load {load}")
            seq = text(master.get("LOAD_SEQ"))
            if not seq and text(master.get("SHIP_TO_CITY")) in ("", "NO-OUTLET"):
                seq = text(outlet_sequence)
                if not seq:
                    raise ValueError(f"Enter the sticker outlet sequence for special load {load}; it cannot be inferred from Load ID")
            seq = seq or load.rsplit("-", 1)[-1]
            sticker.append([load, load, f"{number}-{count}", code, master.get("SHIP_TO_CITY"),
                            int(seq) if seq.isdigit() else seq, master.get("SHIP_TO_NAME"), total])
    clean = wb.create_sheet("Allocation Data")
    clean.append(["Load ID", "Item Number", "Pick ID", "Quantity", "Pick Location", "Source Row"])
    for row in source:
        clean.append(row)
    for sheet in (grouped, summary, sticker, clean):
        _style_sheet(sheet, trusted_formulas=total_formulas if sheet is summary else None)
        for column in range(1, sheet.max_column + 1):
            sheet.column_dimensions[get_column_letter(column)].width = 24 if column != 10 else 55
        sheet.sheet_properties.pageSetUpPr.fitToPage = True
        sheet.page_setup.orientation = "landscape"
        sheet.page_setup.paperSize = sheet.PAPERSIZE_A4
        sheet.page_setup.fitToWidth = 1
        sheet.page_setup.fitToHeight = 0
        sheet.print_title_rows = "1:1"
    for row_number in shortage_rows:
        for cell in summary[row_number]:
            cell.fill = PatternFill("solid", fgColor="FCE4EC")
    for cell in summary[summary.max_row]:
        cell.font = Font(bold=True)
    wb.calculation = CalcProperties(calcMode="auto", fullCalcOnLoad=True, forceFullCalc=True)
    output = BytesIO()
    wb.save(output)
    wb.close()
    return output.getvalue()
