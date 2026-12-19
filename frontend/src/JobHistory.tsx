import React, {useEffect, useState} from 'react';
import {formatTimestamp} from './dateUtils';
import {historyKey, readSaved, type JobHistoryEntry, type JobFileRole} from './jobStorage';

const labels: Record<JobFileRole, string> = {request:'Customer request', inventory:'Inventory', master:'Item Master', outbound:'HighJump file', allocation:'Allocation', final:'Final pick'};
export function JobHistory({owner, revision, busy, resume}: {owner:string; revision:number; busy:boolean; resume:(job:JobHistoryEntry, outbound:File, final?:File)=>void}) {
  const [open,setOpen] = useState(false);
  const [jobs,setJobs] = useState<JobHistoryEntry[]>([]);
  const [error,setError] = useState('');
  const [loading,setLoading] = useState(false);
  useEffect(()=>{
    let active=true;
    if(open){setError('');setLoading(true);readSaved<JobHistoryEntry[]>(historyKey(owner)).then(rows=>{if(active)setJobs(rows || []);})
      .catch(()=>{if(active)setError('Could not read saved jobs on this browser.');}).finally(()=>{if(active)setLoading(false);});}
    return ()=>{active=false;};
  },[open,owner,revision]);
  async function file(job:JobHistoryEntry, role:JobFileRole) {
    const ref=job.files[role];
    const stored=ref ? await readSaved<File>(ref.key) : undefined;
    if(!stored)throw new Error('This saved file is unavailable. Use your original downloaded file.');
    return new File([stored],ref!.name,{type:stored.type,lastModified:stored.lastModified});
  }
  async function download(job:JobHistoryEntry,role:JobFileRole){
    try{setError('');const saved=await file(job,role);const url=URL.createObjectURL(saved);const a=document.createElement('a');a.href=url;a.download=saved.name;a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);}
    catch(e){setError(e instanceof Error?e.message:String(e));}
  }
  async function restore(job:JobHistoryEntry){
    try{setError('');const outbound=await file(job,'outbound');const final=job.files.final?await file(job,'final'):undefined;resume(job,outbound,final);setOpen(false);}
    catch(e){setError(e instanceof Error?e.message:String(e));}
  }
  return <details className="job-history" open={open} onToggle={e=>setOpen(e.currentTarget.open)}>
    <summary>Generated files archive <span>Saved on this browser</span></summary>
    <p className="history-note">Last 10 jobs with generated files. Download the originals or continue from a saved HighJump file. These files stay on this browser; clearing browser data removes them.</p>
    {error && <p role="alert" className="review-warning">{error}</p>}
    {loading ? <p role="status">Loading saved jobs…</p> : !jobs.length ? <p>No saved jobs yet. Your next generated HighJump or final pick file will appear here.</p> :
      <div className="history-list">{jobs.map(job=><article key={job.id} className="history-job">
        <div className="history-job-heading"><div><strong>{job.jobId ? `Job ${job.jobId}` : job.files.outbound?.name}</strong><p>{job.route || 'Route not recorded'} · {formatTimestamp(job.updatedAt)}</p></div><span className="file-badge">{job.status==='final'?'Final pick saved':'HighJump file saved'}</span></div>
        <div className="history-files">{(Object.keys(job.files) as JobFileRole[]).map(role=><button key={role} type="button" disabled={busy} className="btn-secondary" title={job.files[role]!.name} onClick={()=>void download(job,role)}>{labels[role]} ↓</button>)}</div>
        <button type="button" disabled={busy} className="text-button" onClick={()=>void restore(job)}>{job.status==='final'?'Open saved final pick':'Continue with allocation'} →</button>
      </article>)}</div>}
  </details>;
}
