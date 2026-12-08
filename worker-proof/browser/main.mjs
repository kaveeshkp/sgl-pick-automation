import './style.css';
const app=document.querySelector('#app');
app.innerHTML=`<main><header><div><small>SGL · LOCAL FEASIBILITY TRIAL</small><h1>Browser processing</h1><p>Read Excel and create the HighJump file in a background Web Worker.</p></div><span class="badge">Experimental · Single load</span></header>
<aside>This trial supports whole-number quantities and the default AC component suffixes. It does not replace the main app. Files stay on this computer; nothing is sent to Cloudflare.</aside>
<section><h2>1. Add real job files</h2><div class="files"><label>Customer request<input id="request" type="file" accept=".xlsx,.xlsm"></label><label>Inventory report<input id="inventory" type="file" accept=".xlsx,.xlsm"></label><label>Item Master<input id="master" type="file" accept=".xlsx,.xlsm"></label></div><button id="prepare">Check files</button><span id="heartbeat">UI responsiveness check: 0</span></section>
<p id="status" role="status">Choose the three files to begin.</p><p id="error" role="alert"></p>
<section id="review" hidden><h2>2. Review stock choices</h2><label>Stock source<select id="category"><option value="normal">SGL Location / Normal</option><option value="online">ONLINE Location</option><option value="other">Other stock</option></select></label><p id="counts"></p><div id="rows"></div></section>
<section><h2>3. Confirm this load</h2><p>Enter the job details. These values are operator inputs, not inferred from the filename.</p><form id="export"><div class="metadata">
<label>Load ID<input name="load_id" required></label><label>Destination / outlet<input name="outlet" required></label><label>Outlet sequence<input name="outlet_sequence" type="number" min="1" step="1" required></label><label>Route<input name="route" required></label><label>Job ID<input name="job_id" required></label><label>Pick label<input name="pick_label" required></label><label>Delivery date<input name="delivery_date" type="date" required></label><label>Arrival date<input name="arrival_date" type="date" required></label><label>Week<input name="week" type="number" min="1" max="53" step="1" required></label></div><button id="download" disabled>Create HighJump Excel</button></form></section><footer>Allocation, QR codes, stickers, D1 and cloud login are not part of this trial.</footer></main>`;
const $=id=>document.getElementById(id);
let worker,seq=0,pending=new Map(),decisions={},result,busy=false,prepared=false;
const files=['request','inventory','master'];
function createWorker(){
  worker=new Worker(new URL('./process.worker.mjs',import.meta.url),{type:'module'});
  worker.onmessage=({data})=>{
    const task=pending.get(data.id);if(!task)return;
    if(data.stage)$('status').textContent=data.stage;
    if(data.done){pending.delete(data.id);data.error?task.reject(new Error(data.error)):task.resolve(data);}
  };
  worker.onerror=()=>{for(const task of pending.values())task.reject(new Error('Background processing failed. Choose smaller files or use the main Python app.'));pending.clear();};
}
createWorker();
function run(operation,data={},transfer=[]){return new Promise((resolve,reject)=>{const id=++seq;pending.set(id,{resolve,reject});worker.postMessage({id,operation,...data},transfer);});}
function updateBusy(value){busy=value;document.querySelectorAll('input,select,button').forEach(e=>e.disabled=value);$('download').disabled=value||!result||result.unresolved>0;}
function invalidate(){prepared=false;result=undefined;decisions={};$('review').hidden=true;$('download').disabled=true;$('error').textContent='';$('status').textContent='Files changed. Check files again.';worker.terminate();createWorker();}
for(const id of files)$(id).onchange=invalidate;
function render(data){
  result=data.result;$('review').hidden=false;
  $('counts').textContent=`${result.rows.length} item rows · ${result.ordered_units} ordered units · ${result.unresolved} need review`;
  $('rows').replaceChildren();
  for(const row of result.rows){
    const card=document.createElement('article');const title=document.createElement('h3');title.textContent=`${row.item} · Qty ${row.qty}`;card.append(title);
    const note=document.createElement('p');note.textContent=row.parent?`AC component of ${row.parent}`:'Customer request item';card.append(note);
    const select=document.createElement('select');select.setAttribute('aria-label',`Stock for ${row.item}`);
    const placeholder=document.createElement('option');placeholder.value='';placeholder.textContent='Choose stock…';select.append(placeholder);
    for(const candidate of row.candidates.filter(c=>c.eligible)){
      const option=document.createElement('option');option.value=candidate.tuple_key;
      option.textContent=`${candidate.attributes[1]} · supplier ${candidate.attributes[3]} · color ${candidate.attributes[0]} · ${candidate.unallocated_qty} available`;
      option.selected=row.selected_tuple_key===candidate.tuple_key;select.append(option);
    }
    select.onchange=async()=>{
      if(select.value)decisions[row.row_key]={action:'select_tuple',tuple_key:select.value};else delete decisions[row.row_key];
      await perform(async()=>render(await run('match',{category:$('category').value,decisions})));
    };card.append(select);
    if(row.stock_shortfall){const warning=document.createElement('p');warning.textContent=`Short ${row.stock_shortfall} unit(s). This remains a non-blocking warning.`;warning.className='warning';card.append(warning);}
    if(!row.candidates.some(c=>c.eligible)){const note=document.createElement('p');note.textContent='No stock in this category. Use another category or return to the main app.';card.append(note);}
    $('rows').append(card);
  }
}
async function perform(action){if(busy)return;updateBusy(true);$('error').textContent='';try{await action();}catch(e){$('error').textContent=e.message;}finally{updateBusy(false);}}
$('prepare').onclick=()=>perform(async()=>{
  const selected=files.map(id=>$(id).files[0]);if(selected.some(f=>!f))throw new Error('Choose customer request, inventory and Item Master.');
  if(selected.some(f=>f.size>25*1024*1024))throw new Error('Each file must be at most 25 MB for this trial.');
  result=undefined;prepared=false;decisions={};$('review').hidden=true;$('status').textContent='Loading files…';
  const start=performance.now();const buffers=await Promise.all(selected.map(f=>f.arrayBuffer()));
  const data=await run('prepare',{request:buffers[0],inventory:buffers[1],master:buffers[2]},buffers);
  prepared=true;$('category').value='normal';render(data);
  $('status').textContent=`Checked ${data.inventoryRows.toLocaleString()} inventory rows; ${data.relevantRows.toLocaleString()} relate to this order. Background processing: ${((performance.now()-start)/1000).toFixed(1)} seconds.`;
});
$('category').onchange=()=>perform(async()=>{decisions={};render(await run('match',{category:$('category').value,decisions}));});
$('export').onsubmit=event=>{event.preventDefault();const metadata=Object.fromEntries(new FormData($('export')));void perform(async()=>{
  if(!prepared)throw new Error('Check the files first.');
  $('status').textContent='Creating Excel in the background…';
  const data=await run('export',{category:$('category').value,decisions,metadata});render(data);
  const url=URL.createObjectURL(new Blob([data.bytes],{type:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'}));const a=document.createElement('a');a.href=url;a.download='SGL_browser_proof_outbound.xlsx';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);$('status').textContent='HighJump file created locally. Compare it with the verified Python output before live use.';
});};
let ticks=0;setInterval(()=>{$('heartbeat').textContent=`UI responsiveness check: ${++ticks}`;},250);
