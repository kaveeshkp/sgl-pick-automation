import {useState,useEffect} from 'react';
export type ColumnMapping={file_hash:string;sheet:string;header_row:number;columns:Record<string,string>};
type Preview={file_hash:string;sheet:string;header_row:number;headers:string[];sheets:string[]};
const fields=[['item code','Item code *'],['req qty','Requested quantity *'],['req location','Outlet / Picked Location'],['approved no','Existing Load ID / prepared Request No'],['route sq','Route sequence'],['job id','Job ID'],['route','Route'],['sales order no','Sales Order reference'],['customer name','Customer name'],['comments','Comments']];
export function RequestColumns({file,serial,available,storageKey,preview,suggest,apply}: {file:File;serial:boolean;available:boolean;storageKey:string;preview:(file:File,sheet:string,row:number)=>Promise<Preview>;suggest:(headers:string[])=>Promise<{columns:Record<string,string>}>;apply:(mapping:ColumnMapping)=>void}){
  const [sheet,setSheet]=useState('');const [row,setRow]=useState(1);const [data,setData]=useState<Preview>();
  const [columns,setColumns]=useState<Record<string,string>>({});const [busy,setBusy]=useState(false);const [error,setError]=useState('');const [saved,setSaved]=useState<Record<string,string>>();const [applied,setApplied]=useState(false);
  useEffect(()=>{setData(undefined);setColumns({});setSheet('');setRow(1);setSaved(undefined);setApplied(false);setError('');},[file]);
  const signature=(p:Preview)=>JSON.stringify([p.sheet,p.header_row,p.headers]);
  async function inspect(){setBusy(true);setError('');setApplied(false);try{const p=await preview(file,sheet,row);setData(p);setSheet(p.sheet);setColumns({});setSaved(undefined);try{const stored=JSON.parse(localStorage.getItem(storageKey) || '{}');setSaved(stored[signature(p)]);}catch{/* Mapping memory is optional. */}}catch(e){setError(e instanceof Error?e.message:'Cannot read columns');}finally{setBusy(false);}}
  async function ask(){if(!data)return;setBusy(true);setError('');setApplied(false);try{setColumns((await suggest(data.headers)).columns);}catch(e){setError(e instanceof Error?e.message:'Choose columns manually.');}finally{setBusy(false);}}
  function choose(target:string,source:string){setApplied(false);const next={...columns};Object.entries(next).forEach(([s,t])=>{if(t===target || s===source)delete next[s];});if(source)next[source]=target;setColumns(next);}
  function confirm(){if(!data)return;apply({file_hash:data.file_hash,sheet:data.sheet,header_row:data.header_row,columns});setApplied(true);try{const stored=JSON.parse(localStorage.getItem(storageKey) || '{}');stored[signature(data)]=columns;localStorage.setItem(storageKey,JSON.stringify(stored));}catch{/* Continue if browser storage is unavailable. */}}
  const visibleFields=serial?[['serial','Serial number *'],...fields.filter(([key])=>!['sales order no','customer name'].includes(key))]:fields;
  const complete=['item code','req qty',...(serial?['serial']:[])].every(t=>Object.values(columns).includes(t));
  const selector=(target:string,label:string)=><label key={target}>{label}<select disabled={busy} value={Object.keys(columns).find(s=>columns[s]===target)||''} onChange={e=>choose(target,e.target.value)}><option value="">Not mapped</option>{data?.headers.map(h=><option key={h} value={h}>{h}</option>)}</select></label>;
  return <details className="ai-trial"><summary>Different request format? <span>Match the columns once</span></summary><p>Normal formats work automatically. Use this only when your request has different column names. Select the header row, inspect the column names, then confirm the mapping.</p>
    <div className="files"><label>Worksheet{data?<select value={sheet} disabled={busy} onChange={e=>{setSheet(e.target.value);setData(undefined);setSaved(undefined);setApplied(false);}}>{data.sheets.map(s=><option key={s}>{s}</option>)}</select>:<input value={sheet} placeholder="Blank = first worksheet" onChange={e=>setSheet(e.target.value)}/>}</label><label>Header row<input type="number" min="1" max="20" value={row} disabled={busy} onChange={e=>{setRow(Number(e.target.value));setData(undefined);setApplied(false);}}/></label></div>
    <button type="button" className="btn-secondary" disabled={busy} onClick={inspect}>{busy?'Reading…':'Inspect column names'}</button>
    {data && <><p>Columns: {data.headers.join(' · ')}</p>{saved && <button type="button" className="btn-secondary" onClick={()=>{setColumns(saved);setApplied(false);}}>Review saved mapping</button>}
    {available && <><p>AI receives only the column names shown above, not the request data rows.</p><button type="button" className="btn-secondary" disabled={busy} onClick={ask}>Suggest mapping with AI</button></>}
    <div className="files">{visibleFields.slice(0,4).map(([t,l])=>selector(t,l))}</div><details className="optional-settings"><summary>More fields (optional)</summary><div className="files">{visibleFields.slice(4).map(([t,l])=>selector(t,l))}</div></details>
    {!serial&&<p>Sales Order No is a reference. Confirm the Load ID separately in job setup if needed.</p>}
    <button type="button" disabled={busy || !complete} onClick={confirm}>{applied?'Mapping applied and saved':'Confirm and use this mapping'}</button></>}
    {error && <p role="alert" className="review-warning">{error}</p>}
  </details>;
}
