from io import BytesIO
from openpyxl import Workbook
from backend.excel import match_serials


def excel(rows):
    workbook = Workbook()
    for row in rows:
        workbook.active.append(row)
    output = BytesIO()
    workbook.save(output)
    return output.getvalue()


def test_leading_zero_and_duplicate_records():
    request = excel([["SERIAL", "Item Code"], ["0012", "ITEM"], ["12", "ITEM"]])
    inventory = excel([["Supplier Hu", "Pallet", "Display Item Number"],
                       ["0012", "P1", "ITEM"], ["0012", "P2", "ITEM"]])
    result = match_serials(request, inventory, "barcode")
    assert result["rows"][0]["status"] == "multiple_matches"
    assert len(result["rows"][0]["candidates"]) == 2
    assert result["rows"][1]["status"] == "not_found"
    assert result["rows"][1]["suggestions"][0]["serial"] == "0012"


def test_month_end_item_mismatch():
    request = excel([["Serial1", "Item Code"], ["AB12", "WRONG"]])
    inventory = excel([["Report"], ["Supplier Hu", "Pallet", "Display Item Number"],
                       ["AB12", "P1", "ITEM"]])
    result = match_serials(request, inventory, "month_end")
    assert result["rows"][0]["status"] == "item_mismatch"
    assert result["rows"][0]["candidates"][0]["row"] == 3


def test_prepared_month_end_uses_serial_header():
    request = excel([["SERIAL", "Item Code"], ["ABC", "ITEM"]])
    inventory = excel([["Supplier Hu", "Pallet", "Display Item Number"], ["ABC", "P1", "ITEM"]])
    assert match_serials(request, inventory, "month_end")["matched"] == 1


def test_review_exposes_stock_and_repeated_request():
    request = excel([["SERIAL", "Item Code", "Qty"], ["ABC", "ITEM", 1], ["ABC", "ITEM", 1]])
    inventory = excel([["Supplier Hu", "Pallet", "Display Item Number", "Actual Qty", "Unavailable Qty", "Status", "Downloaded Date"],
                       ["ABC", "P1", "ITEM", 1, 1, "Blocked", "13/11/2026 23:33:22"]])
    result = match_serials(request, inventory, "barcode")
    assert result["matched"] == 2
    assert result["ready"] == 0
    assert result["inventory_report_dates"] == ["13/11/2026 23:33:22"]
    assert "Serial appears more than once in the request" in result["rows"][0]["issues"]
    assert "Inventory status is not Available" in result["rows"][0]["issues"]
