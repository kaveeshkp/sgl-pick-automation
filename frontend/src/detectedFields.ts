import {isoWeekFromDate} from './dateUtils.ts';
export type DetectedField={value:string;values:string[];state:'single'|'missing'|'mixed'|'incomplete'|'invalid';derived?:boolean};
export type DetectedFields=Record<'jobId'|'route'|'loadId'|'loadDate'|'deliveryDate'|'arrivalDate'|'week',DetectedField>;
type Source={values:Record<string,unknown>};
const text=(value:unknown)=>value==null?'':String(value).trim();
function date(value:unknown){
 const result=value instanceof Date&&!Number.isNaN(value.getTime())?value.toISOString().slice(0,10):text(value);
 return Number(result.slice(0,4))>0&&isoWeekFromDate(result)?result:'';
}
function pick(values:unknown[],kind:'text'|'date'|'week'='text'):DetectedField {
 const raw=values.map(value=>value instanceof Date?date(value):text(value));
 const normalized=values.map(value=>kind==='date'?date(value):kind==='week'?/^(?:[1-9]|[1-4]\d|5[0-3])$/.test(text(value))?text(value):'':text(value));
 const unique=[...new Set(normalized.filter(Boolean))];
 const invalid=raw.some((value,i)=>value&&!normalized[i]);
 const state=invalid?'invalid':!unique.length?'missing':unique.length>1?'mixed':normalized.some(value=>!value)?'incomplete':'single';
 return {state,value:state==='single'?unique[0]:'',values:unique};
}
/** Only explicit worksheet columns are sources; identifiers and dates are never read from filenames. */
export function detectFields(records:Source[]):DetectedFields {
 const field=(keys:string[],kind:'text'|'date'|'week'='text')=>pick(records.map(row=>{const present=keys.filter(key=>text(row.values[key]));if(present.length>1&&new Set(present.map(key=>text(row.values[key]))).size>1)return kind==='date'?'conflicting date columns':kind==='week'?'conflicting week columns':present.map(key=>text(row.values[key])).join(' / ');return row.values[present[0]||keys[0]];}),kind);
 const result:DetectedFields={jobId:field(['job id']),route:field(['route']),loadId:field(['approved no']),loadDate:field(['load date'],'date'),deliveryDate:field(['delivery date'],'date'),arrivalDate:field(['arrival date'],'date'),week:field(['week number','week'],'week')};
 if(result.week.state==='missing'&&result.deliveryDate.state==='single')result.week={state:'single',value:isoWeekFromDate(result.deliveryDate.value),values:[isoWeekFromDate(result.deliveryDate.value)],derived:true};
 return result;
}

export const detectedLabels:Record<keyof DetectedFields,string>={jobId:'Job ID',route:'Route',loadId:'Load IDs',loadDate:'Load date',deliveryDate:'Delivery date',arrivalDate:'Arrival date',week:'Week'};
