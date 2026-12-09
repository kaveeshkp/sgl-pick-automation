from datetime import date
from io import BytesIO

from openpyxl import load_workbook
import pytest

from backend.excel import validate_sales_order
from backend.export import build_sales_order_outbound
from test_sales_order import make_workbook


HEADERS = ['Display Item Number', 'Actual Qty', 'Unavailable Qty', 'Status', 'Pick Id', 'Order Number',
           'Color', 'Size', 'Style', 'Supplier', 'Plant', 'Client So', 'Client So Line', 'Po Cust Dec',
           'Customer Ref Number', 'Item Id', 'Invoice Number 1']


def stock(size, qty, client='NA', pick=0, order='', unavailable=0, status='Available'):
    return ['ITEM', qty, unavailable, status, pick, order,
            '1', size, 'NA', 'NA', 'GOD', client, 'NA', 'NA', 'NA', 'NA', 'NA']


def fixtures(qtys, stocks):
    request = make_workbook({'Request': [['Request No', 'Requested Location', 'Item Code', 'Sum of Approved Qty', 'Route Seq'],
                                       *[[f'OUTLET-261204-{i}', 'OUTLET', 'ITEM', qty, i] for i, qty in enumerate(qtys, 1)]]})
    return request, make_workbook({'Inventory': [HEADERS, *stocks]})


def settings(category='normal'):
    return {'settings': {'stock_category': category, 'stock_selection': 'highest_stock'}}


def test_highest_aggregated_unallocated_stock_respects_category_and_reservations():
    request, inventory = fixtures([3], [stock('A', 3), stock('A', 2), stock('B', 4),
                                     stock('ONLINE', 100, client='ONLINE'), stock('RESERVED', 999, pick=123),
                                     stock('ORDERED', 888, order='OTHER'), stock('UNAVAILABLE', 100, unavailable=100)])
    result = validate_sales_order(request, inventory, resolutions=settings())
    row = result['rows'][0]
    assert result['unresolved'] == 0
    assert row['auto_selected'] and row['selected_attributes'][1] == 'A'
    assert row['stock_before_line'] == 5
    assert row['stock_after_line'] == 2
    assert row['base_status'] == 'ambiguous_attributes'
    online = validate_sales_order(request, inventory, resolutions=settings('online'))['rows'][0]
    assert online['selected_attributes'][1] == 'ONLINE'
    assert online['stock_before_line'] == 100


def test_repeated_lines_use_remaining_balances_and_explicit_override_wins():
    request, inventory = fixtures([3, 3, 3], [stock('A', 5), stock('B', 4)])
    result = validate_sales_order(request, inventory, resolutions=settings())
    assert [row['selected_attributes'][1] for row in result['rows']] == ['A', 'B', 'A']
    assert [row['stock_before_line'] for row in result['rows']] == [5, 4, 2]
    assert result['rows'][2]['stock_shortfall'] == 1
    assert result['rows'][2]['ready']  # shortages remain non-blocking
    first = result['rows'][0]
    other = next(c for c in first['candidates'] if c['attributes'][1] == 'B')
    override = {**settings(), 'file_hashes': result['file_hashes'], 'decisions': {
        first['row_key']: {'action': 'select_tuple', 'tuple_key': other['tuple_key']}}}
    changed = validate_sales_order(request, inventory, resolutions=override)
    assert changed['rows'][0]['selected_attributes'][1] == 'B'
    assert not changed['rows'][0]['auto_selected']
    assert changed['rows'][1]['selected_attributes'][1] == 'A'
    with pytest.raises(ValueError, match='settings|category'):
        validate_sales_order(request, inventory, resolutions={**override, 'settings': {'stock_selection': 'manual'}})


def test_equal_stock_is_stable_zero_stock_warns_and_missing_items_still_block():
    request, inventory = fixtures([1], [stock('B', 5), stock('A', 5)])
    for _ in range(2):
        row = validate_sales_order(request, inventory, resolutions=settings())['rows'][0]
        assert row['selected_attributes'][1] == 'B'  # first source row wins a tie
    request, inventory = fixtures([2], [stock('A', 0), stock('B', 0)])
    row = validate_sales_order(request, inventory, resolutions=settings())['rows'][0]
    assert row['stock_shortfall'] == 2 and row['ready']
    request, inventory = fixtures([1], [])
    result = validate_sales_order(request, inventory, resolutions=settings())
    assert result['unresolved'] == 1 and not result['rows'][0]['auto_selected']


def test_auto_selection_is_used_in_highjump_export():
    request, inventory = fixtures([2], [stock('A', 1), stock('B', 6)])
    params = settings()
    result = validate_sales_order(request, inventory, resolutions=params)
    params['file_hashes'] = result['file_hashes']
    output = build_sales_order_outbound(request, inventory, date(2026, 12, 4), date(2026, 12, 4),
                                       49, 'TEST', route_override='TEST', job_id_override='TEST-JOB', resolutions=params)
    workbook = load_workbook(BytesIO(output), data_only=True)
    sheet = workbook['OutBound Detail']
    row = dict(zip(next(sheet.values), list(sheet.values)[1]))
    assert row['GEN_ATTRIBUTE_VALUE2'] == 'B'
    assert row['QTY'] == 2


def test_legacy_manual_policy_and_invalid_policy():
    request, inventory = fixtures([1], [stock('A', 2), stock('B', 3)])
    assert validate_sales_order(request, inventory)['unresolved'] == 1
    with pytest.raises(ValueError, match='selection policy'):
        validate_sales_order(request, inventory, resolutions={'settings': {'stock_selection': 'unknown'}})
