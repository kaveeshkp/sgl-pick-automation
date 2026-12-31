import {book, columnMapping, rows, sha, table, text} from "./io.ts";
import type {Input} from "./io.ts";
import {serialRequestScope} from "./serial.ts";

const labels = {
  "item code": /^(item( code| number)?|product (code| number| id)|sku|display item number)$/,
  serial: /^(serial(s| ?(1|no|number|id))?|unit serial( number)?|barcode serial( number)?|supplier hu)$/,
  "req qty": /^(req qty|qty|item qty|quantity|requested quantity|order qty|unit count)$/,
  "req location": /^(req location|pick(ed)? location|requested location|outlet( code)?)$/,
  "approved no": /^(approved no|load id)$/,
  "route sq": /^(route sq|route seq|route sequence)$/,
  "job id": /^job id$/,
  route: /^route$/,
};
const required = ["item code", "serial", "req qty"] as const;

export async function detectSerialMapping(request: Input, inventory: Input, flow: "barcode" | "month_end") {
  const monthEnd = flow === "month_end";
  const fieldLabels = monthEnd ? {
    ...labels,
    serial: /^(serial(s| ?(1|no|number|id))?|unit serial( number)?|stock serial( number)?|supplier hu)$/,
    "req location": /^(req location|requested location|pick(ed)? location|outlet( code)?|location|de location|delivery location)$/,
  } : labels;
  try {
    serialRequestScope(request, flow, monthEnd ? {month_end_workflow:"true",month_end_request_section:"first"} : {});
    return {conflict:false};
  } catch {
    // Try alternate headers against the inventory before asking for confirmation.
  }
  const matches = [];
  for (const sheet of book(request).SheetNames) {
    const data = rows(request, sheet);
    for (const [index, row] of data.slice(0,20).entries()) {
      const columns: Record<string,string> = {};
      const positions = new Map<string,number>();
      let ambiguous = false;
      const possible = new Set<string>();
      for (const [target, pattern] of Object.entries(fieldLabels)) {
        const candidates = row.flatMap((value, position) =>
          pattern.test(text(value).toLowerCase().replace(/[_-]+/g," ").replace(/\s+/g," ")) ? [position] : []);
        if (candidates.length) possible.add(target);
        if (candidates.length > 1) ambiguous = true;
        if (candidates.length === 1) {
          positions.set(target,candidates[0]);
          columns[text(row[candidates[0]])] = target;
        }
      }
      if (!required.every(target=>possible.has(target))) continue;
      if (ambiguous) return {conflict:true};
      const sample = data.slice(index+1).filter(line=>line.some(value=>text(value))).slice(0,10);
      if (!sample.length || !sample.every(line=>text(line[positions.get("req qty")!])==="1")) continue;
      const pairs = sample.map(line=>[text(line[positions.get("serial")!]),text(line[positions.get("item code")!])]);
      if (pairs.some(pair=>pair.some(value=>!value))) continue;
      matches.push({sheet,header_row:index+1,columns,pairs});
    }
  }
  if (matches.length !== 1) return {conflict:true};
  const known = new Set(table(inventory,["supplier hu","display item number"],{},undefined,false,0)
    .map(({values})=>JSON.stringify([text(values["supplier hu"]),text(values["display item number"])])));
  const [{pairs,...layout}] = matches;
  if (!pairs.every(pair=>known.has(JSON.stringify(pair)))) return {conflict:true};
  const mapping = {...layout,file_hash:await sha(request)};
  try { await columnMapping(request,mapping,true); }
  catch { return {conflict:true}; }
  return {mapping,conflict:false,inferred:true};
}
