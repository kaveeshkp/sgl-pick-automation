from datetime import date
from io import BytesIO
from openpyxl import load_workbook
import pytest

from backend.excel import validate_sales_order
from backend.export import build_sales_order_outbound
from backend.allocation import build_final_pick, inspect_outbound_metadata
from tests.test_sales_order import make_workbook


def fixtures():
    request = make_workbook({'Sheet2': [
        ['Sales Order No', 'Customer Name', 'Item Code', 'Qty or Serial Number', 'Picked Location'],
        ['\u00a0001-SO-123', 'CUSTOMER', ' AC ', 2, 'SGEPL']]})
    headers = ['Display Item Number', 'Actual Qty', 'Unavailable Qty', 'Status', 'Color', 'Size', 'Style', 'Supplier', 'Plant', 'Client So', 'Client So Line', 'Po Cust Dec', 'Customer Ref Number', 'Item Id', 'Invoice Number 1']
    inventory = make_workbook({'Sheet1': [headers, *[[item, 10, 0, 'Available', '1', 'MODEL', 'NA', 'NA', 'GOD', 'NA', 'NA', 'NA', 'NA', 'NA', 'NA'] for item in ['AC', 'AC-IN']]]})
    master = make_workbook({'ITEM_MASTER': [['Display Item Number', 'UOM'], ['AC', 'NOS'], ['AC-IN', 'NOS']]})
    settings = {'settings': {'component_mode': 'macro', 'load_details': {'load_id': 'SGL-261204-4', 'outlet': 'NO-OUTLET', 'outlet_sequence': '1'}}}
    return request, inventory, master, settings


def test_sales_request_requires_explicit_load_and_preserves_reference():
    request, inventory, master, settings = fixtures()
    missing = validate_sales_order(request, inventory, master)
    assert all(not row['load_id'] for row in missing['rows'])
    result = validate_sales_order(request, inventory, master, resolutions=settings)
    assert result['request_rows'] == result['ready'] == 2
    assert result['rows'][0]['sales_order_no'] == '001-SO-123'
    assert result['rows'][0]['source_location'] == 'SGEPL'
    assert {r['outlet'] for r in result['rows']} == {'NO-OUTLET'}
    assert {r['route_seq'] for r in result['rows']} == {'1'}
    settings['settings']['load_details']['outlet_sequence'] = ''
    with pytest.raises(ValueError, match='outlet sequence'):
        validate_sales_order(request, inventory, master, resolutions=settings)


def test_special_order_export_stickers_and_metadata_corrections():
    request, inventory, master, settings = fixtures()
    exported = build_sales_order_outbound(request, inventory, date(2026,12,4), date(2025,9,17),49,'URGENT ORDERS',
        item_master_content=master,route_override='NO-ROUTE',job_id_override='17654',resolutions=settings)
    info = inspect_outbound_metadata(exported,'SGL SO Pick - JOB ID -17637.xlsx')
    assert info['job_ids'] == ['17654'] and not info['needs_job_id']
    assert info == inspect_outbound_metadata(exported, 'renamed JOB ID -99999.xlsx')
    assert not any('Filename' in warning for warning in info['warnings'])
    assert any('2025-09-17' in warning for warning in info['warnings'])
    assert info['needs_outlet_sequence'] is False
    allocation = make_workbook({'Sheet1': [['Load ID','Item Number','Pick ID','Quantity','Pick Location'],
        ['SGL-261204-4','AC-IN',42,2,'BIN']]})
    final = load_workbook(BytesIO(build_final_pick(exported,allocation,'',True,job_id_override='17637',arrival_date_override=date(2026,12,4))))
    stickers = list(final['Sticker'].values)[1:]
    assert [row[2] for row in stickers] == ['1-2','2-2']
    assert all(row[3]=='NO-ROUTE' and row[5]==1 for row in stickers)
    headers = {c.value:c.column for c in final['OutBound MASTER'][1]}
    assert final['OutBound MASTER'].cell(2,headers['SHIP_TO_ZIP']).value=='17637'
    assert final['OutBound MASTER'].cell(2,headers['ARRIVE_DATE']).value.date()==date(2026,12,4)


def test_old_special_outbound_needs_sequence_instead_of_load_suffix():
    outbound = make_workbook({'OutBound MASTER': [['LOAD_ID','SHIP_TO_CITY','SHIP_TO_ADDR3'],['SGL-261204-4','NO-OUTLET','NO-ROUTE']],
        'OutBound Detail': [['DISPLAY_ORDER_NMBER','DISPLAY_ITEM_NUMBER','ORDER_UOM','QTY'],['SGL-261204-4','AC','NOS',1]]})
    allocation = make_workbook({'Sheet1': [['Load ID','Item Number','Pick ID','Quantity','Pick Location'],['SGL-261204-4','AC',1,1,'BIN']]})
    with pytest.raises(ValueError,match='outlet sequence'):
        build_final_pick(outbound,allocation,'',True)
    final=load_workbook(BytesIO(build_final_pick(outbound,allocation,'',True,outlet_sequence='1')))
    assert final['Sticker']['D2'].value=='NO-ROUTE'
    assert final['Sticker']['F2'].value==1
