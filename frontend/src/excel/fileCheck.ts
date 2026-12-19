import {table,ALIASES,columnMapping,book} from './io.ts';
import type {Input,Data} from './io.ts';
import {serialRequestScope} from './serial.ts';
import {detectFields} from '../detectedFields.ts';
export async function fileCheck(input:Input,role:string,flow:string,options:Data){
 let records;
 if(role==='request'){
   if(flow!=='sales_order')records=serialRequestScope(input,flow,{...options,month_end_workflow:'true'}).records;
   else {
     const mapped=options.column_mapping?await columnMapping(input,JSON.parse(options.column_mapping)):undefined;
     records=table(input,['req location','item code','req qty'],mapped?.aliases||ALIASES,mapped?.preview.sheet,false,200,mapped?.preview.header_row);
   }
 }else if(role==='inventory')records=table(input,flow==='sales_order'?['display item number','actual qty','unavailable qty','status']:['supplier hu','pallet','display item number'],flow==='sales_order'?ALIASES:{},undefined,false,0);
 else if(role==='item_master')records=table(input,['display item number','uom'],{},book(input).Sheets.ITEM_MASTER?'ITEM_MASTER':undefined,true,0);
 else if(role==='allocation')records=table(input,['load id','item number','quantity','pick location','pick id']);
 else throw Error('Unsupported file check role.');
 if(!records.length)throw Error('The expected columns were found, but this report has no data rows.');
 return {rows:records.length,sheet:records[0].sheet,...(role==='request'?{metadata:detectFields(records)}:{}),message:'Expected columns found. Full matching and quantity checks still run in the next step.'};
}
