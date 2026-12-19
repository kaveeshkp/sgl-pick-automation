import assert from 'node:assert/strict';
import {test} from 'node:test';
import {templateSettings} from '../frontend/src/workspaceStorage.ts';
import {matchesReviewFilter,needsAttention} from '../frontend/src/reviewFilters.ts';

test('reusable templates retain mappings but never copy dates, file binding or job decisions',()=>{
 const settings=templateSettings({stockCategory:'online',monthEndTemplate:'company_5',pickLabel:'MONTH END',route:'JAFFNA',jobId:'OLD',loadDate:'2026-12-01',arrivalDate:'2026-12-02',decisions:{row:'exclude'},files:{request:'private.xlsx'},columns:{sheet:'Orders',header_row:2,columns:{SKU:'item code'},file_hash:'old-file-hash'}});
 assert.deepEqual(settings,{stockCategory:'online',monthEndTemplate:'company_5',pickLabel:'MONTH END',route:'JAFFNA',columns:{sheet:'Orders',header_row:2,columns:{SKU:'item code'}}});
});
test('review filters distinguish exclusions, blocking decisions and nonblocking source warnings',()=>{
 const excluded={status:'excluded',issues:['Serial appears more than once']};
 const warning={status:'matched',issues:[],warnings:['Inventory Color is 0']};
 const duplicate={status:'matched',issues:['More than one request row resolves to the same inventory serial']};
 const missing={status:'not_found',issues:[]};
 assert.equal(needsAttention(excluded),false);assert.equal(matchesReviewFilter(excluded,'duplicates'),false);assert.equal(matchesReviewFilter(excluded,'excluded'),true);
 assert.equal(needsAttention(warning),true);assert.equal(matchesReviewFilter(warning,'attributes'),true);assert.equal(matchesReviewFilter(warning,'ready'),true);
 assert.equal(matchesReviewFilter(duplicate,'duplicates'),true);assert.equal(matchesReviewFilter(duplicate,'ready'),false);
 assert.equal(matchesReviewFilter(missing,'missing'),true);assert.equal(matchesReviewFilter({status:'matched',ready:false,issues:[]},'attention'),true);
});
