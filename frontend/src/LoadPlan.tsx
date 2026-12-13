import {useState} from 'react';
import type {ResultRow} from './main';
import {outletGroup} from './excel/routeSequence';

export function LoadPlan({rows,busy,overrides,apply}:{rows:ResultRow[];busy:boolean;overrides:Record<string,string>;apply:(next:Record<string,string>)=>Promise<boolean>}) {
  const [editing,setEditing]=useState('');
  const [number,setNumber]=useState('');
  const groups=new Map<string,{outlet:string;route:string;sequence:string;id:string;automatic:boolean;lines:number;units:number;key:string}>();
  for(const row of rows.filter(r=>r.status!=='excluded')) {
    const key=outletGroup({outlet:row.outlet || '',route:row.route || ''});
    const groupKey=JSON.stringify([key,row.load_id || '']);
    if(!groups.has(groupKey)) groups.set(groupKey,{key,outlet:row.outlet || 'Missing outlet',route:row.route || '',sequence:row.route_seq || '',id:row.load_id || '',automatic:row.route_sequence_source==='automatic',lines:0,units:0});
    const group=groups.get(groupKey)!;group.lines++;group.units+=row.qty_int || 0;
  }
  return <section className="load-plan" aria-label="Load ID preview">
    <div className="load-plan-heading"><div><h3>Load ID preview</h3><p>Existing IDs are kept. Missing route numbers follow outlet order in the request; check that order before upload.</p></div><span>{groups.size} loads</span></div>
    <div className="table"><table><thead><tr><th>Outlet / route</th><th>Sequence</th><th>Load ID</th><th>Order</th><th>Source</th></tr></thead><tbody>
      {[...groups.values()].map(group=><tr key={JSON.stringify([group.key,group.id])}>
        <td><strong>{group.outlet}</strong>{group.route && <small>{group.route}</small>}</td>
        <td>{group.sequence || '—'}</td><td><strong>{group.id || 'Add Load date to create ID'}</strong></td>
        <td>{group.lines} lines · {group.units} units</td>
        <td>{group.automatic ? <><span>Automatic</span> <button className="text-button" type="button" disabled={busy} onClick={()=>{setEditing(group.key);setNumber(group.sequence);}}>Edit<span className="sr-only"> sequence for {group.outlet}</span></button></> : 'From request / custom'}</td>
      </tr>)}
    </tbody></table></div>
    {editing && <form className="load-plan-editor" onSubmit={async event=>{event.preventDefault();if(await apply({...overrides,[editing]:number}))setEditing('');}}>
      <label>Route sequence<input autoFocus aria-label="New route sequence" type="number" min="1" step="1" required value={number} disabled={busy} onChange={event=>setNumber(event.target.value)}/></label>
      <p>Applies to every item and AC component in this outlet group. Saving rechecks stock selections.</p>
      <button disabled={busy} type="submit">{busy?'Updating…':'Save sequence'}</button><button className="btn-secondary" disabled={busy} type="button" onClick={()=>setEditing('')}>Cancel</button>
    </form>}
  </section>;
}
