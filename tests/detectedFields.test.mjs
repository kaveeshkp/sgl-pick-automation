import assert from 'node:assert/strict';
import {test} from 'node:test';
import {detectFields} from '../frontend/src/detectedFields.ts';
import {autofillPlan,clearAutofill} from '../frontend/src/autofillPlan.ts';
const row=(more={})=>({values:{'job id':'J1',route:'NORTH','approved no':'LOAD-1',...more}});
const blank=()=>({jobId:'',route:'',customLoadId:'',loadDate:'',deliveryDate:'',arrivalDate:'',week:''});
test('request details use complete consistent source fields and derive week only from a valid delivery date',()=>{
 const result=detectFields([row({'delivery date':new Date('2026-12-16T00:00:00Z'),'arrival date':'2026-12-17'}),row({'delivery date':'2026-12-16','arrival date':'2026-12-17'})]);
 assert.equal(result.jobId.value,'J1');assert.equal(result.route.value,'NORTH');assert.equal(result.loadId.value,'LOAD-1');assert.equal(result.deliveryDate.value,'2026-12-16');assert.equal(result.week.value,'51');assert.equal(result.week.derived,true);assert.equal(result.loadDate.state,'missing');
 const original=detectFields([row()]);assert.equal(original.deliveryDate.value,'');assert.equal(original.arrivalDate.value,'');assert.equal(original.week.value,'');
});
test('mixed, incomplete and ambiguous fields never become global overrides',()=>{
 const mixed=detectFields([row(),row({'job id':'J2',route:'SOUTH','approved no':'LOAD-2'})]);
 for(const field of ['jobId','route','loadId']){assert.equal(mixed[field].state,'mixed');assert.equal(mixed[field].value,'');}
 const partial=detectFields([row(),row({'job id':'','approved no':''})]);assert.equal(partial.jobId.state,'incomplete');assert.equal(partial.loadId.state,'incomplete');
 for(const value of ['12/01/2026','2026-02-30','0000-12-01',46790])assert.equal(detectFields([row({'delivery date':value})]).deliveryDate.state,'invalid');
 const conflict=detectFields([row({'week number':'50',week:'51','delivery date':'2026-12-16'})]);assert.equal(conflict.week.state,'invalid');assert.equal(conflict.week.value,'');
});
test('autofill preserves manual values, explicit clearing and per-row Month End Load IDs',()=>{
 const metadata=detectFields([row({'delivery date':'2026-12-16'})]);
 const current={...blank(),jobId:'MANUAL',route:'TEMPLATE',week:'49'};
 const plan=autofillPlan(current,{},new Set(['arrivalDate']),metadata,'barcode');
 assert.equal(plan.changes.jobId,undefined);assert.equal(plan.changes.route,undefined);assert.equal(plan.changes.week,undefined);assert.equal(plan.changes.customLoadId,'LOAD-1');assert.equal(plan.changes.deliveryDate,'2026-12-16');
 assert.equal(autofillPlan(blank(),{},new Set(),metadata,'month_end').changes.customLoadId,undefined);
 assert.equal(autofillPlan(blank(),{},new Set(['jobId']),metadata,'barcode').changes.jobId,undefined);
 const conflictingDate=autofillPlan({...blank(),deliveryDate:'2026-12-01'},{},new Set(),metadata,'barcode');assert.equal(conflictingDate.changes.week,undefined);
});
test('replacement and changed mappings clear only previously auto-populated values',()=>{
 const automatic={jobId:'J1',customLoadId:'LOAD-1',deliveryDate:'2026-12-16',route:'NORTH'};
 const current={...blank(),...automatic,route:'CORRECTED'};
 assert.deepEqual(clearAutofill(current,automatic,new Set()),{jobId:'',customLoadId:'',deliveryDate:''});
 const mixed=detectFields([row(),row({'job id':'J2','approved no':'LOAD-2'})]);
 const plan=autofillPlan(current,automatic,new Set(['route']),mixed,'barcode');assert.equal(plan.changes.jobId,'');assert.equal(plan.changes.customLoadId,'');assert.equal(plan.changes.route,undefined);
});
