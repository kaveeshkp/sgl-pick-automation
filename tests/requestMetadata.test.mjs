import assert from 'node:assert/strict';
import test from 'node:test';
import {requestMetadata} from '../frontend/src/requestMetadata.ts';

const row=(job_id='17654',route='KANDY',load_id='LOAD-1',status='matched')=>({job_id,route,load_id,status});

test('consistent workbook metadata fills fields without manual entry',()=>{
  const metadata=requestMetadata([row(),row()]);
  assert.equal(metadata.job.value,'17654');assert.equal(metadata.job.needsInput,false);
  assert.equal(metadata.route.value,'KANDY');assert.equal(metadata.route.needsInput,false);
});
test('missing or conflicting workbook values require input rather than choosing the first',()=>{
  for(const rows of [[],[row('')],[row(),row('')],[row(),row('99999')]]) {
    const metadata=requestMetadata(rows);assert.equal(metadata.job.value,'');assert.equal(metadata.job.needsInput,true);
  }
  for(const rows of [[row('17654','')],[row(),row('17654','COLOMBO')]]) {
    const metadata=requestMetadata(rows);assert.equal(metadata.route.value,'');assert.equal(metadata.route.needsInput,true);
  }
});
test('different complete routes on different loads are preserved, not overwritten by one route',()=>{
  const metadata=requestMetadata([row(),row('17654','COLOMBO','LOAD-2')]);
  assert.equal(metadata.route.value,'');assert.equal(metadata.route.needsInput,false);
  assert.deepEqual(metadata.route.values,['KANDY','COLOMBO']);
});
test('excluded lines do not introduce metadata conflicts',()=>{
  const metadata=requestMetadata([row(),row('other','other','LOAD-1','excluded')]);
  assert.equal(metadata.job.value,'17654');assert.equal(metadata.route.value,'KANDY');
});
