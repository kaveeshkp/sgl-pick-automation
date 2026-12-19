import assert from 'node:assert/strict';
import {test} from 'node:test';
import ExcelJS from '../frontend/node_modules/exceljs/excel.js';
import {dispatch} from '../frontend/src/excel/engine.ts';
import {ATTRIBUTES} from '../frontend/src/excel/io.ts';
import {inspect} from './helpers/workbook.mjs';
async function file(headers,rows,name='input.xlsx'){const wb=new ExcelJS.Workbook(),sheet=wb.addWorksheet('Request');sheet.addRow(headers);sheet.addRows(rows);return {name,bytes:new Uint8Array(await wb.xlsx.writeBuffer())};}
const settings={barcode_workflow:'true',review_metadata:'true',barcode_job_id:'90001',barcode_load_date:'2026-12-16',barcode_route_sequence:'2',delivery_date:'2026-12-16',arrival_date:'2026-12-16',week:'51',pick_label:'ONLINE ORDER'};
async function inputs(){return {request:await file(['Order number','Item','QTY','Serial','Pick location','Route'],[['CUSTOMER-REF','ITEM',1,'S1','SGABC','SOURCE'],['CUSTOMER-REF','ITEM',1,'S2','SGABC','SOURCE']]),inventory:await file(['Supplier Hu','Pallet','Display Item Number','Actual Qty','Unavailable Qty','Status',...ATTRIBUTES],[['S1','P1','ITEM',1,0,'Available',...ATTRIBUTES.map((_,i)=>i===1?'MODEL-1':'NA')],['S2','P2','ITEM',1,0,'Available',...ATTRIBUTES.map((_,i)=>i===1?'MODEL-2':'NA')]])};}
test('Barcode raw aliases, Load ID generation and explicit route/outlet overrides retain source meaning',async()=>{
 const files=await inputs();const result=await dispatch({path:'/api/validate/barcode',files,options:settings});
 assert.equal(result.unresolved,0);assert.equal(result.included_ready,2);assert.equal(result.rows[0].load_id,'SGABC-261216-2');assert.equal(result.rows[0].route,'SOURCE');assert.equal(result.rows[0].outlet,'SGABC');
 const manual=await dispatch({path:'/api/validate/barcode',files,options:{...settings,barcode_load_id:'MANUAL',barcode_route:'CONFIRMED',barcode_outlet:'none'}});
 assert.equal(manual.rows[0].load_id,'MANUAL');assert.equal(manual.rows[0].route,'CONFIRMED');assert.equal(manual.rows[0].outlet,'NO-OUTLET');
 const missing=await dispatch({path:'/api/validate/barcode',files,options:{barcode_workflow:'true',barcode_job_id:'90001'}});assert.equal(missing.rows[0].load_id,'');assert.ok(missing.unresolved>0);
 await assert.rejects(dispatch({path:'/api/export/barcode',files,options:{...settings,barcode_load_date:'2026-02-30'}}),/valid barcode load date/);
});
test('Barcode exclusions require reasons, revalidate on export and cannot silently remove all rows',async()=>{
 const files=await inputs();const checked=await dispatch({path:'/api/validate/barcode',files,options:settings});const key=checked.rows[0].row_key;
 await assert.rejects(dispatch({path:'/api/validate/barcode',files,options:{...settings,serial_exclusions:JSON.stringify({[key]:''})}}),/Every excluded row/);
 await assert.rejects(dispatch({path:'/api/validate/barcode',files,options:{...settings,serial_exclusions:'{"wrong-key":"Cancelled"}'}}),/does not belong/);
 const out=await dispatch({path:'/api/export/barcode',files,options:{...settings,serial_exclusions:JSON.stringify({[key]:'Cancelled by customer'})}}),sheets=await inspect(out);
 assert.equal(sheets.find(s=>s.name==='OutBound Detail').values.length,2);assert.equal(sheets.find(s=>s.name==='Excluded Rows').values[1][5],'Cancelled by customer');
 await assert.rejects(dispatch({path:'/api/export/barcode',files,options:{...settings,serial_exclusions:JSON.stringify(Object.fromEntries(checked.rows.map(r=>[r.row_key,'Cancelled'])))}}),/Resolve all/);
});
test('Barcode allocation and final export agree on wrong jobs, HU identity and mixed attribute reconciliation',async()=>{
 const files=await inputs(),outbound={name:'outbound.xlsx',bytes:await dispatch({path:'/api/export/barcode',files,options:settings})};
 const allocation=async(rows)=>file(['Load ID','Item Number','Quantity','Pick Location','Pick ID','HU ID'],rows);
 const good=await allocation([['SGABC-261216-2','SGL-ITEM',1,'BIN1','PK1','P1'],['SGABC-261216-2','SGL-ITEM',1,'BIN2','PK2','P2']]);
 const review=async(a)=>dispatch({path:'/api/allocation-review',files:{outbound,allocation:a},options:{pick_flow:'barcode'}});
 const final=async(a)=>dispatch({path:'/api/final-pick/barcode',files:{outbound,allocation:a},options:{report_complete:'true'}});
 assert.equal((await review(good)).blocking,0);const sheets=await inspect(await final(good)),summary=sheets.find(s=>s.name==='Summary');
 const detailReview=await dispatch({path:'/api/allocation-review',files:{outbound,allocation:good},options:{pick_flow:'barcode',include_rows:'true'}});
 assert.deepEqual(detailReview.rows.map(({sources,...row})=>row),[{load_id:'SGABC-261216-2',item:'ITEM',ordered:2,allocated:2}]);
 const finalBytes=await final(good),preview=await dispatch({path:'/api/workbook-view',files:{outbound:{name:'final.xlsx',bytes:finalBytes}},options:{}});
 assert.equal(preview.ordered,2);assert.equal(preview.allocated,2);assert.equal(preview.rows.length,1);assert.equal(preview.metadata.job,'90001');assert.equal(preview.codes[1].value,'SGABC-261216-2');assert.ok(preview.codes.every(code=>code.image.startsWith('data:image/png;base64,')));
 assert.deepEqual(summary.values[1].slice(7,10),[2,2,'BIN1(1) , BIN2(1)']);assert.equal(summary.values[1][3],'MODEL-1 / MODEL-2');assert.equal(sheets.some(s=>s.name==='Sticker'),false);assert.equal(summary.images.length,3);
 for(const bad of [await allocation([['OTHER','ITEM',1,'BIN','PK','P1']]),await allocation([['SGABC-261216-2','ITEM',1,'BIN','PK','WRONG']]),await allocation([['SGABC-261216-2','ITEM',1,'BIN','PK','']]),await allocation([['SGABC-261216-2','ITEM',2,'BIN','PK','P1']])]){
   assert.ok((await review(bad)).blocking>0);await assert.rejects(final(bad));
 }
});

test('workbook preview preserves unknown quantities and rejects an empty Summary',async()=>{
 const wb=new ExcelJS.Workbook(),master=wb.addWorksheet('OutBound MASTER'),summary=wb.addWorksheet('Summary');master.addRow(['SHIP_TO_ZIP','SHIP_TO_ADDR3']);master.addRow(['TEST','ROUTE']);summary.addRow(['DISPLAY_ORDER_NMBER','DISPLAY_ITEM_NUMBER','Order QTY','Allocated QTY','Locations']);summary.addRow(['LOAD','ITEM','unknown',0,'Not Available']);
 const preview=await dispatch({path:'/api/workbook-view',files:{outbound:{name:'test.xlsx',bytes:new Uint8Array(await wb.xlsx.writeBuffer())}},options:{}});assert.equal(preview.ordered,null);assert.equal(preview.allocated,0);assert.equal(preview.rows[0].ordered,null);
 summary.spliceRows(2,1);await assert.rejects(dispatch({path:'/api/workbook-view',files:{outbound:{name:'test.xlsx',bytes:new Uint8Array(await wb.xlsx.writeBuffer())}},options:{}}),/no Summary detail rows/);
});
