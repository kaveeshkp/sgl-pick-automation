import {salesRows,detectedStock,table,ALIASES,columnMapping,book} from './io.ts';
import type {Input,Data} from './io.ts';
import {serialRequestScope} from './serial.ts';
import {detectFields} from '../detectedFields.ts';
export async function fileCheck(input:Input,role:string,flow:string,options:Data){
 let records;
 if(role==='request'){
   if(flow!=='sales_order'){
     const confirmed_serial_mapping=options.column_mapping?await columnMapping(input,JSON.parse(options.column_mapping),true):undefined;
     records=serialRequestScope(input,flow,{...options,month_end_workflow:'true',confirmed_serial_mapping}).records;
   }
   else {
     const mapped=options.column_mapping?await columnMapping(input,JSON.parse(options.column_mapping)):undefined;
     records=salesRows(input,mapped?.aliases,mapped?.preview.sheet,mapped?.preview.header_row);
   }
 }else if(role==='inventory')records=table(input,flow==='sales_order'?['display item number','actual qty','unavailable qty','status']:['supplier hu','pallet','display item number'],flow==='sales_order'?ALIASES:{},undefined,false,0);
 else if(role==='item_master')records=table(input,['display item number','uom'],{},book(input).Sheets.ITEM_MASTER?'ITEM_MASTER':undefined,true,0);
 else if(role==='allocation')records=table(input,['load id','item number','quantity','pick location','pick id']);
 else throw Error('Unsupported file check role.');
 if(!records.length)throw Error('The expected columns were found, but this report has no data rows.');
 let stockHint='', suggestManualLoad=false;
 if(role==='request' && flow==='sales_order'){
   const online=records.filter(r=>detectedStock(r.values)==='online').length;
   suggestManualLoad=records.length===1 && !online && !records[0].values["approved no"];
   stockHint=`Auto stock by Req Location: Normal (SGL) ${records.length-online} · Online ${online}. `;
 }
 return {...(suggestManualLoad?{suggestManualLoad}:{}),rows:records.length,sheet:records[0].sheet,...(role==='request'?{metadata:detectFields(records)}:{}),message:stockHint+'Expected columns found. Full matching and quantity checks still run in the next step.'};
}
