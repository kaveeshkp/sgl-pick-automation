import {useEffect,useState,useRef} from 'react';
import {formatTimestamp} from './dateUtils';
import {listWorkspaceDrafts,listWorkspaceTemplates,saveWorkspaceTemplate,type DraftSummary,type PickFlow,type TemplateSettings,type WorkspaceTemplate} from './workspaceStorage';
const names:Record<PickFlow,string>={sales_order:'Sales Order',barcode:'Barcode',month_end:'Month End'};
const steps=['Add files','Check items','HighJump file','Add allocation','Final pick'];
export function WorkspaceControls({owner,flow,busy,revision,currentId,saveStatus,settings,resume,newJob,applyTemplate}: {
  owner:string;flow:PickFlow;busy:boolean;revision:number;currentId:string;saveStatus:string;settings:TemplateSettings;
  resume:(id:string)=>Promise<void>;newJob:()=>Promise<void>;applyTemplate:(template:WorkspaceTemplate)=>Promise<void>;
}) {
  const [jobs,setJobs]=useState<DraftSummary[]>([]),[templates,setTemplates]=useState<WorkspaceTemplate[]>([]);
  const [error,setError]=useState(''),[notice,setNotice]=useState(''),[name,setName]=useState(''),[selected,setSelected]=useState(''),[working,setWorking]=useState(false);
  const jobsPanel=useRef<HTMLDetailsElement>(null),templatesPanel=useRef<HTMLDetailsElement>(null);
  const closePanels=()=>{if(jobsPanel.current)jobsPanel.current.open=false;if(templatesPanel.current)templatesPanel.current.open=false;};
  useEffect(()=>{setError('');setNotice('');setName('');setSelected('');closePanels();},[flow]);
  useEffect(()=>{let active=true;Promise.all([listWorkspaceDrafts(owner),listWorkspaceTemplates(owner)]).then(([j,t])=>{if(active){setJobs(j);setTemplates(t);}}).catch(()=>{if(active)setError('Could not read saved jobs or templates on this browser.');});return()=>{active=false;};},[owner,revision]);
  const available=templates.filter(t=>t.flow===flow),chosen=available.find(t=>t.id===selected);
  async function run(action:()=>Promise<void>){setWorking(true);setError('');setNotice('');try{await action();}catch(e){setError(e instanceof Error?e.message:String(e));}finally{setWorking(false);}}
  return <section className="workspace-controls" aria-label="Saved work and templates">
    <div className="workspace-actions"><div><strong>Your workspace</strong><p role="status">{saveStatus}</p></div><button type="button" className="btn-secondary" disabled={busy||working} onClick={()=>run(async()=>{await newJob();closePanels();})}>Start new job</button></div>
    {error&&<p role="alert" className="review-warning">{error}</p>}
    {notice&&<p role="status">{notice}</p>}
    <details ref={jobsPanel} className="workspace-saved"><summary>Continue a saved job ({jobs.length})</summary><p>The last 10 jobs are saved on this browser for your account. Clearing browser data removes them.</p>
      {!jobs.length?<p>No saved jobs yet. Your work will save automatically after you add files or job details.</p>:<div className="workspace-job-list">{jobs.map(job=><article key={job.id}><div><strong>{job.jobId?`Job ${job.jobId}`:job.files.request?.name||job.files.outbound?.name||'Untitled job'}</strong><p>{names[job.flow]} · {job.route||'No route'} · {steps[job.step]} · {formatTimestamp(job.updatedAt)}</p></div><button type="button" disabled={busy||working||job.id===currentId} onClick={()=>run(async()=>{await resume(job.id);closePanels();})}>{job.id===currentId?'Current job':'Continue job'}</button></article>)}</div>}
    </details>
    <details ref={templatesPanel} className="workspace-template"><summary>Reusable templates ({available.length})</summary><p>Keep column mappings, route and workflow settings. Dates, Job IDs, files and review decisions are entered for each job.</p>
      <div className="workspace-template-fields"><label>Saved template<select aria-label="Saved template" value={selected} onChange={e=>setSelected(e.target.value)}><option value="">Choose a template</option>{available.map(t=><option key={t.id} value={t.id}>{t.name}</option>)}</select></label><button type="button" disabled={busy||working||!chosen} onClick={()=>chosen&&run(async()=>{await applyTemplate(chosen);closePanels();})}>Apply template</button>
      <label>Template name<input maxLength={80} value={name} onChange={e=>setName(e.target.value)} placeholder="e.g. Month End Jaffna"/></label><button type="button" disabled={busy||working||!name.trim()} onClick={()=>run(async()=>{await saveWorkspaceTemplate(owner,{id:crypto.randomUUID(),name,flow,settings});setTemplates(await listWorkspaceTemplates(owner));setNotice(`Template ${name.trim()} saved.`);setName('');})}>Save current settings</button></div>
    </details>
  </section>;
}
