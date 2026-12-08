"""Header mapping and factual cross-file checks; original files are never edited."""
from collections import defaultdict
from io import BytesIO
from openpyxl import load_workbook
from backend.excel import text, sha256_hex, read_table, SO_ALIASES
from backend.allocation import quantity, inspect_outbound_metadata

REQUEST_FIELDS = {'item code', 'req qty', 'req location', 'approved no', 'route sq', 'job id', 'route', 'comments', 'sales order no', 'customer name'}


def preview_columns(content, sheet_name='', header_row=1):
    if not isinstance(header_row,int) or isinstance(header_row,bool) or not 1 <= header_row <= 20:
        raise ValueError('Header row must be between 1 and 20')
    wb=load_workbook(BytesIO(content),read_only=True,data_only=True)
    try:
        name=sheet_name or wb.sheetnames[0]
        if name not in wb.sheetnames:
            raise ValueError('Selected worksheet was not found')
        values=next(wb[name].iter_rows(min_row=header_row,max_row=header_row,max_col=80,values_only=True))
        headers=[text(v) for v in values if text(v)]
        if not headers or any(len(h)>150 for h in headers):
            raise ValueError('Select a header row containing short column names')
        if len(set(h.lower() for h in headers)) != len(headers):
            raise ValueError('Selected header row has duplicate names; choose a different row')
        return {'sheets':wb.sheetnames,'sheet':name,'header_row':header_row,'headers':headers,'file_hash':sha256_hex(content)}
    finally:
        wb.close()


def validate_column_mapping(content, mapping):
    if not isinstance(mapping,dict) or mapping.get('file_hash') != sha256_hex(content):
        raise ValueError('Column mapping belongs to a different request file. Review it again.')
    preview=preview_columns(content,text(mapping.get('sheet')),mapping.get('header_row',1))
    columns=mapping.get('columns')
    if not isinstance(columns,dict) or not columns:
        raise ValueError('Confirm the request column mapping first')
    headers={h.lower() for h in preview['headers']}
    aliases=dict(SO_ALIASES)
    for source,target in columns.items():
        if not isinstance(source,str) or source.lower() not in headers or target not in REQUEST_FIELDS:
            raise ValueError('Column mapping contains an unknown source or target')
        if source.lower() in ('sales order no','sales order number') and target=='approved no':
            raise ValueError('Sales Order No is a sales reference, not a Load ID. Use special-order setup.')
        aliases[source.lower()]=target
    mapped=[aliases.get(h.lower(),h.lower()) for h in preview['headers']]
    if len(set(mapped))!=len(mapped):
        raise ValueError('Two columns map to the same field; keep only one mapping')
    if not {'item code','req qty','req location'}.issubset(mapped):
        raise ValueError('Map Item Code, Quantity and Outlet / Picked Location before continuing')
    return preview,aliases


def review_allocation(outbound, allocation, filename=''):
    metadata=inspect_outbound_metadata(outbound,filename)
    wb=load_workbook(BytesIO(outbound),read_only=True,data_only=True)
    try:
        rows=iter(wb['OutBound Detail'].values);headers=next(rows)
        demand=defaultdict(int)
        for r in rows:
            row=dict(zip(headers,r));load=text(row.get('DISPLAY_ORDER_NMBER'));item=text(row.get('DISPLAY_ITEM_NUMBER'))
            if load and item:demand[(load,item)]+=quantity(row.get('QTY'))
    finally:wb.close()
    loads=set(metadata['loads']);totals=defaultdict(int);seen=set();issues=[];foreign=set()
    def issue(level,code,message,source):issues.append({'level':level,'code':code,'message':message,'source':source})
    for message in metadata['warnings']:issue('warning','metadata',message,'Saved outbound workbook')
    records=read_table(allocation,{'load id','item number','quantity','pick location','pick id'})
    for record in records:
        row=record['values'];load=text(row.get('load id'));item=text(row.get('item number'))
        if load not in loads:
            if load:foreign.add(load)
            continue
        if (load,item) not in demand and item.startswith('SGL-'):item=item[4:]
        source=f"Allocation {record['sheet']} row {record['row']}"
        if (load,item) not in demand:
            issue('blocking','unknown_item',f'{item} is allocated to {load}, but is absent from its outbound order.',source)
            continue
        identity=tuple(text(row.get(k)) for k in ('pick id','work q id','load id','item number','quantity','lot number','hu id','pick location','picking flow','pick rule'))
        if identity in seen:
            issue('blocking','duplicate',f'Duplicate allocation row for {item}, Pick ID {text(row.get("pick id"))}.',source)
            continue
        seen.add(identity)
        try:qty=quantity(row.get('quantity'))
        except ValueError:
            issue('blocking','quantity',f'Invalid allocation quantity for {item}.',source);continue
        if not text(row.get('pick id')) or (qty and not text(row.get('pick location'))):
            issue('blocking','missing_fields',f'Missing Pick ID or pick location for {item}.',source)
        totals[(load,item)]+=qty
    for pair,ordered in demand.items():
        actual=totals[pair];load,item=pair
        if actual>ordered:issue('blocking','overallocated',f'{load} / {item}: allocated {actual}, ordered {ordered}.','Outbound Detail + allocation')
        elif actual<ordered:issue('warning','shortage',f'{load} / {item}: ordered {ordered}, allocated {actual}, short {ordered-actual}.','Outbound Detail + allocation')
    return {'issues':issues,'blocking':sum(i['level']=='blocking' for i in issues),
            'requested_units':sum(demand.values()),'allocated_units':sum(totals.values()),
            'other_loads_ignored':len(foreign),'report_rows':len(records),
            'note':'Missing allocation is treated as zero only after you confirm the report is complete.'}
