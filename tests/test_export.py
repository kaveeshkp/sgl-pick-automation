from datetime import date
from io import BytesIO
from pathlib import Path

import pytest
from openpyxl import load_workbook
from backend.export import build_outbound
from test_excel import excel


def test_real_barcode_export_matches_sample():
    root = Path(__file__).resolve().parents[1] / "SGL -BARCODE"
    output = build_outbound((root / "20261114 2nd.xlsx").read_bytes(),
                            (root / "Inventory_Report 3rd.xlsx").read_bytes(), "barcode",
                            date(2026, 11, 14), date(2025, 9, 17), 46, "COLOMBO URGENT")
    actual = load_workbook(BytesIO(output), data_only=True)
    expected = load_workbook(root / "SGL BC Pick - JOB ID -17257 4th.xlsx", data_only=True)
    for name in actual.sheetnames:
        actual_rows = list(actual[name].values)
        expected_rows = list(expected[name].iter_rows(max_row=len(actual_rows), values_only=True))
        assert actual_rows[0] == expected_rows[0]
        for got, wanted in zip(actual_rows[1:], expected_rows[1:], strict=True):
            assert [str(value) if value is not None else None for value in got] == [
                str(value) if value is not None else None for value in wanted]
    actual.close()
    expected.close()


def test_export_rejects_unmatched_serial():
    request = excel([["SERIAL", "Item Code"], ["missing", "ITEM"]])
    inventory = excel([["Supplier Hu", "Pallet", "Display Item Number"], ["ABC", "P1", "ITEM"]])
    with pytest.raises(ValueError, match="Resolve all"):
        build_outbound(request, inventory, "barcode", date.today(), date.today(), 1, "TEST")
