import type {JobFileRole} from './jobStorage';
import {jobMetrics,activityChanges,type JobMetrics,type JobActivity,type OperationalState} from './operations.ts';
export type PickFlow = 'sales_order' | 'barcode' | 'month_end';
type FileRef = {key:string;name:string;type:string;lastModified:number;hash:string};
export type DraftSummary = {id:string;flow:PickFlow;jobId:string;route:string;step:number;updatedAt:string;revision:number;createdAt?:string;metrics?:JobMetrics;activity?:JobActivity[];files:Partial<Record<JobFileRole,FileRef>>};
export type WorkspaceDraft<T> = Omit<DraftSummary,'updatedAt'|'files'> & {state:T};
export type StoredDraft<T> = DraftSummary & {version:1;state:T};
const hashes = new WeakMap<File,Promise<string>>();
const listKey=(owner:string)=>`workspace-jobs:${owner}`;
const draftKey=(owner:string,id:string)=>`workspace-draft:${owner}:${id}`;
const filePrefix=(owner:string)=>`workspace-file:${owner}:`;
async function database() {
  return new Promise<IDBDatabase>((resolve,reject)=>{const r=indexedDB.open('sgl-workspace',1);r.onupgradeneeded=()=>r.result.createObjectStore('saved');r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error);});
}
async function get<T>(key:string):Promise<T|undefined> {
  const db=await database();try{return await new Promise((resolve,reject)=>{const tx=db.transaction('saved','readonly'),r=tx.objectStore('saved').get(key);tx.oncomplete=()=>resolve(r.result);tx.onerror=()=>reject(tx.error);tx.onabort=()=>reject(tx.error);});}finally{db.close();}
}
function digest(file:File) {
  let hash=hashes.get(file);
  if(!hash){hash=file.arrayBuffer().then(b=>crypto.subtle.digest('SHA-256',b)).then(b=>Array.from(new Uint8Array(b),n=>n.toString(16).padStart(2,'0')).join(''));hashes.set(file,hash);}
  return hash;
}
export async function listWorkspaceDrafts(owner:string) {return (await get<DraftSummary[]>(listKey(owner))) || [];}
// The index, snapshot and content-addressed files commit atomically. A late
// debounce/hash completion cannot replace a more recent revision of the job.
export async function saveWorkspaceDraft<T>(owner:string,draft:WorkspaceDraft<T>,files:Partial<Record<JobFileRole,File>>) {
  const refs:DraftSummary['files']={};
  const content=await Promise.all(Object.entries(files).filter(([,f])=>!!f).map(async([role,f])=>{
    const file=f!,hash=await digest(file),key=filePrefix(owner)+hash;
    refs[role as JobFileRole]={key,hash,name:file.name,type:file.type,lastModified:file.lastModified};return {key,file};
  }));
  const db=await database();
  try{await new Promise<void>((resolve,reject)=>{
    const tx=db.transaction('saved','readwrite'),store=tx.objectStore('saved'),r=store.get(listKey(owner));
    r.onsuccess=()=>{
      try{
      const previous:DraftSummary[]=r.result||[],existing=previous.find(j=>j.id===draft.id);
      if(existing && existing.revision>draft.revision)return;
      const {state,...info}=draft;
      const now=new Date().toISOString();
      const summary:DraftSummary={...info,updatedAt:now,createdAt:existing?.createdAt||existing?.updatedAt||now,files:refs,metrics:jobMetrics(state as OperationalState)};
      summary.activity=[...(existing?.activity||[]),...activityChanges(existing,summary,owner)].slice(-100);
      const next=[summary,...previous.filter(j=>j.id!==draft.id)].slice(0,10);
      for(const {key,file} of content)store.put(file,key);
      store.put({...summary,version:1,state},draftKey(owner,draft.id));store.put(next,listKey(owner));
      const retained=new Set(next.flatMap(j=>Object.values(j.files).map(f=>f!.key)));
      for(const job of previous){if(!next.some(j=>j.id===job.id))store.delete(draftKey(owner,job.id));for(const ref of Object.values(job.files))if(ref&&!retained.has(ref.key))store.delete(ref.key);}
      }catch(error){tx.abort();reject(error);}
    };
    tx.oncomplete=()=>resolve();tx.onerror=()=>reject(tx.error);tx.onabort=()=>reject(tx.error);
  });}finally{db.close();}
}
export async function loadWorkspaceDraft<T>(owner:string,id:string) {
  const draft=await readWorkspaceDraft<T>(owner,id);
  const files:Partial<Record<JobFileRole,File>>={};
  await Promise.all(Object.entries(draft.files).map(async([role,ref])=>{files[role as JobFileRole]=await fileFromReference(owner,ref);}));
  return {draft,files};
}
export async function readWorkspaceDraft<T>(owner:string,id:string) {
  const draft=await get<StoredDraft<T>>(draftKey(owner,id));
  if(!draft || draft.version!==1 || !['sales_order','barcode','month_end'].includes(draft.flow))throw Error('This saved job is unavailable. Open your original files instead.');
  return draft;
}
async function fileFromReference(owner:string,ref:FileRef|undefined) {
    if(!ref || ref.key!==filePrefix(owner)+ref.hash)throw Error('Saved job file reference is invalid.');
    const blob=await get<Blob>(ref.key);if(!blob)throw Error('A saved job file is missing. Use your original files.');
    const file=new File([blob],ref.name,{type:ref.type,lastModified:ref.lastModified});
    if(await digest(file)!==ref.hash)throw Error('A saved file changed. Use your original files and check the order again.');
    return file;
}
export async function loadWorkspaceFile(owner:string,id:string,role:JobFileRole){return fileFromReference(owner,(await readWorkspaceDraft(owner,id)).files[role]);}
export async function listOperationJobs(owner:string){
  return Promise.all((await listWorkspaceDrafts(owner)).map(async job=>job.metrics?job:{...job,metrics:jobMetrics((await readWorkspaceDraft<OperationalState>(owner,job.id)).state)}));
}

export type TemplateSettings={stockCategory:string;monthEndTemplate:string;pickLabel:string;route:string;columns?:{sheet:string;header_row:number;columns:Record<string,string>}};
export type WorkspaceTemplate={id:string;name:string;flow:PickFlow;settings:TemplateSettings};
// Whitelist settings. File hashes, decisions, dates and job/load identifiers
// never become reusable defaults for another job.
export function templateSettings(source:TemplateSettings):TemplateSettings {
  return {stockCategory:source.stockCategory,monthEndTemplate:source.monthEndTemplate,pickLabel:source.pickLabel,route:source.route,
    ...(source.columns?{columns:{sheet:source.columns.sheet,header_row:source.columns.header_row,columns:{...source.columns.columns}}}:{})};
}
const templateKey=(owner:string)=>`workspace-templates:${owner}`;
export async function listWorkspaceTemplates(owner:string){return await get<WorkspaceTemplate[]>(templateKey(owner))||[];}
export async function saveWorkspaceTemplate(owner:string,template:WorkspaceTemplate) {
  if(!template.name.trim()||template.name.trim().length>80)throw Error('Enter a template name (1–80 characters).');
  const db=await database();try{await new Promise<void>((resolve,reject)=>{const tx=db.transaction('saved','readwrite'),store=tx.objectStore('saved'),r=store.get(templateKey(owner));r.onsuccess=()=>{
    const old:WorkspaceTemplate[]=r.result||[];const same=old.find(t=>t.flow===template.flow&&t.name.toLowerCase()===template.name.trim().toLowerCase());
    const next={...template,id:same?.id||template.id,name:template.name.trim(),settings:templateSettings(template.settings)};
    store.put([next,...old.filter(t=>t.id!==next.id)].slice(0,30),templateKey(owner));
  };tx.oncomplete=()=>resolve();tx.onerror=()=>reject(tx.error);tx.onabort=()=>reject(tx.error);});}finally{db.close();}
}
