import {ALIASES, book, columnMapping, rows, salesRows, sha, table, text} from "./io.ts";
import type {Input} from "./io.ts";

const headersByField = {
  "item code": /^(item( code| number)?|product (code| number| id)|sku|display item number)$/,
  "req qty": /^(req qty|qty|item qty|quantity|requested (quantity|qty)|approved (quantity|qty)|sum of approved qty|ordered qty|order qty|unit count|qty or serial number|serial number or qty)$/,
  "req location": /^(req location|requested location|pick(ed)? location|outlet( code)?)$/,
  "sales order no": /^(order number|sales order (no|number))$/,
  "approved no": /^(approved no|request no|load id)$/,
  "route sq": /^(route sq|route seq|route sequence)$/,
  "job id": /^job id$/,
  route: /^route$/,
};

export async function detectSalesMapping(request: Input, inventory: Input, master: Input) {
  const layouts = [];
  for (const sheet of book(request).SheetNames) {
    const data = rows(request,sheet);
    for (const [index, row] of data.slice(0,20).entries()) {
      const columns: Record<string,string> = {};
      const positions = new Map<string,number>();
      const normalized = row.map(value=>text(value).toLowerCase().replace(/[_-]+/g," ").replace(/\s+/g," "));
      let ambiguous = false;
      for (const [field, pattern] of Object.entries(headersByField)) {
        const candidates = normalized.flatMap((label,position)=>pattern.test(label)?[position]:[]);
        if (candidates.length > 1) ambiguous = true;
        if (candidates.length) {
          positions.set(field,candidates[0]);
          columns[text(row[candidates[0]])] = field;
        }
      }
      if (!positions.has("item code") || !positions.has("req qty")) continue;
      if (ambiguous) return {conflict:true};
      const sample = data.slice(index+1).filter(line=>line.some(value=>text(value))).slice(0,10);
      layouts.push({sheet,header_row:index+1,columns, sample, positions});
    }
  }
  if (layouts.length > 1) return {conflict:true};
  try {
    if (salesRows(request).length) return {conflict:false};
  } catch {
    // Alternate headers need an inventory or catalogue match.
  }
  if (layouts.length !== 1) return {conflict:true};
  const [{positions,sample,...layout}] = layouts;
  const itemIndex = positions.get("item code")!, quantityIndex = positions.get("req qty")!;
  if (!sample.length || !sample.every(line=>{
    const value=text(line[quantityIndex]);
    return /^\d+$/.test(value) && Number.isSafeInteger(Number(value)) && Number(value)>0 && !!text(line[itemIndex]);
  })) return {conflict:true};
  const catalogue = table(master,["display item number","uom"],{},book(master).Sheets.ITEM_MASTER?"ITEM_MASTER":undefined,true,0);
  const stock = table(inventory,["display item number","actual qty","unavailable qty","status"],ALIASES,undefined,false,0);
  const known = new Set([...catalogue,...stock].map(row=>text(row.values["display item number"])));
  if (!sample.every(line=>known.has(text(line[itemIndex])))) return {conflict:true};
  const mapping = {...layout,file_hash:await sha(request)};
  try { await columnMapping(request,mapping); }
  catch { return {conflict:true}; }
  return {mapping,conflict:false,inferred:true};
}
