"""Synthetic, native baseline for the real WebAssembly engine integration check."""
from pathlib import Path
from io import BytesIO
import json
import sys
from openpyxl import Workbook,load_workbook

ROOT=Path(__file__).resolve().parents[1]
sys.path.insert(0,str(ROOT))
from backend.browser import dispatch

target=ROOT/'tmp/browser-engine-check'
target.mkdir(parents=True,exist_ok=True)
def save(name,rows):
    wb=Workbook();wb.active.title='Orders'
    for row in rows:wb.active.append(row)
    wb.save(target/name)
headers=['Display Item Number','Actual Qty','Unavailable Qty','Status','Pick Id','Order Number','Color','Size','Style','Supplier','Plant','Client So','Client So Line','Po Cust Dec','Customer Ref Number','Item Id','Invoice Number 1']
save('request.xlsx',[
    ['Request No','Requested Location','Item Code','Sum of Approved Qty','Route Seq','Job ID','Route'],
    ['SHOP-261204-1','SHOP','AC',2,1,'SYNTHETIC','TEST-A'],
    ['SHOP2-261204-2','SHOP2','AC',1,2,'SYNTHETIC','TEST-B'],
    ['SHOP-261204-1','SHOP','MISSING',1,1,'SYNTHETIC','TEST-A'],
])
def stock(item,model,qty,client='NA'):
    return [item,qty,0,'Available',0,'','1',model,'NA','NA','GOD',client,'NA','NA','NA','NA','NA']
save('inventory.xlsx',[headers,stock('AC','MODEL-A',5),stock('AC','MODEL-B',9),stock('AC','ONLINE',40,'ONLINE'),stock('AC-IN','INDOOR',4)])
save('master.xlsx',[['Display Item Number','UOM'],['AC','NOS'],['AC-IN','NOS']])
save('allocation.xlsx',[
    ['Load ID','Item Number','Pick ID','Quantity','Pick Location'],
    ['SHOP-261204-1','AC',11,1,'BIN-A'],['SHOP-261204-1','AC-IN',12,2,'BIN-B'],
    ['SHOP2-261204-2','AC',21,1,'BIN-C'],['SHOP2-261204-2','AC-IN',22,1,'BIN-D'],
    ['OTHER','AC',100,50,'OTHER-BIN'],
])
files={role:{'path':str(target/name),'name':name} for role,name in [('request','request.xlsx'),('inventory','inventory.xlsx'),('item_master','master.xlsx')]}
settings={'settings':{'stock_category':'normal','stock_selection':'highest_stock','component_mode':'macro'}}
initial=dispatch({'path':'/api/validate/sales_order','files':files,'options':{'resolutions':json.dumps(settings)}})
missing=next(row for row in initial['rows'] if row['item']=='MISSING')
resolution={**settings,'file_hashes':initial['file_hashes'],'decisions':{missing['row_key']:{'action':'exclude','reason':'Synthetic missing item'}}}
options={'resolutions':json.dumps(resolution),'delivery_date':'2026-12-04','arrival_date':'2026-12-04','week':'49','pick_label':'TEST'}
cases=[{'name':'initial','path':'/api/validate/sales_order','files':files,'options':{'resolutions':json.dumps(settings)}},
       {'name':'validated','path':'/api/validate/sales_order','files':files,'options':options},
       {'name':'columns','path':'/api/request-columns/preview','files':{'request':files['request']},'options':{'header_row':'1'}},
       {'name':'outbound','path':'/api/export/sales_order','files':files,'options':options},
       {'name':'review','path':'/api/review-report/sales_order','files':files,'options':options}]
out=dispatch(cases[3]);(target/'outbound.xlsx').write_bytes(out)
allocation={'outbound':{'path':str(target/'outbound.xlsx'),'name':'outbound.xlsx'},'allocation':{'path':str(target/'allocation.xlsx'),'name':'allocation.xlsx'}}
cases.extend([
    {'name':'metadata','path':'/api/outbound-metadata','files':{'outbound':allocation['outbound']},'options':{}},
    {'name':'allocation-review','path':'/api/allocation-review','files':allocation,'options':{}},
    {'name':'final','path':'/api/final-pick/sales_order','files':allocation,'options':{'report_complete':'true'}},
])
for case in cases:
    result=dispatch(case)
    if isinstance(result,bytes):
        case['kind']='binary';case['expected']=str(target/f"native-{case['name']}.xlsx");Path(case['expected']).write_bytes(result)
    else:case['kind']='json';case['expected']=result
(target/'cases.json').write_text(json.dumps(cases),encoding='utf-8')
print('Prepared synthetic native baselines.')
