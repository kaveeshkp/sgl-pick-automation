from collections import Counter
from io import BytesIO
from pathlib import Path

import pytest
from openpyxl import load_workbook

from backend.allocation import build_final_pick
from backend.excel import validate_sales_order
from tests.test_sales_order import make_workbook


def test_sample_final_pick_reconciles_every_load():
    root = Path(__file__).resolve().parents[1] / "SGL -SALES ORDER"
    outbound = (root / "SGL SO Pick - JOB ID -17248 5th step.xlsx").read_bytes()
    allocation = (root / "Allocation_Monitoring 6 th step.xlsx").read_bytes()
    result = load_workbook(BytesIO(build_final_pick(outbound, allocation, "KAND", True)))
    summary = [r for r in result["Summary"].iter_rows(min_row=2, values_only=True) if r[1]]
    assert sum(r[7] for r in summary) == 345
    assert sum(r[8] for r in summary) == 341
    counts = Counter(r[0] for r in result["Sticker"].iter_rows(min_row=2, values_only=True))
    expected = Counter()
    for row in summary:
        expected[row[0]] += row[8]
    assert counts == expected
    assert len(result["Summary"]._images) == len(summary) + len(counts) * 2
    assert result["Summary"]["F3"].value is None
    assert result["Summary"]["E1"].value == "Pick ID QR (Load ID)"
    assert counts["SGPSL-261113-1"] == 21
    for load, count in counts.items():
        labels = [r[2] for r in result["Sticker"].iter_rows(min_row=2, values_only=True) if r[0] == load]
        assert labels == [f"{n}-{count}" for n in range(1, count + 1)]
    assert {r[7] for r in result["Sticker"].iter_rows(min_row=2, values_only=True)} == {341}
    with pytest.raises(ValueError, match="complete"):
        build_final_pick(outbound, allocation, "KAND", False)


def test_category_choice_and_confirmed_mapping_avoid_suffix_false_positive():
    request = make_workbook({"ot": [["Requested Location", "Item Code", "Req Qty", "Approved No"],
                                    ["SHOP", "COOKER", 2, "SHOP-261202-1"]]})
    attrs = ["Color", "Size", "Style", "Supplier", "Plant", "Client So", "Client So Line", "Po Cust Dec", "Customer Ref Number", "Item Id", "Invoice Number 1"]
    inventory = make_workbook({"Sheet1": [["Display Item Number", "Actual Qty", "Unavailable Qty", "Status", *attrs],
        ["COOKER", 9, 0, "Available", "1", "MODEL", "NA", "NA", "GOD", "NA", "NA", "NA", "NA", "NA", "NA"],
        ["COOKER", 5, 0, "Available", "1", "MODEL", "NA", "NA", "GOD", "ONLINE", "NA", "NA", "NA", "NA", "NA"]]})
    master = make_workbook({"ITEM_MASTER": [["Display Item Number", "UOM"], ["COOKER", "NOS"], ["COOKER-IN", "NOS"]]})
    settings = {"stock_category": "online", "component_mode": "confirmed", "components": []}
    result = validate_sales_order(request, inventory, master, resolutions={"settings": settings})
    assert result["request_rows"] == 1
    assert result["rows"][0]["selected_attributes"][5] == "ONLINE"
    row_key = result["rows"][0]["row_key"]
    override = {"settings": settings, "file_hashes": result["file_hashes"],
                "decisions": {row_key: {"action": "", "stock_category": "normal"}}}
    normal = validate_sales_order(request, inventory, master, resolutions=override)
    assert normal["rows"][0]["selected_attributes"][5] == "NA"
    override["settings"] = {**settings, "stock_category": "normal"}
    with pytest.raises(ValueError, match="changed"):
        validate_sales_order(request, inventory, master, resolutions=override)


def test_macro_mode_expands_mixed_request_without_duplicating_existing_components():
    request = make_workbook({"ot": [["Requested Location", "Item Code", "Req Qty", "Approved No"],
        ["SHOP", "AC1", 2, "SHOP-261202-1"],
        ["SHOP", "AC1-IN", 2, "SHOP-261202-1"],
        ["SHOP", "AC2", 3, "SHOP-261202-1"]]})
    inventory = make_workbook({"Sheet1": [["Display Item Number", "Actual Qty", "Unavailable Qty", "Status"],
        *[[item, 10, 0, "Available"] for item in ["AC1", "AC1-IN", "AC2", "AC2-CA", "AC2-BB"]]]})
    master = make_workbook({"ITEM_MASTER": [["Display Item Number", "UOM"],
        *[[item, "NOS"] for item in ["AC1", "AC1-IN", "AC2", "AC2-CA", "AC2-BB"]]],
        "IM": [["Item"], ["-IN"], ["-CA"], ["-BB"]]})
    settings = {"settings": {"component_mode": "macro"}}
    result = validate_sales_order(request, inventory, master, resolutions=settings)
    assert [(row["item"], row["qty"]) for row in result["rows"]] == [
        ("AC1", "2"), ("AC1-IN", "2"), ("AC2", "3"), ("AC2-CA", "3"), ("AC2-BB", "3")]
    with pytest.raises(ValueError, match="Item Master"):
        validate_sales_order(request, inventory, resolutions=settings)


def test_split_allocation_duplicate_and_overallocation_guards():
    outbound = make_workbook({
        "OutBound MASTER": [["LOAD_ID", "SHIP_TO_CITY"], ["SHOP-261202-1", "SHOP"]],
        "OutBound Detail": [["DISPLAY_ORDER_NMBER", "DISPLAY_ITEM_NUMBER", "ORDER_UOM", "QTY"],
                            ["SHOP-261202-1", "ITEM", "NOS", 3]],
    })
    headers = ["Load ID", "Item Number", "Pick ID", "Quantity", "Pick Location"]
    a = ["SHOP-261202-1", "ITEM", 42, 1, "BIN-A"]
    b = ["SHOP-261202-1", "ITEM", 42, 2, "BIN-B"]
    report = lambda rows: make_workbook({"Sheet1": [headers, *rows]})
    final = load_workbook(BytesIO(build_final_pick(outbound, report([a, b]), "TEST", True)))
    assert final["Summary"]["J2"].value == "BIN-A(1) , BIN-B(2)"
    assert final["Sticker"].max_row == 4
    with pytest.raises(ValueError, match="duplicated"):
        build_final_pick(outbound, report([a, a]), "TEST", True)
    with pytest.raises(ValueError, match="exceeds"):
        build_final_pick(outbound, report([a, [*b[:3], 3, b[4]]]), "TEST", True)


def test_summary_totals_are_real_formulas_and_input_text_stays_literal():
    from zipfile import ZipFile
    from xml.etree import ElementTree as ET
    outbound = make_workbook({
        'OutBound MASTER': [['LOAD_ID','SHIP_TO_CITY','SHIP_TO_ADDR3'], ['LOAD-1','SHOP','TEST']],
        'OutBound Detail': [['DISPLAY_ORDER_NMBER','DISPLAY_ITEM_NUMBER','ORDER_UOM','QTY'],
                           ['LOAD-1','ITEM-A','NOS',4], ['LOAD-1','ITEM-B','NOS',2]],
    })
    allocation = make_workbook({'Report': [['Load ID','Item Number','Pick ID','Quantity','Pick Location'],
                                         ['LOAD-1','ITEM-A',1,3,'=1+1'], ['LOAD-1','ITEM-B',2,1,'BIN']]})
    source = load_workbook(BytesIO(allocation))
    source['Report']['E2'].data_type = 's'
    buffer = BytesIO()
    source.save(buffer)
    allocation = buffer.getvalue()
    content = build_final_pick(outbound, allocation, '', True)
    workbook = load_workbook(BytesIO(content))
    summary = workbook['Summary']
    assert summary['H4'].value == '=SUM(H2:H3)' and summary['H4'].data_type == 'f'
    assert summary['I4'].value == '=SUM(I2:I3)' and summary['I4'].data_type == 'f'
    assert sum(summary.cell(row,8).value for row in (2,3)) == 6
    assert sum(summary.cell(row,9).value for row in (2,3)) == 4
    assert workbook['Allocation Data']['E2'].value == '=1+1'
    assert workbook['Allocation Data']['E2'].data_type == 's'
    assert workbook.calculation.calcMode == 'auto' and workbook.calculation.fullCalcOnLoad
    # Check saved XML, not just in-memory formula values.
    ns={'s':'http://schemas.openxmlformats.org/spreadsheetml/2006/main'}
    with ZipFile(BytesIO(content)) as archive:
        formulas=[]
        for path in archive.namelist():
            if path.startswith('xl/worksheets/sheet') and path.endswith('.xml'):
                root=ET.fromstring(archive.read(path))
                formulas.extend(node.text for node in root.findall('.//s:f',ns))
    assert sorted(formulas) == ['SUM(H2:H3)','SUM(I2:I3)']
