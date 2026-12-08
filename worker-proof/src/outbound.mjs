import * as XLSX from 'xlsx';
import schemas from '../../backend/schemas.json';
import {text} from './core.mjs';
export function outbound(result,meta){
  for(const key of ['load_id','outlet','route','job_id','pick_label','arrival_date','delivery_date'])if(!text(meta[key]))throw new Error(`Missing ${key}`);
  for(const key of ['arrival_date','delivery_date'])if(!/^\d{4}-\d{2}-\d{2}$/.test(meta[key])||!Number.isFinite(Date.parse(meta[key])))throw new Error('Invalid date');
  if(!Number.isInteger(Number(meta.week))||Number(meta.week)<1||Number(meta.week)>53)throw new Error('Invalid week');
  if(!Number.isInteger(Number(meta.outlet_sequence))||Number(meta.outlet_sequence)<1)throw new Error('Explicit outlet sequence required');
  if(result.unresolved)throw new Error('Resolve stock choices before exporting');
  const active=result.rows.filter(r=>r.status==='matched');
  if(!active.length)throw new Error('No included rows');
  const [year,month,day]=meta.delivery_date.split('-');
  const master={PROCESSING_CODE:'NEW',WH_ID:'ESKD',CLIENT_CODE:'SGL',DISPLAY_ORDER_NUMBER:meta.load_id,STORE_ORDER_NUMBER:meta.load_id,ORDER_TYPE:'Sales Orders',CUSTOMER_PO_NUMBER:meta.load_id,LOAD_ID:meta.load_id,LOAD_SEQ:String(meta.outlet_sequence),ARRIVE_DATE:new Date(`${meta.arrival_date}T00:00:00Z`),BACKORDER:'N',SHIP_TO_NAME:`DD:${month}/${day}/${year}`,SHIP_TO_ADDR1:Number(meta.week),SHIP_TO_ADDR2:meta.pick_label,SHIP_TO_ADDR3:meta.route,SHIP_TO_CITY:meta.outlet,SHIP_TO_ZIP:String(meta.job_id),PARTIAL_ORDER_FLAG:'Y'};
  for(const key of ['SAT_DELIVERY_FLAG','REGISTERED_MAIL_FLAG','RESTRICTED_MAIL_FLAG','COD_FLAG','COD_PAY_TYPE','COD_OPTION','INSURANCE_FLAG','SHIP_TO_RESIDENTIAL_FLAG'])master[key]='N';
  const details=active.map((r,i)=>({PROCESSING_CODE:'NEW',WH_ID:'ESKD',CLIENT_CODE:'SGL',DISPLAY_ORDER_NMBER:meta.load_id,LINE_NUMBER:i+1,DISPLAY_ITEM_NUMBER:r.item,QTY:r.qty,ORDER_UOM:r.uom,...Object.fromEntries(r.selected_attributes.map((v,i)=>[`GEN_ATTRIBUTE_VALUE${i+1}`,v]))}));
  const book=XLSX.utils.book_new();
  for(const [name,rows] of [['OutBound MASTER',[master]],['OutBound Detail',details]]){
    const headers=schemas.sales_order[name];
    const sheet=XLSX.utils.aoa_to_sheet([headers,...rows.map(r=>headers.map(h=>r[h]??null))],{cellDates:true,dateNF:'yyyy-mm-dd'});
    sheet['!autofilter']={ref:sheet['!ref']};XLSX.utils.book_append_sheet(book,sheet,name);
  }
  return XLSX.write(book,{type:'array',bookType:'xlsx',compression:true});
}
