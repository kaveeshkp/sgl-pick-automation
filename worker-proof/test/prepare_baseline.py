"""Independent Python baseline from original customer files; no network calls."""
from pathlib import Path
import os
from io import BytesIO
import sys,json
sys.path.insert(0,str(Path(__file__).resolve().parents[2]))
from backend.excel import validate_sales_order,text
from openpyxl import load_workbook

source=Path(os.environ['SGL_PRIVATE_PICK_DIR'])
reference=load_workbook(source/'SGL SO Pick - JOB ID -17637.xlsx',read_only=True,data_only=True)
def records(name):
    rows=iter(reference[name].values);headers=next(rows)
    return [dict(zip(headers,r)) for r in rows if any(v is not None for v in r)]
m=records('OutBound MASTER')[0]
metadata={'load_id':text(m['LOAD_ID']),'outlet':text(m['SHIP_TO_CITY']),'outlet_sequence':1,'route':text(m['SHIP_TO_ADDR3']),'job_id':text(m['SHIP_TO_ZIP']),'pick_label':text(m['SHIP_TO_ADDR2']),'week':m['SHIP_TO_ADDR1'],'arrival_date':str(m['ARRIVE_DATE'])[:10],'delivery_date':'2026-12-04'}
settings={'stock_category':'normal','component_mode':'macro','load_details':{'load_id':metadata['load_id'],'outlet':metadata['outlet'],'outlet_sequence':1}}
v=validate_sales_order((source/'CUS REQ.xlsx').read_bytes(),(source/'Search_Inventory_Report-3PL.xlsx').read_bytes(),(source/'ITEM_MASTER/Items.xlsx').read_bytes(),resolutions={'settings':settings})
attrs={text(r['DISPLAY_ITEM_NUMBER']):[text(r[f'GEN_ATTRIBUTE_VALUE{i}']) for i in range(1,12)] for r in records('OutBound Detail')}
fields=['tuple_key','attributes','source_rows','unallocated_qty','total_available_qty','eligible']
rows=[{'row_key':r['row_key'],'item':r['item'],'qty':r['qty_int'],'uom':r['uom'],'status':r['status'],'candidates':[{k:c[k] for k in fields} for c in r['candidates']]} for r in v['rows']]
out=Path('artifacts/worker-proof');out.mkdir(exist_ok=True)
(out/'baseline.json').write_text(json.dumps({'metadata':metadata,'reference_attributes':attrs,'inventory_rows':v['inventory_rows'],'rows':rows},indent=2))
print(f'Python baseline saved: {len(rows)} demand rows, {v["inventory_rows"]} inventory rows',flush=True)
