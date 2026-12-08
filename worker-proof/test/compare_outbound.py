"""Compare actual workerd-produced XLSX with the verified Python export."""
from pathlib import Path
from openpyxl import load_workbook
import json

out=Path('artifacts/worker-proof')
worker=load_workbook(out/'SGL_worker_proof_outbound.xlsx',read_only=True,data_only=True)
python=load_workbook('artifacts/pick-17637-review/real-workflow-test/diagnostic_outbound.xlsx',read_only=True,data_only=True)
def normal(v):
    if v is None:return ''
    if hasattr(v,'isoformat'):return v.isoformat()[:10]
    return str(v).strip()
differences=[]
for name in ['OutBound MASTER','OutBound Detail']:
    actual=list(worker[name].values);expected=list(python[name].values)
    assert len(actual)==len(expected),(name,len(actual),len(expected))
    assert actual[0]==expected[0],f'{name}: header/schema mismatch'
    for i,(a,b) in enumerate(zip(actual,expected),1):
        for j,(left,right) in enumerate(zip(a,b),1):
            if normal(left)!=normal(right):differences.append({'sheet':name,'row':i,'column':j,'worker':normal(left),'python':normal(right)})
assert not differences,differences
result=json.loads((out/'result.json').read_text())
result.update({'master_and_detail_headers_exact':True,'all_outbound_cell_values_match_python':True,'outbound_value_differences':differences,'excel_appearance_not_compared':True})
(out/'result.json').write_text(json.dumps(result,indent=2))
print(json.dumps(result,indent=2))
