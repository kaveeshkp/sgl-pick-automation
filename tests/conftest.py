"""Private workbook comparisons are optional; synthetic tests run in every checkout."""
from pathlib import Path
import pytest

ROOT = Path(__file__).resolve().parents[1]
PRIVATE_CASES = {
    'test_real_barcode_export_matches_sample': [
        'SGL -BARCODE/20261114 2nd.xlsx',
        'SGL -BARCODE/Inventory_Report 3rd.xlsx',
        'SGL -BARCODE/SGL BC Pick - JOB ID -17257 4th.xlsx',
    ],
    'test_sample_final_pick_reconciles_every_load': [
        'SGL -SALES ORDER/SGL SO Pick - JOB ID -17248 5th step.xlsx',
        'SGL -SALES ORDER/Allocation_Monitoring 6 th step.xlsx',
    ],
    'test_real_sales_order_sample_reconciliation_with_operator_resolutions': [
        'SGL -SALES ORDER/CUSTOMER REQ - 1st.xlsx',
        'SGL -SALES ORDER/SGL_PICK_CREATION_V.0.1 - 3rd step.xlsm',
        'SGL -SALES ORDER/20261112 - 4th step.xlsx',
        'SGL -BARCODE/Inventory_Report 3rd.xlsx',
    ],
}


def pytest_collection_modifyitems(items):
    for item in items:
        files = PRIVATE_CASES.get(item.name)
        if files:
            item.add_marker(pytest.mark.private_data)
            if not all((ROOT / file).exists() for file in files):
                item.add_marker(pytest.mark.skip(reason='Private company workbook fixtures are not included in Git.'))
