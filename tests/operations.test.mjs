import assert from 'node:assert/strict';
import {test} from 'node:test';
import {jobMetrics,jobProgress,matchesStatus,filteredJobs,activityChanges} from '../frontend/src/operations.ts';
const file=(name,hash='hash')=>({key:`key-${hash}`,hash,name,type:'',lastModified:0});
const job=(id,files={},state={})=>({id,flow:'month_end',jobId:id,route:'JAFFNA',step:1,revision:1,updatedAt:'2026-12-16T08:00:00Z',files,metrics:jobMetrics(state)});
test('operation statuses reflect saved checks, not merely a report filename or workflow step',()=>{
 const reviewed={result:{request_rows:1,rows:[{status:'matched',qty:'2',load_id:'LOAD'}],unresolved:0}};
 assert.equal(jobProgress({...job('draft'),step:4}).status,'draft');
 assert.equal(jobProgress(job('review',{}, {result:{request_rows:1,rows:[{status:'not_found',qty:'2'}],unresolved:1}})).status,'needs_review');
 assert.equal(jobProgress(job('ready',{},reviewed)).step,2);
 assert.equal(jobProgress(job('all-excluded',{}, {result:{request_rows:1,rows:[{status:'excluded',qty:'2'}],unresolved:0}})).status,'needs_review');
 const files={outbound:file('out.xlsx'),allocation:file('allocation.xlsx')};
 assert.equal(jobProgress(job('report',files,reviewed)).status,'check_allocation');
 assert.equal(jobProgress(job('bad',files,{...reviewed,allocationReview:{blocking:1,requested_units:2,allocated_units:0}})).status,'allocation_issues');
 assert.equal(jobProgress(job('good',files,{...reviewed,allocationReview:{blocking:0,requested_units:2,allocated_units:2}})).status,'allocation_ready');
 assert.equal(jobProgress(job('invalid',files,{allocationReview:{}})).status,'check_allocation');
 assert.equal(jobProgress(job('waiting',{outbound:file('out.xlsx')})).status,'waiting_allocation');
 assert.equal(jobProgress(job('only-report',{allocation:file('a.xlsx')})).action,'Add HighJump file');
 assert.equal(jobProgress(job('final',{...files,final:file('final.xlsx')})).step,4);
 assert.equal(matchesStatus(job('report',files),'attention'),true);
});
test('operation metrics distinguish rows from units and retain unknown quantities',()=>{
 const metrics=jobMetrics({result:{request_rows:3,rows:[{status:'matched',qty:'4',load_id:'L1'},{status:'matched',qty_int:2,load_id:'L2',warnings:['Color 0']},{status:'excluded',qty:'3',load_id:'L3'}],unresolved:0}});
 assert.equal(metrics.requestedRows,3);assert.equal(metrics.includedRows,2);assert.equal(metrics.requestedUnits,9);assert.equal(metrics.includedUnits,6);assert.equal(metrics.loads,2);assert.equal(metrics.warnings,1);
 assert.equal(jobMetrics({}).includedUnits,null);
 assert.equal(jobMetrics({result:{request_rows:1,rows:[{status:'matched',qty:'not a number'}]}}).includedUnits,null);
});
test('board search and filters use actual job metadata, file names and saved dates',()=>{
 const a=job('17564',{request:file('customer-january.xls')}),b={...job('17565',{outbound:file('out.xlsx')}),flow:'barcode',route:'NORTH',updatedAt:'2026-12-14T08:00:00Z'};
 const filters={query:'',flow:'all',route:'all',status:'all',from:'',to:'',sort:'newest'};
 assert.equal(filteredJobs([b,a],filters)[0].id,'17564');
 assert.deepEqual(filteredJobs([a,b],{...filters,query:'JANUARY'}).map(j=>j.id),['17564']);
 assert.equal(filteredJobs([a,b],{...filters,flow:'barcode',route:'NORTH',status:'waiting_allocation'}).length,1);
 assert.equal(filteredJobs([a,b],{...filters,from:'2026-12-15',to:'2026-12-17'}).length,1);
 const afterMidnight={...a,updatedAt:'2026-12-31T20:00:00Z'};
 assert.equal(filteredJobs([afterMidnight],{...filters,from:'2027-01-01',to:'2027-01-01'}).length,1);
 assert.equal(filteredJobs([afterMidnight],{...filters,from:'2026-12-31',to:'2026-12-31'}).length,0);
});
test('local activity records meaningful file and review changes without claiming external release',()=>{
 const original=job('1',{request:file('a.xlsx')},{result:{request_rows:1,rows:[{status:'matched',qty:1}],unresolved:0}});
 const created=activityChanges(undefined,original,'operator');assert.ok(created.some(e=>e.message==='Job created'));
 assert.equal(activityChanges(original,{...original,revision:99,step:2},'operator').length,0);
 const changed={...original,files:{...original.files,allocation:file('report.xlsx','report')},metrics:{...original.metrics,allocation:{blocking:0,requested:1,allocated:1,warnings:0}}};
 const events=activityChanges(original,changed,'operator');assert.ok(events.some(e=>e.message.startsWith('Allocation report saved')));assert.ok(events.some(e=>e.message.startsWith('Allocation checked')));assert.equal(events.some(e=>/released|uploaded/.test(e.message)),false);
});
