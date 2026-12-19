import assert from 'node:assert/strict';
import {test} from 'node:test';
import ExcelJS from '../frontend/node_modules/exceljs/excel.js';
import {collectIssues,issueAction} from '../frontend/src/issueGuidance.ts';
import {dispatch} from '../frontend/src/excel/engine.ts';
async function workbook(headers,rows){const wb=new ExcelJS.Workbook();const s=wb.addWorksheet('Data');s.addRow(headers);s.addRows(rows);return new Uint8Array(await wb.xlsx.writeBuffer());}
test('issues separate exclusions, warnings and unresolved serials with actionable source references',()=>{
 const rows=[{status:'not_found',sheet:'Request',row:2,item:'I',serial:'S',issues:[]},{status:'excluded',sheet:'Request',row:3,item:'I',serial:'E',issues:['Old issue'],resolution:{reason:'Company confirmed cancellation'}},{status:'matched',sheet:'Request',row:4,item:'I',serial:'OK',issues:[],warnings:['Color 0']}];
 const issues=collectIssues(rows,[{level:'blocking',code:'wrong_report',source:'Allocation',message:'Wrong report'}]);
 assert.deepEqual(issues.map(i=>i.severity),['blocking','excluded','warning','blocking']);assert.equal(issues[0].source,'Request row 2');assert.match(issues[0].action,/latest inventory/);assert.equal(issues[1].message,'Company confirmed cancellation');assert.match(issues[3].action,/Load IDs/);assert.match(issueAction('duplicate_serial'),/repeated/);
});
test('file checks use workbook contents, reject wrong and empty reports and accept serial aliases',async()=>{
 const check=async(bytes,role='request')=>dispatch({path:'/api/file-check',options:{role,pick_flow:'month_end'},files:{[role]:{name:'anything.xlsx',bytes}}});
 assert.equal((await check(await workbook(['SERIALS','Item Code','LOCATION'],[['S','I','LOC']]))).rows,1);
 await assert.rejects(check(await workbook(['Wrong'],[['x']])),/Expected one sheet/);
 await assert.rejects(check(await workbook(['Serial','Item Code'],[])),/no data rows/);
 assert.equal((await check(await workbook(['Load ID','Item Number','Quantity','Pick Location','Pick ID'],[['L','I',1,'B','P']]),'allocation')).rows,1);
});
test('issues workbook preserves all records and stores formula-like source values as text',async()=>{
 const issue={severity:'blocking',code:'not_found',source:'Request row 2',item:'=1+1',serial:'001',load:'L',message:'Missing',action:'Check inventory'};
 const bytes=await dispatch({path:'/api/issues-report',options:{issues:JSON.stringify(Array.from({length:125},()=>issue))},files:{}});
 const wb=new ExcelJS.Workbook();await wb.xlsx.load(bytes);const s=wb.getWorksheet('Issues');assert.equal(s.rowCount,126);assert.equal(s.getCell('D2').value,'=1+1');assert.equal(s.getCell('E2').value,'001');assert.equal(s.getCell('H126').value,'Check inventory');assert.ok(s.autoFilter);
});
