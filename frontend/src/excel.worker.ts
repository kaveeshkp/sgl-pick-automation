import excel from '../../backend/excel.py?raw';
import exporter from '../../backend/export.py?raw';
import allocation from '../../backend/allocation.py?raw';
import review from '../../backend/review.py?raw';
import dispatcher from '../../backend/browser.py?raw';
import png from '../../backend/browser_png.py?raw';
import schemas from '../../backend/schemas.json?raw';
import {initializeExcelPython,executeExcelPython} from './browserBridge.mjs';

const base=new URL('/python-runtime/314.0.8/',self.location.origin).href;
const send=(message:unknown,transfer:ArrayBuffer[]=[]) =>
  (self as unknown as {postMessage:(message:unknown,transfer:ArrayBuffer[])=>void}).postMessage(message,transfer);
let ready:Promise<any>|undefined;
async function engine(progress:(stage:string)=>void){
  if(!ready)ready=(async()=>{
    progress('Preparing browser Excel engine. The first start can take a little longer…');
    const {loadPyodide}=await import(/* @vite-ignore */ `${base}pyodide.mjs`);
    const py=await loadPyodide({indexURL:base,stdout:()=>{},stderr:()=>{}});
    const manifest=await (await fetch(`${base}sgl-packages.json`)).json();
    await initializeExcelPython(py,{'__init__.py':'','excel.py':excel,'export.py':exporter,'allocation.py':allocation,'review.py':review,'browser.py':dispatcher,'browser_png.py':png,'schemas.json':schemas},manifest.pure,async(file:string)=>{
      const response=await fetch(base+file);if(!response.ok)throw Error('Browser Excel libraries could not be loaded.');return new Uint8Array(await response.arrayBuffer());
    },progress);
    return py;
  })().catch(error=>{ready=undefined;throw error;});
  return ready;
}
self.onmessage=async event=>{
  const {id,...payload}=event.data;
  const progress=(stage:string)=>send({id,stage});
  try{
    const py=await engine(progress);progress('Processing Excel files in this browser…');
    const result=await executeExcelPython(py,payload);
    send({id,done:true,...result},result.kind==='binary'?[result.bytes]:[]);
  }catch(error){
    const lines=String((error as Error).message||error).trim().split('\n').filter(Boolean);
    send({id,done:true,error:lines[lines.length-1]||'Browser Excel processing failed.'});
  }
};
