from pathlib import Path
from io import BytesIO
from PIL import Image
from openpyxl import load_workbook

root=Path(__file__).resolve().parents[1]/'tmp/browser-engine-check'
for name in ['outbound','review','final']:
    native=load_workbook(root/f'native-{name}.xlsx')
    browser=load_workbook(root/f'browser-{name}.xlsx')
    assert native.sheetnames==browser.sheetnames,name
    for sheet in native:
        other=browser[sheet.title]
        assert list(sheet.values)==list(other.values),(name,sheet.title)
        assert [(cell.coordinate,cell.data_type) for row in sheet for cell in row]==[(cell.coordinate,cell.data_type) for row in other for cell in row],(name,sheet.title,'cell types')
        assert len(sheet._images)==len(other._images),(name,sheet.title,'images')
        for left,right in zip(sheet._images,other._images):
            a,b=left.anchor._from,right.anchor._from
            assert (a.row,a.col)==(b.row,b.col)
            img1=Image.open(BytesIO(left._data())).convert('RGB')
            img2=Image.open(BytesIO(right._data())).convert('RGB')
            assert img1.size==img2.size and img1.tobytes()==img2.tobytes(),(name,sheet.title,'QR pixels')
    native.close();browser.close()
    print(f'PASS saved workbook cells, types and QR pixels: {name}')
