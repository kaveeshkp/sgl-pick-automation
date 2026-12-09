import pytest
from backend.review import preview_columns,validate_column_mapping,review_allocation
from backend.excel import validate_sales_order
from backend import ai
from backend.allocation import inspect_outbound_metadata
from tests.test_sales_order import make_workbook


def test_confirmed_mapping_reads_only_chosen_sheet_header_and_binds_file():
    content=make_workbook({'Cover':[['Cover only']], 'Orders':[['Dispatch request'],['Product Ref','Units Needed','Dispatch Branch','Load Ref'],['DEMO',2,'SHOP','SHOP-261204-1']]})
    preview=preview_columns(content,'Orders',2)
    mapping={**preview,'columns':{'Product Ref':'item code','Units Needed':'req qty','Dispatch Branch':'req location','Load Ref':'approved no'}}
    inventory=make_workbook({'Sheet1':[['Display Item Number','Actual Qty','Unavailable Qty','Status'],['DEMO',10,0,'Available']]})
    result=validate_sales_order(content,inventory,expand_variants=False,resolutions={'settings':{'request_columns':mapping}})
    assert result['rows'][0]['item']=='DEMO'
    assert result['rows'][0]['qty']=='2'
    assert result['rows'][0]['load_id']=='SHOP-261204-1'
    assert result['rows'][0]['row']==3
    with pytest.raises(ValueError,match='different request'):
        validate_column_mapping(make_workbook({'Changed':[['new']]}),mapping)
    mapping['columns']['Units Needed']='item code'
    with pytest.raises(ValueError,match='same field'):
        validate_column_mapping(content,mapping)


def test_sales_reference_is_not_load_id():
    content=make_workbook({'Request':[['Sales Order No','Item Code','Qty','Outlet'],['SO123','ITEM',1,'SHOP']]})
    p=preview_columns(content)
    with pytest.raises(ValueError,match='sales reference'):
        validate_column_mapping(content,{**p,'columns':{'Sales Order No':'approved no'}})


def test_ai_column_suggestion_rejects_unknown_and_duplicate_sources(monkeypatch):
    monkeypatch.setattr(ai,'_call_model',lambda *args:({'mappings':[{'source':'invented','target':'req qty'}]},False))
    with pytest.raises(ai.AIUnavailable,match='unknown'):
        ai.suggest_columns(['Units'],'u')
    monkeypatch.setattr(ai,'_call_model',lambda *args:({'mappings':[{'source':'Units','target':'req qty'},{'source':'Units','target':'item code'}]},False))
    with pytest.raises(ai.AIUnavailable,match='duplicate'):
        ai.suggest_columns(['Units'],'u')


def order():
    return make_workbook({'OutBound MASTER':[['LOAD_ID','SHIP_TO_ZIP','ARRIVE_DATE'],['SHOP-261204-1','DEMO100','2026-12-04']],
        'OutBound Detail':[['DISPLAY_ORDER_NMBER','DISPLAY_ITEM_NUMBER','QTY'],['SHOP-261204-1','A',3],['SHOP-261204-1','B',2]]})


def test_alignment_shortages_and_foreign_loads_are_explicit():
    allocation=make_workbook({'Sheet1':[['Load ID','Item Number','Pick ID','Quantity','Pick Location'],
        ['SHOP-261204-1','SGL-A',1,2,'BIN'],['OTHER','X',2,10,'BIN']]})
    result=review_allocation(order(),allocation)
    assert result['blocking']==0
    assert result['requested_units']==5 and result['allocated_units']==2
    assert result['other_loads_ignored']==1
    assert len([i for i in result['issues'] if i['code']=='shortage'])==2
    assert all('source' in issue for issue in result['issues'])


def test_alignment_blocks_unknown_items_duplicates_and_overallocation():
    row=['SHOP-261204-1','A',1,4,'BIN']
    allocation=make_workbook({'Sheet1':[['Load ID','Item Number','Pick ID','Quantity','Pick Location'],row,row,['SHOP-261204-1','UNKNOWN',3,1,'BIN']]})
    result=review_allocation(order(),allocation)
    assert {i['code'] for i in result['issues'] if i['level']=='blocking'}=={'unknown_item','duplicate','overallocated'}


@pytest.mark.parametrize('jobs,needs_input', [(['17654'], False), (['17654','17654'], False),
                                            ([''], True), (['17654',''], True),
                                            (['17654','99999'], True)])
def test_job_id_comes_only_from_workbook(jobs, needs_input):
    workbook = make_workbook({'OutBound MASTER': [
        ['LOAD_ID','SHIP_TO_ZIP','ARRIVE_DATE'],
        *[[f'LOAD-{index}', job, '2026-12-04'] for index,job in enumerate(jobs)]]})
    result = inspect_outbound_metadata(workbook, 'SGL Pick JOB ID -12345.xlsx')
    assert result['job_ids'] == sorted({job for job in jobs if job})
    assert result['needs_job_id'] is needs_input
    assert all('12345' not in warning for warning in result['warnings'])
    assert result == inspect_outbound_metadata(workbook, 'anything.xlsx')
