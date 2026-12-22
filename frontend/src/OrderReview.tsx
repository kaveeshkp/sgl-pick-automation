import {useState} from 'react';
import type {ResultRow} from './main';

type Props = {
  rows: ResultRow[]; busy: boolean; category: string;
  externalFilter?: boolean;
  select: (key: string, tuple: string) => Promise<void>;
  exclude: (key: string, reason: string) => Promise<void>;
  changeCategory: (key: string, category: string) => void;
  restore: (key: string) => Promise<void>;
  aiAvailable?: boolean;
  askAI: (row:ResultRow,hint:string)=>Promise<{tuple_key:string|null;reason:string}>;
};
const reason = (row: ResultRow) => row.status === 'matched'
  ? (!row.ready && row.issues?.some(issue=>!issue.startsWith('Backordered')) ? 'Check order details' : row.stock_shortfall ? 'Stock shortage' : row.auto_selected ? 'Stock selected automatically' : 'Ready to export')
  : row.status === 'no_normal_stock' ? 'No stock in this category'
  : row.status === 'ambiguous_attributes' ? 'Multiple stock options'
  : row.status === 'not_found' ? 'Item not found' : 'Check order details';

export function OrderReview({rows,busy,category,select,exclude,changeCategory,restore,aiAvailable,askAI,externalFilter}: Props) {
  const [focus,setFocus] = useState('');
  const [draft,setDraft] = useState<Record<string,string>>({});
  const [note,setNote] = useState('');
  const [showExcluded,setShowExcluded] = useState(false);
  const [showAll,setShowAll] = useState(false);
  const [showOther,setShowOther] = useState(false);
  const [query,setQuery] = useState('');
  const [aiBusy,setAIBusy]=useState(false);
  const [aiHint,setAIHint]=useState<Record<string,string>>({});
  const [aiResult,setAIResult]=useState<{context:string;tuple_key:string|null;reason:string}>();
  const [aiError,setAIError]=useState<{context:string;message:string}>();
  const active = rows.filter(row => row.status !== 'excluded');
  const pending = active.filter(row => !row.ready);
  const queue = (externalFilter||showAll ? active : pending.length ? pending : active).filter(r=>`${r.item} ${r.outlet} ${r.load_id}`.toLowerCase().includes(query.toLowerCase()));
  const row = queue.find(r=>r.row_key===focus) || queue[0];
  const key = row?.row_key || '';
  const selectedKey = row?.candidates.some(c=>c.tuple_key===draft[key] && c.eligible) ? draft[key] : row?.selected_tuple_key || '';
  const chosen = row?.candidates.find(c=>c.tuple_key===selectedKey);
  const aiContext=JSON.stringify([key,row?.stock_category,row?.candidates.filter(c=>c.eligible).map(c=>c.tuple_key),aiHint[key] || '']);
  const suggestion=aiResult?.context===aiContext ? aiResult : undefined;
  async function getSuggestion(){
    if(!row)return;setAIBusy(true);setAIError(undefined);const context=aiContext;
    try{setAIResult({context,...await askAI(row,aiHint[key] || '')});}catch(e){setAIError({context,message:e instanceof Error?e.message:'AI unavailable. Continue manually.'});}finally{setAIBusy(false);}
  }
  const shortage = chosen ? Math.max(0,(row?.qty_int || 0)-(chosen.selected ? row?.stock_before_line ?? 0 : chosen.remaining_unallocated_qty ?? chosen.unallocated_qty ?? 0)) : 0;
  async function confirm() {
    if (!chosen?.tuple_key) return;
    await select(key,chosen.tuple_key);
  }
  return <div className="review-workspace">
    <aside className="review-inbox">
      <div className="review-list-heading"><h3>{externalFilter||showAll ? 'Order items' : pending.length ? 'Items to review' : 'Reviewed items'} <span>{queue.length}</span></h3>
        {!externalFilter&&<button className="text-button" type="button" onClick={()=>{setShowAll(!showAll);setFocus('');}}>{showAll ? 'Needs review' : 'View all'}</button>}</div>
      {!externalFilter&&<input className="inbox-search" aria-label="Find an order item" type="search" placeholder="Find item or outlet…" value={query} onInput={e=>setQuery(e.currentTarget.value)}/>}
      <div className="desk-table-scroll"><table className="desk-table"><thead><tr><th>Source</th><th>Outlet</th><th>Item / Qty</th><th>Type</th><th>Status</th></tr></thead><tbody>{queue.map(r=><tr key={r.row_key} aria-selected={r.row_key===key} onClick={()=>{setFocus(r.row_key||'');setNote('');setShowExcluded(false);}}><td>{r.sheet} · {r.row}</td><td>{r.outlet}</td><td><button type="button" className="desk-row-link" disabled={busy} onClick={()=>{setFocus(r.row_key||'');setNote('');setShowExcluded(false);}}>{r.item}</button><small>Qty {r.qty}</small></td><td>{r.is_variant?'Component':'Original'}</td><td><span className={`desk-state ${r.ready?'is-ready':'is-blocking'}`}>{reason(r)}</span></td></tr>)}</tbody></table>{!queue.length&&<p className="desk-empty">No items match your search.</p>}</div>
      {rows.some(r=>r.status==='excluded') && <details className="excluded-items" open={externalFilter&&rows.every(r=>r.status==='excluded')||undefined}><summary>Excluded items ({rows.filter(r=>r.status==='excluded').length})</summary>{rows.filter(r=>r.status==='excluded').map(r=><div key={r.row_key}><strong>{r.item}</strong><p>{r.resolution?.reason}</p><button type="button" className="text-button" disabled={busy} onClick={()=>restore(r.row_key!)}>Restore item</button></div>)}</details>}
    </aside>
    <section className="review-detail">{row ? <>
      <div className="review-item-heading"><div><h2>{row.item}</h2><p>Qty <b>{row.qty}</b> <span className="detail-divider">|</span> Outlet <b>{row.outlet}</b></p></div><span className="quiet-tag">{row.load_id}</span></div>
      {!row.ready && row.issues?.filter(issue=>!issue.startsWith('Backordered')).map(issue=><p className="review-warning" role="alert" key={issue}>{issue}</p>)}
      {row.used_normal_fallback && <p className="automatic-note">Normal stock selected automatically. No available Online stock remained for this item.</p>}
      <p className="review-explanation">{row.auto_selected ? 'The option with the highest remaining available stock in this category was selected automatically. You can change it below.' : row.status==='ambiguous_attributes' ? 'More than one stock record matches this item. Choose the model and supplier to use.' : row.status==='no_normal_stock' ? 'This item has no stock attributes in your selected category. Choose another category or exclude it with a reason.' : row.status==='not_found' ? 'This item is missing from the inventory report. Update the report or exclude it with a reason.' : row.stock_shortfall ? 'Available stock is below the requested quantity. The order can still be sent for allocation.' : 'Check the stock selection for this order item.'}</p>
      <div className="stock-heading"><h3>{row.auto_selected?'Selected stock':'Choose stock to use'}</h3><label>Stock source for this item<select aria-label="Stock source for this item" disabled={busy} value={row.stock_category || category} onChange={e=>{setDraft({...draft,[key]:''});changeCategory(key,e.target.value);}}><option value="normal">SGL Location / Normal</option><option value="online">ONLINE Location</option><option value="other">Other stock</option></select></label></div>
      {aiAvailable && row.candidates.filter(c=>c.eligible).length>1 && row.candidates.filter(c=>c.eligible).length<=20 && <details className="ai-trial"><summary>AI trial <span>Help compare stock options</span></summary>
        <p>Give a known model, colour or supplier requirement. Only this item's eligible options and your hint are sent to Cloudflare. AI may ask for more information; it does not select stock automatically.</p>
        <label>What do you know about the required stock?<input maxLength={300} disabled={aiBusy} value={aiHint[key] || ''} placeholder="e.g. Supplier must be NA, colour 1" onInput={e=>setAIHint({...aiHint,[key]:e.currentTarget.value})}/></label>
        <button type="button" className="btn-secondary" disabled={busy || aiBusy || !(aiHint[key] || '').trim()} onClick={getSuggestion}>{aiBusy?'Comparing options…':'Ask AI to compare'}</button>
        {aiError?.context===aiContext && <p className="review-warning" role="alert">{aiError.message}</p>}
        {suggestion && <div className="ai-suggestion"><strong>{suggestion.tuple_key?'Suggested stock option':'More information needed'}</strong><p>{suggestion.reason}</p>{suggestion.tuple_key && row.candidates.some(c=>c.eligible && c.tuple_key===suggestion.tuple_key) && <button type="button" disabled={busy} onClick={()=>setDraft({...draft,[key]:suggestion.tuple_key!})}>Review suggested option</button>}</div>}
      </details>}
      {row.candidates.length ? <div className="stock-table"><table><thead><tr><th>Select</th><th>Stock type</th><th>Model / size</th><th>Supplier</th><th>Available</th></tr></thead><tbody>
        {row.candidates.filter(c=>showOther || c.eligible).map(c=><tr key={c.tuple_key} onClick={()=>{if(!busy && c.eligible)setDraft({...draft,[key]:c.tuple_key || ''});}} className={`${c.tuple_key===selectedKey?'chosen-stock':''} ${!c.eligible?'unavailable-stock':''}`}>
          <td><input type="radio" name={`stock-${key}`} aria-label={`Use ${c.attributes?.[1]}, supplier ${c.attributes?.[3]}, color ${c.attributes?.[0]}`} disabled={busy || !c.eligible} checked={c.tuple_key===selectedKey} onChange={()=>setDraft({...draft,[key]:c.tuple_key || ''})}/></td>
          <td>{c.attributes?.[5]==='ONLINE'?'Online':c.attributes?.[4]==='GOD'&&c.attributes?.[5]==='NA'?'Normal':c.attributes?.[4]}<small>Color: {c.attributes?.[0]}</small></td>
          <td>{c.attributes?.[1]}</td><td>{c.attributes?.[3]}</td><td><b>{c.selected ? row.stock_before_line : c.remaining_unallocated_qty ?? c.unallocated_qty}</b> units</td>
        </tr>)}
      </tbody></table>{!row.candidates.some(c=>showOther || c.eligible) && <p className="no-stock-message">No stock options in this category. Change the category above or exclude this item.</p>}</div> : <div className="review-warning">No matching inventory records.</div>}
      {row.candidates.some(c=>!c.eligible) && <button type="button" className="text-button other-stock-toggle" onClick={()=>setShowOther(!showOther)}>{showOther?'Hide other stock categories':'View other stock categories'}</button>}
      {(shortage>0 || !!row.stock_shortfall) && <p className="review-warning">{row.stock_shortfall || shortage} unit(s) short. This line can still be sent for allocation.</p>}
      <details className="advanced-details"><summary>Item and inventory details</summary><p>Source: {row.sheet}, row {row.row}. {row.is_variant ? `Component of ${row.variant_of}.` : 'Original request line.'}</p>{row.sales_order_no && <p>Sales Order: {row.sales_order_no} · Customer: {row.customer_name} · Picked Location: {row.source_location}</p>}{chosen ? <><p>{chosen.attributes?.join(' · ')}</p><p>Inventory source rows: {chosen.source_rows?.join(', ')}</p></> : <p>Select a stock option to inspect its full attributes.</p>}</details>
      {showExcluded && <label className="exclude-reason">Why are you excluding this item?<input value={note} onInput={e=>setNote(e.currentTarget.value)} placeholder="Enter a reason for the audit report"/></label>}
      <div className="review-actions"><div><button type="button" className="text-button danger-text" disabled={busy} onClick={()=>setShowExcluded(!showExcluded)}>Exclude with reason</button>{showExcluded && <button type="button" className="btn-exclude" disabled={busy || !note.trim()} onClick={()=>exclude(key,note)}>Confirm exclusion</button>}</div><button type="button" disabled={busy || !chosen?.eligible || selectedKey===row.selected_tuple_key} onClick={confirm}>{busy?'Checking stock…':selectedKey===row.selected_tuple_key?'Stock selection saved':'Use selected stock'}</button></div>
    </> : <div className="empty-review"><h2>No items to review</h2><p>Return to source files to prepare an order.</p></div>}</section>
  </div>;
}
