"""Restricted operation dispatcher shared by browser Python and native parity tests.

No web server, account credentials, R2 or AI clients are imported here.
"""
from datetime import date
from pathlib import Path
import sys
from io import BytesIO
from zipfile import ZipFile
from xml.etree import ElementTree as ET
from posixpath import normpath

from backend.excel import match_serials, validate_sales_order
from backend.export import build_outbound, build_sales_order_outbound, build_sales_order_review_report
from backend.allocation import build_final_pick, inspect_outbound_metadata
from backend.review import preview_columns, review_allocation


def check_retained_drawings(content):
    """Prevent image loss without Pillow; generated sheets are replaced anyway."""
    ns={'s':'http://schemas.openxmlformats.org/spreadsheetml/2006/main'}
    rid='{http://schemas.openxmlformats.org/officeDocument/2006/relationships}id'
    replaced={'Sheet1','Summary','Sticker','Allocation Data'}
    with ZipFile(BytesIO(content)) as archive:
        relationships={item.attrib['Id']:item.attrib['Target'] for item in ET.fromstring(archive.read('xl/_rels/workbook.xml.rels'))}
        for sheet in ET.fromstring(archive.read('xl/workbook.xml')).findall('s:sheets/s:sheet',ns):
            if sheet.attrib['name'] in replaced:continue
            target=relationships[sheet.attrib[rid]]
            path=target.lstrip('/') if target.startswith('/') else normpath('xl/'+target)
            tree=ET.fromstring(archive.read(path))
            if tree.find('s:drawing',ns) is not None or tree.find('s:legacyDrawing',ns) is not None:
                raise ValueError('This workbook contains drawings on a retained sheet. Choose Python server processing in Processing settings to preserve them.')


def dispatch(payload):
    path=payload['path']
    options=payload.get('options',{})
    files=payload.get('files',{})
    def content(role,optional=False):
        item=files.get(role)
        if not item:
            if optional:return None
            raise ValueError(f'Add the {role} workbook first.')
        return Path(item['path']).read_bytes()
    def filename(role):return files.get(role,{}).get('name','')
    def day(key,optional=False):
        value=options.get(key)
        if not value and optional:return None
        return date.fromisoformat(value or '')
    def sales_args():
        return {'item_master_content':content('item_master',True),'load_date':day('load_date',True),
                'resolutions':options.get('resolutions') or None,'request_filename':filename('request'),
                'inventory_filename':filename('inventory'),'item_master_filename':filename('item_master')}
    flow=path.rsplit('/',1)[-1]
    if path.startswith('/api/validate/') and flow in ('sales_order','barcode','month_end'):
        if flow=='sales_order':return validate_sales_order(content('request'),content('inventory'),**sales_args())
        return match_serials(content('request'),content('inventory'),flow)
    if path.startswith('/api/export/') and flow in ('sales_order','barcode','month_end'):
        week=int(options.get('week','0'));label=options.get('pick_label','').strip()
        if not 1<=week<=53 or not label or len(label)>100:raise ValueError('Enter a valid week and pick label.')
        args=(content('request'),content('inventory'),day('delivery_date'),day('arrival_date'),week,label)
        if flow=='sales_order':return build_sales_order_outbound(*args,route_override=options.get('route',''),job_id_override=options.get('job_id',''),**sales_args())
        return build_outbound(args[0],args[1],flow,*args[2:])
    if path=='/api/review-report/sales_order':return build_sales_order_review_report(content('request'),content('inventory'),**sales_args())
    if path=='/api/request-columns/preview':return preview_columns(content('request'),options.get('sheet_name',''),int(options.get('header_row','1')))
    if path=='/api/outbound-metadata':return inspect_outbound_metadata(content('outbound'),filename('outbound'))
    if path=='/api/allocation-review':return review_allocation(content('outbound'),content('allocation'),filename('outbound'))
    if path=='/api/final-pick/sales_order':
        extra={}
        if sys.platform=='emscripten':
            check_retained_drawings(content('outbound'))
            from backend.browser_png import make_qr
            extra['qr_image_factory']=make_qr
        return build_final_pick(content('outbound'),content('allocation'),options.get('route_code',''),
                                options.get('report_complete')=='true',options.get('outlet_sequence',''),
                                options.get('job_id_override',''),day('arrival_date_override',True),**extra)
    raise ValueError('Unsupported browser Excel operation.')
