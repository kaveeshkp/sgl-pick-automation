import {useEffect,useRef,useState} from 'react';
import {formatSavedTime} from './dateUtils';
import {listWorkspaceDrafts,saveWorkspaceDraft,type WorkspaceDraft} from './workspaceStorage';
import type {JobFileRole} from './jobStorage';
export function useWorkspaceDraft<T>(owner:string,draft:WorkspaceDraft<T>,files:Partial<Record<JobFileRole,File>>,enabled:boolean,hasWork:boolean) {
  const [ready,setReady]=useState(false),[status,setStatus]=useState('Preparing browser storage…'),[revision,setRevision]=useState(0);
  const timer=useRef<ReturnType<typeof setTimeout>|undefined>(undefined),counter=useRef(Date.now()),mounted=useRef(true);
  const latest=useRef({draft,files,enabled,hasWork});latest.current={draft,files,enabled,hasWork};
  useEffect(()=>{let active=true;mounted.current=true;listWorkspaceDrafts(owner).then(()=>{if(active){setReady(true);setStatus('Add files to begin. Work saves on this browser.');}}).catch(()=>{if(active)setStatus('Browser storage is unavailable. Keep your original and downloaded files.');});return()=>{active=false;mounted.current=false;void flushRef.current().catch(()=>{});};},[owner]);
  async function flush(){
    clearTimeout(timer.current);
    const current=latest.current;
    if(!current.hasWork)return;
    if(!ready)throw Error('Browser storage is unavailable. Keep your files before starting another job.');
    const rev=Math.max(Date.now(),counter.current+1);counter.current=rev;
    if(mounted.current)setStatus('Saving on this browser…');
    try{
      await saveWorkspaceDraft(owner,{...current.draft,revision:rev},current.files);
      if(mounted.current){setRevision(v=>v+1);if(latest.current.draft.id===current.draft.id&&counter.current===rev)setStatus(`Saved on this browser at ${formatSavedTime(new Date().toISOString())}`);}
    }catch(e){if(mounted.current)setStatus('Not saved. Browser storage may be full; keep your original and downloaded files.');throw e;}
  }
  const flushRef=useRef(flush);flushRef.current=flush;
  useEffect(()=>{
    if(!ready||!enabled||!hasWork)return;
    setStatus('Changes waiting to save…');
    timer.current=setTimeout(()=>{void flushRef.current().catch(()=>{});},600);
    return()=>clearTimeout(timer.current);
  },[ready,draft,files,enabled,hasWork]);
  useEffect(()=>{
    const onHide=()=>{if(document.visibilityState==='hidden')void flushRef.current().catch(()=>{});};
    document.addEventListener('visibilitychange',onHide);
    const onPageHide=()=>{void flushRef.current().catch(()=>{});};
    window.addEventListener('pagehide',onPageHide);
    return()=>{document.removeEventListener('visibilitychange',onHide);window.removeEventListener('pagehide',onPageHide);};
  },[]);
  return {ready,status:ready&&!hasWork?'Add files to begin. Work saves on this browser.':status,revision,flush};
}
