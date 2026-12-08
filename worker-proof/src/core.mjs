// Local feasibility prototype: whole-number SGL NOS demand, explicit single-load metadata.
export const ATTRIBUTES = ['color','size','style','supplier','plant','client so','client so line','po cust dec','customer ref number','item id','invoice number 1'];
export const text = value => value == null ? '' : String(value).trim();
const categories = new Set(['normal','online','other']);
const eligible = (a, category) => a.every(Boolean) && (category==='normal' ? a[4]==='GOD' && a[5]==='NA' : category==='online' ? a[5]==='ONLINE' : true);

export function matchOrder(input) {
  const {requests,inventory,master,suffixes=['-IN','-CA','-CS','-M','-BB'],category='normal',decisions={}}=input;
  if(!categories.has(category))throw new Error('Invalid stock category');
  if(!Array.isArray(requests)||!requests.length||requests.length>1000)throw new Error('Provide 1–1000 request rows');
  if(!Array.isArray(inventory)||inventory.length>10000)throw new Error('Send only inventory rows for the requested items (maximum 10000)');
  if(!master||!Object.keys(master).length)throw new Error('Item Master is required');
  if(!Array.isArray(suffixes)||suffixes.length>20||suffixes.some(s=>typeof s!=='string'||!s))throw new Error('Invalid component suffixes');
  const expanded=[];
  for(const r of requests){
    const item=text(r.item),qty=Number(r.qty);
    if(!item||!Number.isSafeInteger(qty)||qty<1)throw new Error('Only positive whole-number demand is supported');
    const row={...r,item,qty,row_key:`${r.sheet}:${r.row}:${item}`};expanded.push(row);
    for(const suffix of suffixes){
      const variant=item+suffix;
      if(master[variant]&&!requests.some(other=>text(other.item)===variant&&text(other.load)===text(r.load)&&text(other.outlet)===text(r.outlet)&&text(other.sequence)===text(r.sequence)))
        expanded.push({...row,item:variant,parent:item,row_key:`${r.sheet}:${r.row}:${variant}`});
    }
  }
  const keys=new Set(expanded.map(r=>r.row_key));
  if(keys.size!==expanded.length)throw new Error('Duplicate request row identity');
  for(const key of Object.keys(decisions))if(!keys.has(key))throw new Error('Unknown decision row');
  const grouped=new Map();
  for(const r of inventory){
    const item=text(r.values['display item number']);
    if(!grouped.has(item))grouped.set(item,new Map());
    const attrs=ATTRIBUTES.map(k=>text(r.values[k]));
    const tuple_key=`${item}::${attrs.join('|')}`;
    const groups=grouped.get(item);
    const c=groups.get(tuple_key)||{tuple_key,attributes:attrs,source_rows:[],unallocated_qty:0,total_available_qty:0};
    c.source_rows.push(r.row);
    if(text(r.values.status).toLowerCase()==='available'){
      // Do not silently round decimal inventory; defer unsupported quantities to Python.
      const actual=Number(r.values['actual qty']),unavailable=Number(r.values['unavailable qty']);
      if(!Number.isSafeInteger(actual)||!Number.isSafeInteger(unavailable)||text(r.values['actual qty'])===''||text(r.values['unavailable qty'])==='')throw new Error('Prototype requires whole-number inventory quantities');
      const available=Math.max(0,actual-unavailable);
      c.total_available_qty+=available;
      const pick=text(r.values['pick id']);
      if(!text(r.values['order number'])&&(!pick||Number.isFinite(Number(pick))&&Number(pick)<=0))c.unallocated_qty+=available;
    }
    groups.set(tuple_key,c);
  }
  const balances=new Map();
  const rows=expanded.map(r=>{
    const choice=decisions[r.row_key];
    const rowCategory=choice?.stock_category||category;
    if(!categories.has(rowCategory))throw new Error('Invalid row stock category');
    const candidates=[...(grouped.get(r.item)?.values()||[])].map(c=>({...c,eligible:eligible(c.attributes,rowCategory)}));
    const options=candidates.filter(c=>c.eligible);
    let selected=options.length===1?options[0]:null;
    let status=!candidates.length?'not_found':!options.length?'no_normal_stock':options.length>1?'ambiguous_attributes':'matched';
    if(choice?.action==='exclude'){
      if(!text(choice.reason))throw new Error('Exclusion needs a reason');status='excluded';selected=null;
    }else if(choice?.action==='select_tuple'){
      selected=options.find(c=>c.tuple_key===choice.tuple_key);
      if(!selected)throw new Error('Invalid selected tuple');status='matched';
    }else if(choice?.action)throw new Error('Unsupported decision');
    let before=null,after=null,shortfall=0;
    if(selected){before=balances.get(selected.tuple_key)??selected.unallocated_qty;after=Math.max(0,before-r.qty);shortfall=Math.max(0,r.qty-before);balances.set(selected.tuple_key,after);}
    return {...r,uom:master[r.item]?.uom||'NOS',status,candidates,selected_attributes:selected?.attributes||null,selected_tuple_key:selected?.tuple_key||null,stock_before_line:before,stock_after_line:after,stock_shortfall:shortfall};
  });
  return {rows,unresolved:rows.filter(r=>!['matched','excluded'].includes(r.status)).length,ordered_units:rows.filter(r=>r.status!=='excluded').reduce((sum,r)=>sum+r.qty,0)};
}
