import {useState} from 'react';

export type AIStatus = {available:boolean; configured:boolean; enabled:boolean; model:string;stock_suggestions_available?:boolean};
type Suggestion = {file_id:string;role:string;reason:string};
export type FileRoles = Partial<Record<'request'|'inventory'|'item_master'|'allocation'|'outbound',File>>;
export function AIFileAssist({status,identify,apply}: {status?:AIStatus;identify:(files:File[])=>Promise<{files:Suggestion[]}>;apply:(roles:FileRoles)=>void}) {
  const [files,setFiles]=useState<File[]>([]);
  const [suggestions,setSuggestions]=useState<Suggestion[]>([]);
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState('');
  async function run(){
    setBusy(true);setError('');setSuggestions([]);
    try{setSuggestions((await identify(files)).files);}catch(e){setError(e instanceof Error?e.message:'AI is unavailable. Select files manually.');}finally{setBusy(false);}
  }
  function useFiles(){
    const roles:FileRoles={};
    for(const s of suggestions){
      if(!['request','inventory','item_master','allocation','outbound'].includes(s.role))continue;
      const role=s.role as keyof FileRoles;
      if(roles[role]){setError(`More than one ${role.replace('_',' ')} file. Keep one and set the others to Reference only.`);return;}
      roles[role]=files[Number(s.file_id)];
    }
    if(!Object.keys(roles).length){setError('Choose at least one input file role.');return;}
    apply(roles);setError('');
  }
  return <details className="ai-trial"><summary>AI trial <span>Help identify your files</span></summary>
    {!status?.available ? <p>Cloudflare AI is not connected yet. You can continue by choosing the files below.</p> : <>
      <p>Choose up to 8 Excel files together. Only filenames, sheet names and column headers are sent to Cloudflare. Review the suggestions before applying.</p>
      <label>Excel files<input type="file" multiple accept=".xlsx,.xlsm" disabled={busy} onInput={e=>{setFiles(Array.from(e.currentTarget.files || []));setSuggestions([]);setError('');}}/></label>
      <button type="button" className="btn-secondary" disabled={busy || !files.length || files.length>8} onClick={run}>{busy?'Identifying files…':'Identify with AI'}</button>
      {files.length>8 && <p className="review-warning">Choose at most 8 files.</p>}
      {suggestions.map(s=><div className="ai-file-row" key={s.file_id}><div><strong>{files[Number(s.file_id)]?.name}</strong><small>{s.reason}</small></div><label>Use as<select value={s.role} onChange={e=>setSuggestions(suggestions.map(x=>x.file_id===s.file_id?{...x,role:e.target.value}:x))}><option value="request">Customer request</option><option value="inventory">Inventory report</option><option value="item_master">Item Master</option><option value="allocation">Allocation report</option><option value="outbound">Saved HighJump order</option><option value="final_pick">Final pick / reference only</option><option value="unknown">Reference only</option></select></label></div>)}
      {!!suggestions.length && <button type="button" onClick={useFiles}>Use these file selections</button>}
    </>}
    {error && <p className="review-warning" role="alert">{error}</p>}
  </details>;
}
