import fs from 'node:fs/promises';
import assert from 'node:assert/strict';
import {performance} from 'node:perf_hooks';
import {prepare} from '../src/read.mjs';

const source=process.env.SGL_PRIVATE_PICK_DIR;
if(!source)throw new Error('Set SGL_PRIVATE_PICK_DIR to your private completed-job folder.');
const out=new URL('../../artifacts/worker-proof/',import.meta.url);
const baseline=JSON.parse(await fs.readFile(new URL('baseline.json',out),'utf8'));
const started=performance.now();
const [request,inventory,master]=await Promise.all(['CUS REQ.xlsx','Search_Inventory_Report-3PL.xlsx','ITEM_MASTER/Items.xlsx'].map(n=>fs.readFile(`${source}/${n}`)));
const prepared=prepare(request,inventory,master);
const parserMs=performance.now()-started;
assert.equal(prepared.source_inventory_rows,baseline.inventory_rows);
const base='http://127.0.0.1:18787';
async function post(path,data){const response=await fetch(base+path,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(data)});if(!response.ok)throw new Error(await response.text());return response;}
const initial=await (await post('/match',prepared)).json();
const fields=['tuple_key','attributes','source_rows','unallocated_qty','total_available_qty','eligible'];
for(const expected of baseline.rows){
  const actual=initial.rows.find(r=>r.row_key===expected.row_key);assert.ok(actual);assert.equal(actual.status,expected.status);assert.equal(actual.qty,expected.qty);assert.equal(actual.uom,expected.uom);
  const pick=rows=>rows.map(c=>Object.fromEntries(fields.map(k=>[k,c[k]]))).sort((a,b)=>a.tuple_key.localeCompare(b.tuple_key));
  assert.deepEqual(pick(actual.candidates),pick(expected.candidates));
}
const decisions=Object.fromEntries(initial.rows.map(r=>{
  const selected=r.candidates.filter(c=>c.eligible&&JSON.stringify(c.attributes)===JSON.stringify(baseline.reference_attributes[r.item]));assert.equal(selected.length,1);
  return [r.row_key,{action:'select_tuple',tuple_key:selected[0].tuple_key,reason:'Reproduce the recorded company choice for comparison only'}];
}));
const input={...prepared,decisions,metadata:baseline.metadata};
const resolved=await (await post('/match',input)).json();assert.equal(resolved.unresolved,0);assert.equal(resolved.ordered_units,6);
const response=await post('/outbound',input);
await fs.writeFile(new URL('SGL_worker_proof_outbound.xlsx',out),Buffer.from(await response.arrayBuffer()));
const report={runtime:'local Cloudflare workerd via Wrangler',parser:'SheetJS running in Node harness; same module intended for browser',source_inventory_rows:prepared.source_inventory_rows,inventory_rows_sent_to_worker:prepared.inventory.length,expanded_rows:resolved.rows.length,all_candidate_groups_match_python:true,ordered_units:resolved.ordered_units,node_parser_ms:Math.round(parserMs),local_worker_match_wall_ms:resolved.worker_elapsed_ms,local_worker_export_wall_ms:Number(response.headers.get('X-Proof-Elapsed-Ms')),cloud_deployed:false,cloud_data_uploads:0,limits_note:'Local wall timings do not prove Free-plan 10ms CPU or 128MB memory compliance.'};
await fs.writeFile(new URL('result.json',out),JSON.stringify(report,null,2));console.log(JSON.stringify(report,null,2));
