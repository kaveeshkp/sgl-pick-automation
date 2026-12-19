import type {DraftSummary} from './workspaceStorage';
export type OperationalRow={status:string;qty?:string|number;qty_int?:number;issues?:string[];warnings?:string[];load_id?:string;serial?:string;item?:string;row?:number;sheet?:string;resolution?:{reason?:string}};
export type OperationalState={result?:{request_rows:number;rows:OperationalRow[];unresolved?:number};decisions?:unknown;settings?:Record<string,unknown>;allocationReview?:{blocking:number;requested_units:number;allocated_units:number;issues?:{level:string;message:string}[]}};
export type JobMetrics={requestedRows:number|null;includedRows:number|null;excludedRows:number;requestedUnits:number|null;includedUnits:number|null;loads:number|null;blocking:number;warnings:number;reviewed:boolean;reviewKey:string;settingsKey:string;allocation?:{blocking:number;requested:number;allocated:number;warnings:number}};
export type JobActivity={at:string;actor:string;message:string};
export type JobStatus='draft'|'needs_review'|'ready_export'|'waiting_allocation'|'check_allocation'|'allocation_issues'|'allocation_ready'|'final';
export type StatusFilter=JobStatus|'all'|'attention';
export const flowNames={sales_order:'Sales Order',barcode:'Barcode',month_end:'Month End'};
export const statusLabels:Record<JobStatus,string>={draft:'Preparing',needs_review:'Needs review',ready_export:'Ready to export',waiting_allocation:'Awaiting allocation',check_allocation:'Check allocation',allocation_issues:'Allocation issues',allocation_ready:'Allocation ready',final:'Final ready'};
function units(rows:OperationalRow[]) {
  let total=0;for(const row of rows){const raw=row.qty_int??row.qty;if(raw===undefined||raw===null||String(raw).trim()==='')return null;const qty=Number(raw);if(!Number.isFinite(qty)||qty<=0)return null;total+=qty;if(!Number.isFinite(total))return null;}return total;
}
export function jobMetrics(state:OperationalState|undefined):JobMetrics {
  const result=state?.result,rows=Array.isArray(result?.rows)?result.rows:undefined,active=rows?.filter(r=>r.status!=='excluded');
  const blocking=rows?result!.unresolved??active!.filter(r=>r.status!=='matched'||(r.issues||[]).some(i=>!i.startsWith('Backordered'))).length:0;
  const settings=state?.settings||{},a=state?.allocationReview;
  const allocation=a&&Number.isInteger(a.blocking)&&a.blocking>=0&&Number.isFinite(a.requested_units)&&a.requested_units>=0&&Number.isFinite(a.allocated_units)&&a.allocated_units>=0?a:undefined;
  return {requestedRows:rows?result!.request_rows:null,includedRows:active?.length??null,excludedRows:rows?rows.length-active!.length:0,
    requestedUnits:rows?units(rows):null,includedUnits:active?units(active):null,loads:active?new Set(active.map(r=>r.load_id).filter(Boolean)).size:null,
    blocking,warnings:active?.filter(r=>r.warnings?.length||(r.issues||[]).some(i=>i.startsWith('Backordered'))).length||0,reviewed:!!rows,
    reviewKey:rows?JSON.stringify([result!.request_rows,blocking,rows.filter(r=>r.status==='excluded').length,state?.decisions||{}]):'',
    settingsKey:JSON.stringify(['jobId','route','loadDate','deliveryDate','arrivalDate','week','pickLabel','monthEndTemplate','stockCategory','customLoad','customLoadId','destination','outletSequence','firstRequestTable','confirmLeadingZeros','correctedJob','correctedArrival','stickerSequence','routeCode'].map(key=>settings[key]??'')),
    ...(allocation?{allocation:{blocking:allocation.blocking,requested:allocation.requested_units,allocated:allocation.allocated_units,warnings:allocation.issues?.filter(i=>i.level==='warning').length||0}}:{})};
}
export function jobProgress(job:DraftSummary) {
  const m=job.metrics;
  const status:JobStatus=job.files.final?'final':job.files.outbound?job.files.allocation?m?.allocation?m.allocation.blocking?'allocation_issues':'allocation_ready':'check_allocation':'waiting_allocation':m?.reviewed?(m.blocking||!m.includedRows?'needs_review':'ready_export'):'draft';
  const step=status==='final'?4:['waiting_allocation','check_allocation','allocation_issues','allocation_ready'].includes(status)||!!job.files.allocation?3:status==='ready_export'?2:status==='needs_review'?1:0;
  const action=status==='final'?'Open final pick':status==='waiting_allocation'?'Add allocation':['check_allocation','allocation_issues','allocation_ready'].includes(status)?'Review allocation':status==='ready_export'?'Create HighJump file':status==='needs_review'?'Review items':job.files.allocation&&!job.files.outbound?'Add HighJump file':job.files.request&&job.files.inventory?'Check items':'Add files';
  return {status,label:statusLabels[status],step,action};
}
export function matchesStatus(job:DraftSummary,status:StatusFilter){const actual=jobProgress(job).status;if(status==='all')return true;return status==='attention'?['needs_review','check_allocation','allocation_issues'].includes(actual):actual===status;}
export function filteredJobs(jobs:DraftSummary[],filters:{query:string;flow:string;route:string;status:StatusFilter;from:string;to:string;sort:string}) {
  const q=filters.query.trim().toLowerCase();
  return jobs.filter(job=>{
    // Filter against the same calendar day shown in the board's timestamp.
    const date=new Date(job.updatedAt),parts=Number.isFinite(date.getTime())?new Intl.DateTimeFormat('en-CA',{year:'numeric',month:'2-digit',day:'2-digit',timeZone:'Asia/Colombo'}).formatToParts(date):[];
    const localDate=['year','month','day'].map(type=>parts.find(part=>part.type===type)?.value||'').join('-');
    return (!q||[job.jobId,job.route,flowNames[job.flow],...Object.values(job.files).map(f=>f?.name||'')].join(' ').toLowerCase().includes(q))&&
      (filters.flow==='all'||job.flow===filters.flow)&&(filters.route==='all'||(filters.route==='__none'?!job.route:job.route===filters.route))&&matchesStatus(job,filters.status)&&
      (!filters.from||localDate>=filters.from)&&(!filters.to||localDate<=filters.to);
  }).sort((a,b)=>filters.sort==='oldest'?a.updatedAt.localeCompare(b.updatedAt):filters.sort==='job'?a.jobId.localeCompare(b.jobId,undefined,{numeric:true}):b.updatedAt.localeCompare(a.updatedAt));
}
export function activityChanges(previous:DraftSummary|undefined,next:DraftSummary,actor:string):JobActivity[] {
  const messages:string[]=[];
  if(!previous)messages.push('Job created');
  const labels={request:'Customer request',inventory:'Inventory report',master:'Item Master',outbound:'HighJump file',allocation:'Allocation report',final:'Final pick'};
  for(const role of Object.keys(labels) as (keyof typeof labels)[]){const before=previous?.files[role],after=next.files[role];if(after&&(!before||before.hash!==after.hash||before.name!==after.name))messages.push(`${labels[role]} ${before?'updated':'saved'}: ${after.name}`);else if(before&&!after)messages.push(`${labels[role]} removed from the current job`);}
  if(next.metrics?.reviewed&&next.metrics.reviewKey!==previous?.metrics?.reviewKey)messages.push(`Item review saved: ${next.metrics.blocking} unresolved, ${next.metrics.excludedRows} excluded`);
  if(previous?.metrics?.reviewed&&!next.metrics?.reviewed)messages.push('Item review cleared after preparation inputs changed');
  if(previous&&next.metrics?.settingsKey!==previous.metrics?.settingsKey)messages.push('Job details or preparation settings updated');
  if(next.metrics?.allocation&&JSON.stringify(next.metrics.allocation)!==JSON.stringify(previous?.metrics?.allocation))messages.push(`Allocation checked: ${next.metrics.allocation.allocated} allocated of ${next.metrics.allocation.requested} ordered; ${next.metrics.allocation.blocking} blocking issues`);
  return messages.map(message=>({at:next.updatedAt,actor,message}));
}
