import type {DetectedFields} from './detectedFields';
export type AutoValues=Record<'jobId'|'route'|'customLoadId'|'loadDate'|'deliveryDate'|'arrivalDate'|'week',string>;
export function autofillPlan(current:AutoValues,automatic:Partial<AutoValues>,edited:ReadonlySet<keyof AutoValues>,detected:DetectedFields,flow:string){
 const changes:Partial<AutoValues>={},next={...automatic};
 for(const field of Object.keys(current) as (keyof AutoValues)[]){
   if(edited.has(field)||(current[field]&&current[field]!==automatic[field]))continue;
   if(field==='customLoadId'&&flow!=='barcode')continue;
   const source=detected[field==='customLoadId'?'loadId':field];
   if(field==='week'&&source.derived&&current.deliveryDate&&current.deliveryDate!==detected.deliveryDate.value)continue;
   const value=source.state==='single'?source.value:'';
   if(current[field]!==value)changes[field]=value;
   if(value)next[field]=value;else delete next[field];
 }
 return {changes,automatic:next};
}
export function clearAutofill(current:AutoValues,automatic:Partial<AutoValues>,edited:ReadonlySet<keyof AutoValues>){
 return Object.fromEntries(Object.entries(automatic).filter(([field,value])=>!edited.has(field as keyof AutoValues)&&current[field as keyof AutoValues]===value).map(([field])=>[field,''])) as Partial<AutoValues>;
}
