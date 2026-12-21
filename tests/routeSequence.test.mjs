import assert from 'node:assert/strict';
import {test} from 'node:test';
import {readFile} from 'node:fs/promises';
import * as XLSX from '../frontend/node_modules/xlsx/xlsx.mjs';
import {missingOutletSequences, outletGroup} from '../frontend/src/excel/routeSequence.ts';
import {dispatch} from '../frontend/src/excel/engine.ts';
import {unzipSync,strFromU8} from '../frontend/node_modules/fflate/esm/index.mjs';
const line=(outlet,sequence='',loadId='',route='')=>({outlet,sequence,loadId,route});
test('missing numbers follow distinct outlet order, repeat for components, and reserve later explicit numbers',()=>{
  const input=[line('A'),line('B','1'),line('A'),line('C'),line('D','','D-261212-3')];
  const result=missingOutletSequences(input);
  assert.equal(result.get(outletGroup(input[0])),'2');
  assert.equal(result.get(outletGroup(input[3])),'4');
  assert.equal(result.size,2);
  assert.deepEqual([...missingOutletSequences(input)],[...result]);
});
test('explicit numbers are shared within their route, while ambiguous groups and missing outlets stay unresolved',()=>{
  const input=[line('A'),line('A','7'),line('B','2'),line('B','3'),line('B'),line(''),line('A','','','SECOND')];
  const result=missingOutletSequences(input);
  assert.equal(result.get(outletGroup(input[0])),'7');
  assert.equal(result.get(outletGroup(input[4])),undefined);
  assert.equal(result.get(outletGroup(input[5])),undefined);
  assert.equal(result.get(outletGroup(input[6])),'1');
});
test('edited outlet sequences reject collisions and leave prepared or ambiguous groups protected',()=>{
  const input=[line('A'),line('B'),line('C','7')];
  const key=outletGroup(input[0]);
  assert.equal(missingOutletSequences(input,{[key]:'9'}).get(key),'9');
  for(const number of ['0','-1','1.5','2','7']) assert.throws(()=>missingOutletSequences(input,{[key]:number}),/sequence/i);
  assert.throws(()=>missingOutletSequences(input,{[outletGroup(input[2])]:'9'}),/automatically/i);
});
test('final-pick QR anchors use valid one-cell XML without the two-cell-only editAs attribute',async()=>{
  const contract=JSON.parse(await readFile(new URL('./fixtures/excel-contract.json',import.meta.url),'utf8'));
  const sample=contract.cases.find(c=>c.path==='/api/final-pick/sales_order' && !c.error);
  assert.ok(sample);
  const files=Object.fromEntries(Object.entries(sample.files).map(([role,file])=>[role,{name:file.name,bytes:new Uint8Array(Buffer.from(contract.files[file.id],'base64'))}]));
  const output=await dispatch({path:sample.path,options:sample.options,files});
  const drawings=Object.entries(unzipSync(new Uint8Array(output))).filter(([name])=>/^xl\/drawings\/drawing\d+\.xml$/.test(name));
  assert.ok(drawings.length);
  for(const [,bytes] of drawings){const xml=strFromU8(bytes);assert.match(xml,/<xdr:oneCellAnchor/);assert.doesNotMatch(xml,/<xdr:oneCellAnchor[^>]*editAs=/);}
});
test('automatic Load IDs survive validation, AC expansion and export without replacing prepared IDs',async()=>{
  const contract=JSON.parse(await readFile(new URL('./fixtures/excel-contract.json',import.meta.url),'utf8'));
  const sample=contract.cases.find(c=>c.path==='/api/validate/sales_order' && c.expected?.rows?.some(r=>r.ready));
  const item=sample.expected.rows.find(r=>r.ready).item;
  const workbook=(data)=>{
    const wb=XLSX.utils.book_new();XLSX.utils.book_append_sheet(wb,XLSX.utils.aoa_to_sheet(data),'Orders');
    return XLSX.write(wb,{type:'array',bookType:'xlsx'});
  };
  const input={path:'/api/validate/sales_order',files:{
    request:{name:'request.xlsx',bytes:workbook([
      ['Requested Location','Item Code','Approved Qty','Route Seq','Request No','Route','Job ID'],
      ['OUTLET-A',item,1,'','','KANDY','DEMO'],
      ['OUTLET-B',item,1,'5','','KANDY','DEMO'],
      ['OUTLET-A',item,1,'','','KANDY','DEMO'],
      ['OUTLET-C',item,1,'','KEEP-ORIGINAL','KANDY','DEMO'],
    ])},
    inventory:{name:'inventory.xlsx',bytes:new Uint8Array(Buffer.from(contract.files[sample.files.inventory.id],'base64'))},
  },options:{load_date:'2026-12-12',resolutions:{settings:{stock_selection:'highest_stock',route_sequence:'outlet_order',component_mode:'confirmed',components:[{parent:item,component:item+'-IN',multiplier:1}]}}}};
  const result=await dispatch(input);
  assert.deepEqual(result.rows.filter(r=>!r.is_variant).map(r=>r.load_id),['OUTLET-A-261212-1','OUTLET-B-261212-5','OUTLET-A-261212-1','KEEP-ORIGINAL']);
  assert.deepEqual(result.rows.filter(r=>r.is_variant).map(r=>r.load_id),['OUTLET-A-261212-1','OUTLET-B-261212-5','OUTLET-A-261212-1','KEEP-ORIGINAL']);
  const edits={[outletGroup(line('OUTLET-A','','','KANDY'))]:'9'};
  const changed=await dispatch({...input,options:{...input.options,resolutions:{settings:{...input.options.resolutions.settings,route_sequence_overrides:edits}}}});
  assert.equal(changed.rows.filter(r=>r.outlet==='OUTLET-A').every(r=>r.load_id==='OUTLET-A-261212-9' && r.route_sequence_source==='automatic'),true);
  assert.equal(changed.rows.find(r=>r.outlet==='OUTLET-C').load_id,'KEEP-ORIGINAL');
  const exported=await dispatch({...input,path:'/api/export/sales_order',options:{...input.options,
    delivery_date:'2026-12-12',arrival_date:'2026-12-12',week:'50',pick_label:'ROUTE PICK',
    resolutions:{settings:{...input.options.resolutions.settings,route_sequence_overrides:edits,components:[]}},
  }});
  const output=XLSX.read(exported,{type:'array'});
  const cells=output.SheetNames.flatMap(name=>XLSX.utils.sheet_to_json(output.Sheets[name],{header:1}).flat());
  for(const id of ['OUTLET-A-261212-9','OUTLET-B-261212-5','KEEP-ORIGINAL']) assert.ok(cells.includes(id),id);
  const withoutDate=await dispatch({...input,options:{...input.options,load_date:''}});
  assert.equal(withoutDate.rows[0].ready,false);
  assert.ok(withoutDate.rows[0].issues.some(s=>s.includes('Load Date')));
  // Review decisions are bound to the numbering policy just like stock settings.
  const selected=result.rows.find(r=>r.selected_tuple_key);
  assert.ok(selected);
  await assert.rejects(dispatch({...input,options:{...input.options,resolutions:{file_hashes:result.file_hashes,settings:{...input.options.resolutions.settings,route_sequence:'manual'},decisions:{[selected.row_key]:{action:'select',tuple_key:selected.selected_tuple_key}}}}}),/changed|review/i);
});
test('Sales auto stock follows source location per row, independent of custom destination and overrides',async()=>{
  const workbook=(data)=>{
    const wb=XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb,XLSX.utils.aoa_to_sheet(data),'Sheet2');
    return {name:'test.xlsx',bytes:XLSX.write(wb,{type:'array',bookType:'xlsx'})};
  };
  const attrs=['Color','Size','Style','Supplier','Plant','Client SO','Client SO Line','Po Cust Dec','Customer Ref Number','Item Id','Invoice Number 1'];
  const inventory=workbook([
    ['Display Item Number','Actual Qty','Unavailable Qty','Status',...attrs],
    ...['NA','ONLINE'].map(client=>['A',5,0,'Available','1','M','NA','NA','GOD',client,'NA','NA','NA','NA','NA']),
  ]);
  const settings={stock_category:'auto',stock_selection:'highest_stock'};
  const run=(request,extra={},resolution={})=>dispatch({path:'/api/validate/sales_order',files:{request,inventory},
    options:{resolutions:{settings:{...settings,...extra},...resolution}}});
  const header=['Sales Order No','Item Code','Qty or Serial Number'];
  const missing=workbook([header,['SO1','A',1]]);
  const first=(await run(missing)).rows[0];
  assert.equal(first.stock_category,'normal');
  assert.equal(first.sales_order_no,'SO1');
  assert.equal(first.load_id,'');
  assert.equal(first.ready,false);
  await assert.rejects(run(workbook([header,['SO1','A','SN19']])),/Barcode Pick/);
  const mixed=workbook([[...header,'Req Location'],['SO1','A',1,'  '],['SO2','A',2,'AB']]);
  const config={load_details:{load_id:'LOAD',outlet:'DEST',outlet_sequence:'1'}};
  const review=await run(mixed,config);
  assert.deepEqual(review.rows.map(r=>[r.stock_category,r.selected_attributes[5],r.ready]),[['normal','NA',true],['online','ONLINE',true]]);
  const changed=await run(mixed,config,{file_hashes:review.file_hashes,decisions:{[review.rows[1].row_key]:{stock_category:'normal'}}});
  assert.equal(changed.rows[1].stock_before_line,4);
  assert.deepEqual((await run(mixed,{...config,stock_category:'online'})).rows.map(r=>r.stock_category),['online','online']);
});
