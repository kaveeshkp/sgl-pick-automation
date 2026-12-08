// Runs in the browser (the real-data harness uses the same parser under Node).
import * as XLSX from 'xlsx';
import {text} from './core.mjs';
const aliases={'picked location':'req location','qty or serial number':'req qty','invoice number1':'invoice number 1'};
export function table(bytes, required){
  const book=XLSX.read(bytes,{type:'array',dense:true,cellDates:false,cellFormula:false,cellHTML:false});
  const matches=[];
  for(const name of book.SheetNames){
    const grid=XLSX.utils.sheet_to_json(book.Sheets[name],{header:1,raw:true,defval:null,blankrows:true});
    for(let i=0;i<Math.min(20,grid.length);i++){
      const headers=grid[i].map(v=>{const h=text(v).toLowerCase();return aliases[h]||h;});
      if(!required.every(k=>headers.includes(k)))continue;
      const nonempty=headers.filter(Boolean);
      // Extra duplicate columns in Item Master are ignored, as in Python.
      if(required.some(k=>headers.filter(h=>h===k).length!==1))throw new Error('Duplicate required header');
      const records=grid.slice(i+1).flatMap((row,n)=>row.some(v=>v!=null&&v!=='')?[{sheet:name,row:i+n+2,values:Object.fromEntries(nonempty.map(h=>[h,row[headers.indexOf(h)]]))}]:[]);
      matches.push(records);break;
    }
  }
  if(matches.length!==1)throw new Error(`Expected one matching worksheet; found ${matches.length}`);
  return matches[0];
}
export function prepare(requestBytes,inventoryBytes,masterBytes){
  const requests=table(requestBytes,['req location','item code','req qty']).map(r=>({sheet:r.sheet,row:r.row,item:text(r.values['item code']),qty:text(r.values['req qty']),load:text(r.values['approved no']),outlet:text(r.values['req location']),sequence:text(r.values['route sq'])}));
  const entries=table(masterBytes,['display item number','uom']);
  const master=Object.fromEntries(entries.map(r=>[text(r.values['display item number']),{uom:text(r.values.uom)||'NOS'}]).filter(([k])=>k));
  const suffixes=['-IN','-CA','-CS','-M','-BB'];
  const wanted=new Set(requests.flatMap(r=>[r.item,...suffixes.map(s=>r.item+s).filter(c=>master[c])]));
  const all=table(inventoryBytes,['display item number','actual qty','unavailable qty','status']);
  const inventory=all.filter(r=>wanted.has(text(r.values['display item number'])));
  return {requests,inventory,master,suffixes,source_inventory_rows:all.length};
}
