import {useEffect,useState,useRef} from 'react';
import {BrowserExcel} from './browserExcel';
import type {DetectedFields} from './detectedFields';
export function FileChecks({files,flow,mapping,firstTable,onDetected}:{files:Record<string,File|undefined>;flow:string;mapping?:unknown;firstTable:boolean;onDetected?:(file:File,fields:DetectedFields,suggestManualLoad:boolean)=>void}){
 const detectedCallback=useRef(onDetected);detectedCallback.current=onDetected;
 const [checks,setChecks]=useState<{role:string;name:string;message:string;ok:boolean}[]>([]),[checking,setChecking]=useState(false);
 const key=JSON.stringify(mapping);
 useEffect(()=>{
   let active=true;const engine=new BrowserExcel();setChecks([]);setChecking(true);
   (async()=>{for(const [role,file] of Object.entries(files)){
     if(!file)continue;
     let message='',ok=false;
     try{const data=new FormData();data.append(role,file);data.append('role',role);data.append('pick_flow',flow);if(key)data.append('column_mapping',key);if(firstTable)data.append('month_end_request_section','first');
       const response=await engine.run('/api/file-check',data),body=await response.json();
       if(!response.ok)throw Error(body.detail||'Cannot read this workbook.');
       if(active&&role==='request'&&body.metadata)detectedCallback.current?.(file,body.metadata,!!body.suggestManualLoad);
       ok=true;message=`${body.sheet}: ${body.rows} data rows. ${body.message}`;
     }catch(error){message=error instanceof Error?error.message:String(error);}
     if(active)setChecks(previous=>[...previous,{role,name:file.name,message,ok}]);
   }})().finally(()=>{if(active)setChecking(false);engine.dispose();});
   return()=>{active=false;engine.dispose();};
 },[files.request,files.inventory,files.item_master,files.allocation,flow,key,firstTable]);
 if(!Object.values(files).some(Boolean))return null;
 return <section className="allocation-block" aria-label="File format checks"><h3>File format checks</h3>{checking&&<p role="status">Checking workbook columns…</p>}{checks.map(check=><div key={check.role} className={check.ok?'automatic-note':'review-warning'}><strong>{check.ok?'Columns checked':'Check this file'} · {check.name}</strong>{check.ok?<small>{check.message.split('. Expected columns found')[0]}</small>:<p>{check.message}</p>}{!check.ok&&<p><b>Next step:</b> Check the report type, worksheet and column headers. Upload the correct workbook. For a custom Sales Order request, apply its column mapping; for another Month End table, review the first-table option below.</p>}</div>)}<small>Format checks do not confirm stock, report freshness or allocation completeness.</small></section>;
}
