import {useEffect,useState} from 'react';
import {formatTimestamp} from './dateUtils';
import {flowNames,jobProgress,statusLabels,type JobStatus} from './operations';
import {listWorkspaceDrafts,type PickFlow} from './workspaceStorage';

type SharedJob = {job_id:string;flow:PickFlow;route:string;status:JobStatus;updated_at:string};

export async function syncOperationSummaries(owner:string,url:string,headers:Record<string,string>) {
  const jobs=await listWorkspaceDrafts(owner);
  for (const job of jobs) {
    if (!job.jobId.trim()) continue;
    const response=await fetch(url,{
      method:'POST',credentials:'include',headers:{...headers,'Content-Type':'application/json'},
      body:JSON.stringify({id:job.id,jobId:job.jobId,flow:job.flow,route:job.route,
        status:jobProgress(job).status,updatedAt:job.updatedAt}),
    });
    if (!response.ok) throw Error('Could not sync saved job summaries.');
  }
}

export function SharedOperations({url,owner,headers,revision}:{url:string;owner:string;headers:Record<string,string>;revision:number}) {
  const [query,setQuery]=useState(''),[flow,setFlow]=useState(''),[refresh,setRefresh]=useState(0);
  const [jobs,setJobs]=useState<SharedJob[]>([]),[more,setMore]=useState(false);
  const [loading,setLoading]=useState(true),[error,setError]=useState(''),[syncError,setSyncError]=useState('');
  const [syncing,setSyncing]=useState(false);
  const csrf=headers['X-CSRF-Token'];
  useEffect(()=>{
    const abort=new AbortController();
    setLoading(true);setError('');
    const timer=setTimeout(async()=>{
      try {
        const response=await fetch(url+'?'+new URLSearchParams({job:query,flow}),{credentials:'include',signal:abort.signal});
        if (!response.ok) throw Error('Could not load shared jobs.');
        const data=await response.json();
        if (!abort.signal.aborted) {setJobs(data.jobs);setMore(data.more);}
      } catch {
        if (!abort.signal.aborted) {setJobs([]);setMore(false);setError('Could not load shared jobs. Try refreshing the list.');}
      } finally {if (!abort.signal.aborted) setLoading(false);}
    },200);
    return ()=>{clearTimeout(timer);abort.abort();};
  },[url,query,flow,refresh,revision]);
  async function sync(){
    setSyncing(true);setSyncError('');
    try {await syncOperationSummaries(owner,url,{'X-CSRF-Token':csrf});}
    catch {setSyncError('Could not sync all jobs from this browser. Try again.');}
    finally {setSyncing(false);setRefresh(value=>value+1);}
  }
  return <section className="allocation-block" aria-label="Shared job details">
    <h2>Shared job details</h2>
    <div className="operations-filters">
      <label>Job ID<input type="search" value={query} onChange={event=>setQuery(event.target.value)} placeholder="Search by Job ID"/></label>
      <label>Shared pick type<select value={flow} onChange={event=>setFlow(event.target.value)}>
        <option value="">All pick types</option>
        {Object.entries(flowNames).map(([key,label])=><option key={key} value={key}>{label}</option>)}
      </select></label>
      <button type="button" className="btn-secondary" onClick={()=>setRefresh(value=>value+1)}>Refresh shared jobs</button>
      <button type="button" className="btn-secondary" disabled={syncing} onClick={()=>void sync()}>Sync this browser's jobs</button>
    </div>
    {error&&<p role="alert">{error}</p>}
    {syncError&&<p role="alert">{syncError}</p>}
    <p role="status">{loading?'Loading shared jobs…':more?'Showing 100 jobs. Search by Job ID to narrow the list.':jobs.length+' shared jobs'}</p>
    <div className="desk-table-scroll"><table className="desk-table"><thead><tr>
      <th>Job ID</th><th>Pick type</th><th>Route</th><th>Status</th><th>Updated</th>
    </tr></thead><tbody>{jobs.map((job,index)=><tr key={index}>
      <td>{job.job_id}</td><td>{flowNames[job.flow]}</td><td>{job.route||'No route'}</td>
      <td>{statusLabels[job.status]}</td><td>{formatTimestamp(job.updated_at)}</td>
    </tr>)}</tbody></table></div>
  </section>;
}
