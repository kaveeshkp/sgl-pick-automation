from io import BytesIO
from unittest.mock import patch

from openpyxl import Workbook
from backend import excel


def report(qty):
    book = Workbook()
    book.active.append(['Display Item Number', 'Actual Qty', 'Unavailable Qty', 'Status'])
    book.active.append(['AC-1', qty, 0, 'Available'])
    stream = BytesIO()
    book.save(stream)
    return stream.getvalue()


def test_report_reuse_replacement_and_mutation_isolation():
    original, replacement = report(3), report(8)
    excel._inventory_cache = None
    with patch.object(excel, 'read_table', wraps=excel.read_table) as parse:
        first = excel.read_sales_inventory(original)
        first[0]['values']['actual qty'] = 999
        assert excel.read_sales_inventory(original)[0]['values']['actual qty'] == 3
        assert parse.call_count == 1
        assert excel.read_sales_inventory(replacement)[0]['values']['actual qty'] == 8
        assert parse.call_count == 2
        # Only one report is retained; replacing it discards the previous entry.
        assert excel.read_sales_inventory(original)[0]['values']['actual qty'] == 3
        assert parse.call_count == 3
    excel._inventory_cache = None


def test_expired_inventory_is_parsed_again():
    content = report(3)
    excel._inventory_cache = None
    with patch.object(excel, 'monotonic', return_value=0):
        excel.read_sales_inventory(content)
    with patch.object(excel, 'monotonic', return_value=901), patch.object(excel, 'read_table', wraps=excel.read_table) as parse:
        assert excel.read_sales_inventory(content)[0]['values']['actual qty'] == 3
        assert parse.call_count == 1
    excel._inventory_cache = None
