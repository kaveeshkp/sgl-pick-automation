// Read-only checks against private samples; no generated workbooks are saved.
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {serialRequests, matchSerials} from '../frontend/src/excel/serial.ts';
import {sheetRecords} from '../frontend/src/excel/io.ts';
import {dispatch} from '../frontend/src/excel/engine.ts';
const root = new URL('../SGL -MONTH END/',import.meta.url);
const input = async name => ({name,bytes:new Uint8Array(await readFile(new URL(name,root)))});
const request = await input('CUSTOMER REQ - 1st.xlsx');
const prepared = await input('20261101 2nd.xlsx');
const inventory = await input('Inventory_Report 3rd.xlsx');
const options = {month_end_workflow:'true',month_end_job_id:'16973',load_date:'2026-11-01'};
const raw = serialRequests(request.bytes,'month_end',options);
const reference = serialRequests(prepared.bytes,'month_end',options);
assert.equal(raw.length,446); assert.equal(reference.length,446);
for (const [index,r] of raw.entries()) assert.equal(r.values['approved no'],reference[index].values['approved no'],`Load ID differs at source row ${r.row}`);
const changedSerials = raw.filter((r,index)=>String(r.values.serial)!==String(reference[index].values.serial)).length;
console.log(JSON.stringify({prepared_serial_changes:changedSerials}));
const result = matchSerials(request.bytes,inventory.bytes,'month_end',options);
assert.equal(result.request_rows,446);
assert.equal(result.excluded,0);
assert.equal(result.included_ready + result.unresolved,446);
const status = Object.fromEntries([...new Set(result.rows.map(r=>r.status))].map(s=>[s,result.rows.filter(r=>r.status===s).length]));
console.log(JSON.stringify({request_rows:result.request_rows,ready:result.included_ready,unresolved:result.unresolved,status}));
const outbound = await input('SGL BC Pick -JOB ID -16973 4th.xlsx');
const allocation = await input('Allocation_Monitoring - 5th.xlsx');
const masters = sheetRecords(outbound.bytes,'OutBound MASTER');
// The saved reference has inconsistent H-row prefixes. Correct only a test copy
// in memory to test the supplied report against the intended Detail Load IDs.
const {default: ExcelJS} = await import('../frontend/node_modules/exceljs/excel.js');
const wb = new ExcelJS.Workbook(); await wb.xlsx.load(outbound.bytes);
const sheet = wb.getWorksheet('OutBound MASTER');
const header = sheet.getRow(1).values;
for(let row=2;row<=sheet.rowCount;row++) sheet.getRow(row).getCell(header.indexOf('LOAD_ID')).value = masters[row-2].DISPLAY_ORDER_NUMBER;
const corrected = {name:'reference-copy.xlsx',bytes:new Uint8Array(await wb.xlsx.writeBuffer())};
const review = await dispatch({path:'/api/allocation-review',files:{outbound:corrected,allocation},options:{pick_flow:'month_end'}});
assert.ok(review.issues.some(i=>i.code==='wrong_report' && i.level==='blocking'));
console.log('Passed: all 446 generated Load IDs match prepared sample; unresolved rows remain visible; unrelated allocation is blocked. Original files unchanged.');
