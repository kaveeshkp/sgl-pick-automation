import {detectSalesMapping} from "./salesMapping.ts";
import {detectSerialMapping} from "./serialMapping.ts";
import { validateSales } from "./validate.ts";
import { matchSerials } from "./serial.ts";
import { outbound, reviewReport } from "./export.ts";
import { metadata, reviewAllocation } from "./allocation.ts";
import { finalPick } from "./final.ts";
import {fileCheck} from './fileCheck.ts';
import {ExcelJS,bytes,style} from './export.ts';
import {book,sheetRecords,text} from './io.ts';
import {qrPNG,base64} from './qr.ts';
import { matchSavedRequestMapping, columnMapping, previewColumns, fail, isISODate } from "./io.ts";
import type { Data, Input } from "./io.ts";
export type EnginePayload = {
  path: string;
  options: Data;
  files: Record<string, { name: string; bytes?: Input }>;
};
export async function dispatch(payload: EnginePayload): Promise<any> {
  const { path, options: initial, files } = payload,
    options = { ...initial };
  const file = (role: string, optional = false): Input | undefined => {
    const value = files[role]?.bytes;
    if (!value && !optional) fail(`Add the ${role} workbook first.`);
    return value;
  };
  const flow = path.split("/").at(-1)!;
  if(path==='/api/workbook-view'){
    const input=file('outbound')!,all=sheetRecords(input,'Summary').filter(row=>text(row.DISPLAY_ORDER_NMBER)&&text(row.DISPLAY_ORDER_NMBER)!=='Grand Total');
    if(!all.length)throw Error('The saved workbook has no Summary detail rows.');
    const quantity=(value:unknown)=>{if(value===undefined||value===null||text(value)==='')return null;const number=Number(value);return Number.isFinite(number)&&number>=0?number:null;};
    const sum=(key:string)=>{const values=all.map(row=>quantity(row[key]));return values.some(value=>value===null)?null:values.reduce<number>((total,value)=>total+value!,0);};
    const rows=all.slice(0,200).map(row=>({load:text(row.DISPLAY_ORDER_NMBER),item:text(row.DISPLAY_ITEM_NUMBER),ordered:quantity(row['Order QTY']),allocated:quantity(row['Allocated QTY']),locations:text(row.Locations)}));
    const first=rows[0],codes=first?[{label:'Item QR',value:first.item},{label:'Load ID QR',value:first.load}].filter(code=>code.value).map(code=>({...code,image:'data:image/png;base64,'+base64(qrPNG(code.value))})):[];
    const masters=sheetRecords(input,'OutBound MASTER'),values=(key:string)=>[...new Set(masters.map(row=>text(row[key])).filter(Boolean))].join(', ');
    return {rows,sheets:book(input).SheetNames,ordered:sum('Order QTY'),allocated:sum('Allocated QTY'),codes,truncated:all.length>200,metadata:{job:values('SHIP_TO_ZIP'),route:values('SHIP_TO_ADDR3'),arrival:values('ARRIVE_DATE')}};
  }
  if(path==='/api/request-columns/saved-match')
    return matchSavedRequestMapping(file("request")!, JSON.parse(options.profiles || '[]'), options.pick_flow !== 'sales_order');
  if(path==='/api/request-columns/sales-detect')
    return detectSalesMapping(file("request")!,file("inventory")!,file("item_master")!);
  if(path==='/api/request-columns/barcode-detect'||path==='/api/request-columns/month-end-detect')
    return detectSerialMapping(file("request")!,file("inventory")!,path.endsWith("month-end-detect")?"month_end":"barcode");
  if(path==='/api/file-check')return fileCheck(file(options.role)!,options.role,options.pick_flow,options);
  if(path==='/api/issues-report'){
    const issues=JSON.parse(options.issues||'[]');
    if(!Array.isArray(issues))throw Error('Invalid issues report.');
    const wb=new ExcelJS.Workbook(),sheet=wb.addWorksheet('Issues');
    sheet.addRow(['Severity','Code','Source','Item','Serial','Load ID','Issue / reason','Next step']);
    for(const issue of issues)sheet.addRow(['severity','code','source','item','serial','load','message','action'].map(key=>String(issue[key]??'')));
    sheet.autoFilter={from:'A1',to:`H${Math.max(1,sheet.rowCount)}`};sheet.views=[{state:'frozen',ySplit:1}];style(sheet);
    sheet.columns.forEach((column,index)=>{column.width=index>=6?65:24;});
    sheet.eachRow(row=>{row.alignment={vertical:'top',wrapText:true};});
    return bytes(wb);
  }
  if (options.column_mapping && ["barcode", "month_end"].includes(flow) &&
      (path.startsWith("/api/validate/") || path.startsWith("/api/export/") || path === "/api/review-report/"+flow)) {
    options.confirmed_serial_mapping = await columnMapping(file("request")!, JSON.parse(options.column_mapping), true);
  }
  options.request_filename = files.request?.name || "request.xlsx";
  options.inventory_filename = files.inventory?.name || "inventory.xlsx";
  options.item_master_filename = files.item_master?.name || "";
  for (const key of ["load_date", "barcode_load_date", "arrival_date_override"])
    if (options[key] && !isISODate(options[key]))
      fail("Enter a valid " + key.replaceAll("_", " ") + ".");
  if (
    path.startsWith("/api/validate/") &&
    ["sales_order", "barcode", "month_end"].includes(flow)
  )
    return flow === "sales_order"
      ? validateSales(
          file("request")!,
          file("inventory")!,
          file("item_master", true),
          options,
        )
      : matchSerials(file("request")!, file("inventory")!, flow, options);
  if (
    path.startsWith("/api/export/") &&
    ["sales_order", "barcode", "month_end"].includes(flow)
  ) {
    if (
      !Number.isInteger(Number(options.week)) ||
      Number(options.week) < 1 ||
      Number(options.week) > 53 ||
      !String(options.pick_label || "").trim() ||
      String(options.pick_label).length > 100
    )
      fail("Enter a valid week and pick label.");
    for (const key of ["delivery_date", "arrival_date"])
      if (!isISODate(options[key]))
        fail("Enter valid delivery and arrival dates.");
    return outbound(
      file("request")!,
      file("inventory")!,
      file("item_master", true),
      flow,
      options,
    );
  }
  if (path === "/api/review-report/barcode" || path === "/api/review-report/month_end") {
    const result = matchSerials(file("request")!, file("inventory")!, flow, options);
    const workbook = new ExcelJS.Workbook();
    const sheet = workbook.addWorksheet(flow === "month_end" ? "Month End" : "BC");
    sheet.addRow(["Job Id","Approved No","Item Code","Req Qty","Serial Number Or PALLET","COMMENTS"]);
    for (const row of result.rows) {
      const comment = flow === "month_end" && row.status === "excluded"
        ? row.resolution?.reason : row.missing_inventory ? "not record" : undefined;
      if (comment) sheet.addRow([row.job_id,row.load_id,row.item,row.qty,row.serial,comment]);
    }
    style(sheet);
    [18,26,28,14,30,22].forEach((width,index)=>{sheet.getColumn(index+1).width=width;});
    return bytes(workbook);
  }
  if (path === "/api/review-report/sales_order")
    return reviewReport(
      file("request")!,
      file("inventory")!,
      file("item_master", true),
      options,
    );
  if (path === "/api/request-columns/preview")
    return previewColumns(
      file("request")!,
      options.sheet_name || "",
      Number(options.header_row ?? 1),
    );
  if (path === "/api/outbound-metadata") return metadata(file("outbound")!);
  if (path === "/api/allocation-review")
    return reviewAllocation(file("outbound")!, file("allocation")!, options);
  if (["/api/final-pick/sales_order", "/api/final-pick/barcode", "/api/final-pick/month_end"].includes(path))
    return finalPick(file("outbound")!, file("allocation")!, {...options, pick_flow: flow});
  fail("Unsupported browser Excel operation.");
}
