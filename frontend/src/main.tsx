import {trackReflection, useNavigationMotion} from './navigationMotion';
import React, { useEffect, useState, useRef, useMemo } from 'react';
import { createRoot } from 'react-dom/client';
import {SharedOperations,syncOperationSummaries} from './SharedOperations';
import {NativeAuth, type AdminSection} from './NativeAuth';
import {isoWeekFromDate,formatOrderDate} from './dateUtils';
import {requestMetadata} from './requestMetadata';
import {BrowserExcel} from './browserExcel';
import './style.css';
import './graphite.css';
import './density.css';
import './workspace.css';
import './operations.css';
import {SourceFiles} from './SourceFiles';
import { Stack } from '@phosphor-icons/react/dist/csr/Stack';
import { Barcode } from '@phosphor-icons/react/dist/csr/Barcode';
import { CalendarBlank } from '@phosphor-icons/react/dist/csr/CalendarBlank';
import { UsersThree } from '@phosphor-icons/react/dist/csr/UsersThree';
import { Database } from '@phosphor-icons/react/dist/csr/Database';
import { List } from '@phosphor-icons/react/dist/csr/List';
import { X } from '@phosphor-icons/react/dist/csr/X';
import {readSaved,saveJobHistory, type JobHistoryEntry} from './jobStorage';
import {JobHistory} from './JobHistory';
import {WorkspaceControls} from './WorkspaceControls';
import {OperationsBoard} from './OperationsBoard';
import {useWorkspaceDraft} from './useWorkspaceDraft';
import {loadWorkspaceDraft,listWorkspaceDrafts,saveWorkspaceDraft,type PickFlow,type WorkspaceTemplate} from './workspaceStorage';
import {matchesReviewFilter,needsAttention,type ReviewFilter} from './reviewFilters';
import {OrderReview} from './OrderReview';
import {SerialReview} from './SerialReview';
import {WorkbookView} from './WorkbookView';
import {DetectedOrder} from './DetectedOrder';
import type {DetectedFields} from './detectedFields';
import {autofillPlan,clearAutofill,type AutoValues} from './autofillPlan';
import './desk.css';
import './navigation-effects.css';
import {FileChecks} from './FileChecks';
import {IssuesPanel} from './IssuesPanel';
import {collectIssues} from './issueGuidance';
import {LoadPlan} from './LoadPlan';
import {AllocationFiles} from './AllocationFiles';
import {WorkflowNotice, FileStatus} from './WorkflowNotice';
import {AIFileAssist, type AIStatus, type FileRoles} from './AITrial';
import {RequestColumns, type ColumnMapping} from './RequestColumns';

type CandidateDiff = {index: number; name: string; value: string};
type Candidate = {
  tuple_key?: string;
  pallet: string;
  row: number;
  source_rows?: number[];
  available_source_rows?: number[];
  source_row_count?: number;
  uom?: string;
  attributes?: string[];
  differing_attributes?: CandidateDiff[];
  unallocated_qty?: number;
  total_available_qty?: number;
  remaining_unallocated_qty?: number;
  eligible?: boolean;
  standard_catalog?: boolean;
  selected?: boolean;
  stock_status?: string;
};
type ResolutionDecision = {
  action: 'exclude' | 'select_tuple' | '';
  stock_category?: string;
  reason?: string;
  tuple_key?: string;
  original_status?: string;
};
export type ResultRow = {
  row_key?: string;
  source_workbook?: string;
  sheet: string;
  row: number;
  serial: string;
  load_id?: string;
  item: string;
  status: string;
  base_status?: string;
  missing_inventory?: boolean;
  ready?: boolean;
  actionable_reason?: string;
  issues: string[];
  warnings?: string[];
  qty?: string;
  qty_int?: number;
  uom?: string;
  outlet?: string;
  route?: string;
  route_seq?: string;
  route_sequence_source?: string;
  job_id?: string;
  is_variant?: boolean;
  sales_order_no?: string;
  customer_name?: string;
  source_location?: string;
  variant_of?: string | null;
  parent_row?: number | null;
  resolution?: ResolutionDecision | null;
  selected_tuple_key?: string | null;
  auto_selected?: boolean;
  selected_attributes?: string[] | null;
  selected_source_rows?: number[];
  used_normal_fallback?: boolean;
  stock_before_line?: number | null;
  stock_after_line?: number | null;
  stock_shortfall?: number;
  stock_category?: string;
  suggestions: {serial: string; item: string; row: number}[];
  candidates: Candidate[];
};
type QuantitySummary = {
  key: string;
  requested_qty: number;
  included_qty: number;
  excluded_qty: number;
  requested_rows: number;
  included_rows: number;
  excluded_rows: number;
};
type Result = {
  job_id?: string;
  flow?: string;
  file_hashes?: {request: string; inventory: string; item_master: string; load_date?: string; expand_variants?: string};
  request_scope?: {sheet:string;section_row:number|null;skipped:number};
  request_rows: number;
  inventory_rows: number;
  item_master_rows?: number;
  matched: number;
  excluded?: number;
  ready: number;
  included_ready?: number;
  unresolved?: number;
  backordered?: number;
  inventory_report_dates: string[];
  summary_by_item?: QuantitySummary[];
  summary_by_load?: QuantitySummary[];
  rows: ResultRow[];
};
type HealthStatus = {
  ai?: AIStatus;
  auth_mode?: string;
  auth_configured?: boolean;
  local_unauthenticated_allowed?: boolean;
  max_upload_bytes?: number;
  presign_ttl_seconds?: number;
  proposed_retention_days?: number;
};

type TokenFetcher = () => Promise<string | null>;

const CLOUD_MODE=(import.meta as unknown as {env?:Record<string,string>}).env?.VITE_CLOUD_MODE==='true';
const XLSX_MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
const API_BASE_URL = CLOUD_MODE ? '' : (
  ((import.meta as unknown as {env?: Record<string, string>}).env?.VITE_API_BASE_URL) || ''
).trim().replace(/\/+$/, '');

function apiUrl(path: string): string {
  return API_BASE_URL ? `${API_BASE_URL}${path}` : path;
}

const labels: Record<string, string> = {
  matched: 'Matched',
  excluded: 'Excluded by operator',
  not_found: 'Not found in inventory',
  missing_serial: 'Serial missing',
  missing_item: 'Item missing',
  multiple_matches: 'Multiple inventory rows',
  item_mismatch: 'Item mismatch',
  no_normal_stock: 'No stock attributes in selected category',
  ambiguous_attributes: 'Ambiguous inventory attributes',
};

const flowTitles: Record<string, string> = {
  barcode: 'Barcode Pick',
  month_end: 'Month End Pick',
  sales_order: 'Sales Order Pick',
};

function formatRowRange(rows?: number[]) {
  if (!rows || !rows.length) return 'None';
  const preview = rows.slice(0, 6).join(', ');
  return rows.length > 6 ? `${preview} (+${rows.length - 6} more)` : preview;
}

function PickWorkspace({
  getToken,
  clerkEnabled,
  userLabel,
  sessionHeaders,
  accountControls,
  administration,
}: {
  getToken: TokenFetcher;
  clerkEnabled: boolean;
  userLabel?: string;
  sessionHeaders?: Record<string,string>;
  accountControls?: React.ReactNode;
  administration?: AdminSection;
}) {
  const [flow, setFlow] = useState('sales_order');
  const [operationsOpen,setOperationsOpen]=useState(false);
  const motion = useNavigationMotion(administration?.active ? 'admin' : operationsOpen ? 'board' : flow);
  const [navigationOpen,setNavigationOpen]=useState(false);
  const navigationToggle=useRef<HTMLButtonElement>(null);
  useEffect(()=>{
    if(!navigationOpen)return;
    const close=(event:KeyboardEvent)=>{if(event.key==='Escape'){setNavigationOpen(false);navigationToggle.current?.focus();}};
    window.addEventListener('keydown',close);
    return()=>window.removeEventListener('keydown',close);
  },[navigationOpen]);
  const [step, setStep] = useState(0);
  const [finalDownload, setFinalDownload] = useState('');
  const [health, setHealth] = useState<HealthStatus>({});
  const [healthLoaded, setHealthLoaded] = useState(false);
  const browserEngine=useRef<BrowserExcel|null>(null);
  useEffect(()=>()=>{browserEngine.current?.dispose();browserEngine.current=null;},[]);
  const restoredRequestRef=useRef<File|undefined>(undefined);
  const restoredColumnsRef=useRef<ColumnMapping|undefined>(undefined);
  const restoredOutboundRef=useRef<File|undefined>(undefined);
  const [draftId,setDraftId]=useState<string>(()=>crypto.randomUUID());
  const workspaceMenuRef=useRef<HTMLDetailsElement>(null);
  useEffect(()=>{if(workspaceMenuRef.current)workspaceMenuRef.current.open=false;},[step,draftId]);
  const [restoring,setRestoring]=useState(false);
  const [finalWorkbook,setFinalWorkbook]=useState<File>();
  const [reviewFilter,setReviewFilter]=useState<ReviewFilter>('all');
  const [request, setRequest] = useState<File>();
  const [requestColumns,setRequestColumns]=useState<ColumnMapping>();
  const [routeSequences,setRouteSequences]=useState<Record<string,string>>({});
  useEffect(()=>{if(request!==restoredRequestRef.current||requestColumns!==restoredColumnsRef.current)setRouteSequences({});},[request,requestColumns]);
  const [alignment,setAlignment]=useState<{blocking:number;requested_units:number;allocated_units:number;other_loads_ignored:number;note:string;rows?:{load_id:string;item:string;ordered:number;allocated:number;sources?:{pick_id:string;hu:string;location:string;qty:number;source:string}[]}[];issues:{level:string;code:string;message:string;source:string}[]}>();
  const [selectedAllocation,setSelectedAllocation]=useState('');
  const [alignmentError,setAlignmentError]=useState('');
  const [alignmentBusy,setAlignmentBusy]=useState(false);
  const [inventory, setInventory] = useState<File>();
  const [itemMaster, setItemMaster] = useState<File>();
  const [loadDate, setLoadDate] = useState('');
  const [monthEndTemplate,setMonthEndTemplate] = useState('legacy');
  const [firstRequestTable,setFirstRequestTable] = useState(false);
  const [bulkExclusionReason,setBulkExclusionReason] = useState('');
  const [result, setResult] = useState<Result>();
  const [decisions, setDecisions] = useState<Record<string, ResolutionDecision>>({});
  const [draftReasons, setDraftReasons] = useState<Record<string, string>>({});
  const [error, setError] = useState('');
  const [feedback,setFeedback] = useState('');
  const [busy, setBusy] = useState(false);
  const [issuesOnly, setIssuesOnly] = useState(false);
  const [search, setSearch] = useState('');
  const [deliveryDate, setDeliveryDate] = useState('');
  const [arrivalDate, setArrivalDate] = useState('');
  const [week, setWeek] = useState('');
  const [pickLabel, setPickLabel] = useState('ROUTE PICK');
  const [route, setRoute] = useState('');
  const [templateRoute,setTemplateRoute]=useState('');
  const [jobId, setJobId] = useState('');
  const [stockCategory, setStockCategory] = useState('auto');
  const [customLoad, setCustomLoad] = useState(false);
  const [customLoadId, setCustomLoadId] = useState('');
  const [destination, setDestination] = useState('');
  const [outletSequence, setOutletSequence] = useState('');
  const [detailsConfirmed, setDetailsConfirmed] = useState(false);
  const [outboundMetadata, setOutboundMetadata] = useState<{job_ids:string[];needs_job_id:boolean;arrival_dates:string[];warnings:string[];needs_outlet_sequence:boolean}>();
  const [metadataConfirmed, setMetadataConfirmed] = useState(false);
  const [correctedJob, setCorrectedJob] = useState('');
  const [correctedArrival, setCorrectedArrival] = useState('');
  const [stickerSequence, setStickerSequence] = useState('');
  const [outboundFile, setOutboundFile] = useState<File>();
  const [allocationFile, setAllocationFile] = useState<File>();
  const [routeCode, setRouteCode] = useState('');
  const [reportComplete, setReportComplete] = useState(false);
  const [storageNotice, setStorageNotice] = useState('');
  const [historyRevision, setHistoryRevision] = useState(0);
  const [legacyRevision,setLegacyRevision]=useState(0);
  const [inventorySavedAt, setInventorySavedAt] = useState('');
  const [processingMessage, setProcessingMessage] = useState('Checking your files.');
  const [detectedOrder,setDetectedOrder]=useState<DetectedFields>();
  const autoFields=useRef<Partial<AutoValues>>({});
  const editedFields=useRef(new Set<keyof AutoValues>());
  const autoRequest=useRef<File|undefined>(undefined);
  const latestRequest=useRef(request);latestRequest.current=request;
  const currentAutoValues:AutoValues={jobId,route,customLoadId,loadDate,deliveryDate,arrivalDate,week};
  const autoValuesRef=useRef(currentAutoValues);autoValuesRef.current=currentAutoValues;
  const fieldSetters={jobId:setJobId,route:setRoute,customLoadId:setCustomLoadId,loadDate:setLoadDate,deliveryDate:setDeliveryDate,arrivalDate:setArrivalDate,week:setWeek};
  function manualField(field:keyof AutoValues,value:string){editedFields.current.add(field);fieldSetters[field](value);}
  const [manualLoadRequest,setManualLoadRequest]=useState<File>();
  function acceptDetected(file:File,fields:DetectedFields,suggestManualLoad:boolean){
    setManualLoadRequest(suggestManualLoad ? file : undefined);
    if(file!==latestRequest.current)return;
    setDetectedOrder(fields);
    const plan=autofillPlan(autoValuesRef.current,autoFields.current,editedFields.current,fields,flow);
    autoFields.current=plan.automatic;
    for(const [field,value] of Object.entries(plan.changes))fieldSetters[field as keyof AutoValues](value);
  }
  useEffect(()=>{
    if(autoRequest.current===request)return;
    if(request&&request===restoredRequestRef.current){autoRequest.current=request;setDetectedOrder(undefined);return;}
    if(request!==restoredRequestRef.current){
      const cleared=clearAutofill(autoValuesRef.current,autoFields.current,editedFields.current);
      for(const [field,value] of Object.entries(cleared))fieldSetters[field as keyof AutoValues](value);
    }
    autoRequest.current=request;autoFields.current={};editedFields.current.clear();setDetectedOrder(undefined);
  },[request]);

  const isSalesOrder = flow === 'sales_order';
  const isMonthEnd = flow === 'month_end';
  const hasFinalPick = isSalesOrder || flow === 'barcode' || isMonthEnd;
  const [confirmLeadingZeros, setConfirmLeadingZeros] = useState(false);
  const browserProcessing=true;
  const sourceMetadata=requestMetadata(result?.rows || []);
  const effectiveJobId=jobId.trim() || sourceMetadata.job.value;
  const effectiveRoute=route.trim() || sourceMetadata.route.value;
  const workspaceState=useMemo(()=>({result,allocationReview:alignment,autoDetectedValues:{...autoFields.current},autoEditedFields:[...editedFields.current],decisions,draftReasons,routeSequences,requestColumns,inventorySavedAt,search,reviewFilter,
    settings:{jobId,route,templateRoute,loadDate,deliveryDate,arrivalDate,week,pickLabel,stockCategory,customLoad,customLoadId,destination,outletSequence,monthEndTemplate,firstRequestTable,confirmLeadingZeros,correctedJob,correctedArrival,stickerSequence,routeCode}}),
    [result,alignment,detectedOrder,decisions,draftReasons,routeSequences,requestColumns,inventorySavedAt,search,reviewFilter,jobId,route,templateRoute,loadDate,deliveryDate,arrivalDate,week,pickLabel,stockCategory,customLoad,customLoadId,destination,outletSequence,monthEndTemplate,firstRequestTable,confirmLeadingZeros,correctedJob,correctedArrival,stickerSequence,routeCode]);
  const workspaceFiles=useMemo(()=>({request,inventory,master:itemMaster,outbound:outboundFile,allocation:allocationFile,final:finalWorkbook}),[request,inventory,itemMaster,outboundFile,allocationFile,finalWorkbook]);
  const workspaceDraft=useMemo(()=>({id:draftId,flow:flow as PickFlow,jobId:effectiveJobId,route:effectiveRoute,step,state:workspaceState,revision:0}),[draftId,flow,effectiveJobId,effectiveRoute,step,workspaceState]);
  const workspace=useWorkspaceDraft(userLabel||'local',workspaceDraft,workspaceFiles,!busy&&!restoring,!!(request||inventory||outboundFile||jobId.trim()||route.trim()||loadDate||deliveryDate||arrivalDate||week||customLoadId||destination));
  const csrf=sessionHeaders?.['X-CSRF-Token'];
  const mappingStorageKey=`sgl-column-mappings:${userLabel || 'local'}${isSalesOrder?'':':'+flow}`;
  const mappingUrl=apiUrl('/api/cloud/request-mappings');
  const mappingInventory=inventory;
  const mappingMaster=isSalesOrder?itemMaster:undefined;
  const inferredMapping=useRef<ColumnMapping|undefined>(undefined);
  const [mappingLookup,setMappingLookup]=useState<{file:File;flow:string;inventory?:File;master?:File;message?:string;conflict?:boolean}>();
  const mappingPending=!!request && request!==restoredRequestRef.current &&
    (mappingLookup?.file!==request || mappingLookup.flow!==flow || mappingLookup.inventory!==mappingInventory || mappingLookup.master!==mappingMaster);
  useEffect(()=>{
    if(!request || request===restoredRequestRef.current)return;
    const file=request,controller=new AbortController();
    const previousInference=inferredMapping.current;
    inferredMapping.current=undefined;
    if(previousInference)setRequestColumns(current=>current===previousInference?undefined:current);
    async function findMapping(){
      let mappings:{flow:string;signature:string;columns:Record<string,string>}[]=[];
      let message:string|undefined;
      try{
        const local=JSON.parse(localStorage.getItem(mappingStorageKey)||'{}');
        mappings=Object.entries(local).map(([signature,columns])=>({flow,signature,columns:columns as Record<string,string>}));
      }catch{/* Browser mapping storage is optional. */}
      if(csrf){
        try{
          const response=await fetch(mappingUrl,{credentials:'include',signal:controller.signal});
          if(!response.ok)throw Error('Shared mappings unavailable');
          const shared=await response.json();
          mappings.push(...shared.mappings.filter((entry:{flow:string})=>entry.flow===flow));
        }catch{message='Shared mappings are unavailable. Local mappings can still be used.';}
      }
      if(controller.signal.aborted)return;
      try{
        const data=new FormData();
        data.append('request',file);data.append('profiles',JSON.stringify(mappings));data.append('pick_flow',flow);
        const response=await excelFetch('/api/request-columns/saved-match',{method:'POST',body:data});
        let {mapping,conflict,inferred}=await response.json();
        if(!mapping&&!conflict&&mappingInventory&&(!isSalesOrder||mappingMaster)&&!controller.signal.aborted){
          data.append('inventory',mappingInventory);
          if(mappingMaster)data.append('item_master',mappingMaster);
          const endpoint=isSalesOrder?'sales-detect':flow==='month_end'?'month-end-detect':'barcode-detect';
          const detected=await excelFetch('/api/request-columns/'+endpoint,{method:'POST',body:data});
          ({mapping,conflict,inferred}=await detected.json());
        }
        if(controller.signal.aborted)return;
        if(inferred)inferredMapping.current=mapping;
        if(mapping)setRequestColumns(current=>current||mapping);
        setMappingLookup({file,flow,inventory:mappingInventory,master:mappingMaster,conflict,message:conflict?'The request mapping is unclear. Open Different request format to confirm the columns.':inferred?(isSalesOrder?'Sales Order columns matched automatically using the Item Master and inventory report.':flow==='month_end'?'Month End columns matched automatically using the inventory report.':'Barcode columns matched automatically using the inventory report.'):mapping?'Saved request mapping applied automatically.':message});
      }catch{
        if(!controller.signal.aborted)setMappingLookup({file,flow,inventory:mappingInventory,master:mappingMaster,message:'Automatic mapping could not be applied. Check the request and inventory formats.'});
      }
    }
    void findMapping();
    return ()=>controller.abort();
  },[request,flow,mappingStorageKey,mappingUrl,csrf,mappingInventory,mappingMaster,isSalesOrder]);
  const sharedOperationsUrl=apiUrl('/api/cloud/operations');
  useEffect(()=>{
    if (!csrf || !userLabel || !workspace.revision) return;
    void syncOperationSummaries(userLabel,sharedOperationsUrl,{'X-CSRF-Token':csrf}).catch(()=>{});
  },[csrf,userLabel,sharedOperationsUrl,workspace.revision]);
  useEffect(()=>{let active=true;const owner=userLabel||'local';
    void (async()=>{
      if((await listWorkspaceDrafts(owner)).length)return;
      const old=await readSaved<{outbound?:File;master?:File;inventory?:File;inventorySavedAt?:string;jobId?:string;route?:string}>(`sales-order:${owner}`);
      if(!old?.outbound)return;
      await saveWorkspaceDraft(owner,{id:'legacy-sales-order',flow:'sales_order',jobId:old.jobId||'',route:old.route||'',step:3,revision:Date.now(),state:{...workspaceState,inventorySavedAt:old.inventorySavedAt||'',settings:{...workspaceState.settings,jobId:old.jobId||'',route:old.route||''}}},{outbound:old.outbound,master:old.master,inventory:old.inventory});
      if(active)setLegacyRevision(v=>v+1);
    })().catch(()=>{if(active)setStorageNotice('The older saved Sales Order could not be migrated. Keep your original saved workbook.');});
    return()=>{active=false;};
  },[userLabel]);
  useEffect(()=>()=>{if(finalDownload)URL.revokeObjectURL(finalDownload);},[finalDownload]);

  useEffect(()=>{if(request!==restoredRequestRef.current){setRequestColumns(undefined);setJobId('');setRoute(templateRoute);setFirstRequestTable(false);}},[request]);
  useEffect(()=>{
    let active=true;setAlignment(undefined);setAlignmentError('');setAlignmentBusy(false);
    if(outboundFile && allocationFile){
      setAlignmentBusy(true);const data=new FormData();data.append('outbound',outboundFile);data.append('allocation',allocationFile);data.append('pick_flow',flow);data.append('include_rows','true');
      buildAuthHeaders().then(headers=>excelFetch('/api/allocation-review',{method:'POST',headers,body:data})).then(async response=>{
        const body=await response.json();if(!response.ok)throw new Error(typeof body.detail==='string'?body.detail:'Cannot compare the allocation report.');if(active)setAlignment(body);
      }).catch(e=>{if(active)setAlignmentError(e.message || String(e));}).finally(()=>{if(active)setAlignmentBusy(false);});
    }
    return ()=>{active=false;};
  },[outboundFile,allocationFile,browserProcessing,flow]);

  useEffect(()=>{
    let active=true;
    setOutboundMetadata(undefined);setMetadataConfirmed(false);if(outboundFile!==restoredOutboundRef.current){setCorrectedJob('');setCorrectedArrival('');setStickerSequence('');}
    if(outboundFile){
      const data=new FormData();data.append('outbound',outboundFile);
      buildAuthHeaders().then(headers=>excelFetch('/api/outbound-metadata',{method:'POST',headers,body:data})).then(async response=>{
        if(!response.ok)throw new Error('Could not check saved order details. Upload a valid outbound workbook.');
        const metadata=await response.json();if(active)setOutboundMetadata(metadata);
      }).catch(err=>{if(active)setError(String(err.message || err));});
    }
    return ()=>{active=false;};
  },[outboundFile,browserProcessing]);

  useEffect(()=>setDetailsConfirmed(false),[jobId,route,deliveryDate,arrivalDate,week,pickLabel]);

  useEffect(() => {
    fetch(apiUrl('/api/health'))
      .then(res => res.ok ? res.json() : {})
      .then((body: HealthStatus) => {
        setHealth(body);
        setHealthLoaded(true);

      })
      .catch(() => setHealthLoaded(true));
  }, []);

  async function excelFetch(path:string, init:RequestInit):Promise<Response> {
    if(!(init.body instanceof FormData))throw new Error('Workbook processing requires file inputs.');
    if(!browserEngine.current)browserEngine.current=new BrowserExcel();
    return browserEngine.current.run(path,init.body,setProcessingMessage);
  }

  async function buildAuthHeaders(extra?: Record<string, string>): Promise<Record<string, string>> {
    const headers: Record<string, string> = {...(extra || {}), ...sessionHeaders};
    const token = await getToken();
    if (token) {
      headers['Authorization'] = `Bearer ${token}`;
    } else if (!sessionHeaders && (clerkEnabled || !health.local_unauthenticated_allowed)) {
      throw new Error('Authentication session token is required. Please sign in again.');
    }
    return headers;
  }

  function resetFilesAndResolutions() {
    setFeedback('');
    // A saved outbound is a completed export, independent of the new draft.
    // Keep it available for allocation until a new export/upload replaces it.
    setAllocationFile(undefined);
    setReportComplete(false);
    setDetailsConfirmed(false);
    if (finalDownload) URL.revokeObjectURL(finalDownload);
    setFinalDownload('');setFinalWorkbook(undefined);
    setStep(0);
    setResult(undefined);
    setDecisions({});
    setDraftReasons({});
    setError('');
  }

  function replaceOutbound(file?: File) {
    setOutboundFile(file);
    setFeedback('');
    setAllocationFile(undefined);
    setReportComplete(false);
    setOutboundMetadata(undefined);
    setMetadataConfirmed(false);
    setAlignment(undefined);
    setAlignmentError('');
    if (finalDownload) URL.revokeObjectURL(finalDownload);
    setFinalDownload('');setFinalWorkbook(undefined);
    setError('');
  }

  function chooseAllocation(file?: File) {
    setAllocationFile(file);
    setReportComplete(false);
    setAlignment(undefined);
    setAlignmentError('');
    setFeedback('');
    setError('');
    if (finalDownload) URL.revokeObjectURL(finalDownload);
    setFinalDownload('');setFinalWorkbook(undefined);
  }
  function chooseInventory(file?:File) {
    setInventory(file);setInventorySavedAt(file?new Date().toISOString():'');resetFilesAndResolutions();
  }

  async function rememberOutput(outbound:File, final?:File) {
    try {
      await saveJobHistory(userLabel || 'local', {flow:flow as PickFlow, jobId: final ? correctedJob.trim() || outboundMetadata?.job_ids[0] || effectiveJobId : effectiveJobId, route: final ? '' : effectiveRoute},
        final ? {outbound, allocation:allocationFile, final} : {outbound, request, inventory, master:itemMaster});
      setHistoryRevision(v=>v+1);
    } catch {
      setStorageNotice('The output was created, but job history could not be saved. Browser storage may be full. Keep your downloaded files.');
    }
  }

  async function openHistoryJob(job:JobHistoryEntry, outbound:File, final?:File) {
    try{
      await startNewJob(job.flow||'sales_order');setJobId(job.jobId);setRoute(job.route);
      restoredRequestRef.current=undefined;restoredOutboundRef.current=outbound;replaceOutbound(outbound);
      if(final){setFinalDownload(URL.createObjectURL(final));setFinalWorkbook(final);setStep(4);}else setStep(3);
      setFeedback(final?'Saved final pick opened.':'Saved HighJump file opened. Add its released allocation report to continue.');
    }catch(e){setStorageNotice(e instanceof Error?e.message:'Could not open saved output.');}
  }

  function buildResolutionObject(nextDecisions: Record<string, ResolutionDecision>, currentHashes?: Result['file_hashes'], sequenceEdits=routeSequences) {
    const hashes = currentHashes || result?.file_hashes;
    return {file_hashes: hashes, decisions: nextDecisions, settings: {exclude_missing_inventory:true, stock_category: stockCategory, stock_selection: 'highest_stock', route_sequence: 'outlet_order', ...(!customLoad && Object.keys(sequenceEdits).length ? {route_sequence_overrides:sequenceEdits} : {}), component_mode: 'macro',
      ...(requestColumns ? {request_columns:requestColumns} : {}),
      ...(customLoad ? {load_details:{load_id:customLoadId.trim(),outlet:destination.trim(),outlet_sequence:outletSequence}} : {})}};
  }

  async function identifyFiles(files:File[]){
    const data=new FormData();files.forEach(file=>data.append('files',file));
    const response=await fetch(apiUrl('/api/ai/identify-files'),{method:'POST',headers:await buildAuthHeaders(),body:data});
    const body=await response.json();if(!response.ok)throw new Error(typeof body.detail==='string'?body.detail:'AI could not identify these files.');return body;
  }
  async function previewRequestColumns(file:File,sheet:string,row:number){
    const data=new FormData();data.append('request',file);data.append('sheet_name',sheet);data.append('header_row',String(row));
    const response=await excelFetch('/api/request-columns/preview',{method:'POST',headers:await buildAuthHeaders(),body:data});
    const body=await response.json();if(!response.ok)throw new Error(typeof body.detail==='string'?body.detail:'Cannot inspect columns.');return body;
  }
  async function suggestRequestColumns(headers:string[]){
    const response=await fetch(apiUrl('/api/ai/map-columns'),{method:'POST',headers:await buildAuthHeaders({'Content-Type':'application/json'}),body:JSON.stringify({headers})});
    const body=await response.json();if(!response.ok)throw new Error(typeof body.detail==='string'?body.detail:'Cannot suggest columns.');return body;
  }
  function applyAIFiles(roles:FileRoles){
    if(roles.request || roles.inventory || roles.item_master)resetFilesAndResolutions();
    if(roles.request)setRequest(roles.request);if(roles.inventory){setInventory(roles.inventory);setInventorySavedAt(new Date().toISOString());}if(roles.item_master)setItemMaster(roles.item_master);
    if(roles.outbound){replaceOutbound(roles.outbound);setStep(3);}if(roles.allocation){setAllocationFile(roles.allocation);setReportComplete(false);}
    setFeedback('File selections applied. Review the files and order details before continuing.');
  }
  async function askAIStock(row:ResultRow,hint:string){
    const response=await fetch(apiUrl('/api/ai/stock-suggestion'),{method:'POST',headers:await buildAuthHeaders({'Content-Type':'application/json'}),body:JSON.stringify({item:row.item,category:row.stock_category || stockCategory,hint,candidates:row.candidates.filter(c=>c.eligible).map(c=>({tuple_key:c.tuple_key,attributes:c.attributes,eligible:true}))})});
    const body=await response.json();if(!response.ok)throw new Error(typeof body.detail==='string'?body.detail:'AI could not review these stock options.');return body as {tuple_key:string|null;reason:string};
  }

  async function exportFinalPick(event: React.FormEvent) {
    event.preventDefault();
    if (!outboundFile || !allocationFile || !outboundMetadata || !metadataConfirmed || !alignment || alignment.blocking) return;
    setBusy(true); setError('');
    setProcessingMessage(isSalesOrder ? 'Reconciling allocation and creating Summary, QR codes and stickers.' : 'Reconciling allocation and creating Summary with QR codes.');
    try {
      const data = new FormData();
      data.append('outbound', outboundFile); data.append('allocation', allocationFile);
      data.append('route_code', routeCode); data.append('report_complete', String(reportComplete));
      data.append('outlet_sequence',stickerSequence);data.append('job_id_override',correctedJob.trim());
      if(correctedArrival)data.append('arrival_date_override',correctedArrival);
      const response = await excelFetch(`/api/final-pick/${flow}`, {method: 'POST', headers: await buildAuthHeaders(), body: data});
      if (!response.ok) {const body = await response.json(); throw new Error(body.detail || 'Final pick generation failed');}
      if (finalDownload) URL.revokeObjectURL(finalDownload);
      const finalFile = new File([await response.blob()], 'SGL_final_pick.xlsx');
      const url = URL.createObjectURL(finalFile);
      setFinalDownload(url);setFinalWorkbook(finalFile); setStep(4);
      setFeedback(isSalesOrder ? 'Final workbook created. Summary, QR codes and stickers are ready to download.' : 'Final workbook created. Summary and QR codes are ready to download.');
      triggerBrowserDownload(url, 'SGL_final_pick.xlsx');
      await rememberOutput(outboundFile, finalFile);
    } catch (err) {setError(err instanceof Error ? err.message : String(err));}
    finally {setBusy(false);}
  }



  async function runValidation(nextDecisions: Record<string, ResolutionDecision>, currentHashes?: Result['file_hashes'], sequenceEdits=routeSequences) {
    if (!request || !inventory) return false;
    setBusy(true); setError(''); setFeedback('');
    setProcessingMessage(isSalesOrder ? 'Reading the request and inventory, expanding AC components and checking stock choices.' : 'Reading request serials and checking matching inventory, pallets and quantities.');
    try {
      {
        const data = new FormData();
        data.append('request', request);
        data.append('inventory', inventory);
        if (!isSalesOrder && requestColumns) data.append('column_mapping',JSON.stringify(requestColumns));
        if (flow === 'barcode') appendBarcodeOptions(data,nextDecisions);
        if (isMonthEnd) {data.append('month_end_template',monthEndTemplate);data.append('month_end_request_section',firstRequestTable?'first':'all');data.append('month_end_workflow','true');data.append('month_end_job_id',jobId.trim());data.append('month_end_route',route.trim());data.append('load_date',loadDate);data.append('confirm_leading_zeros',String(confirmLeadingZeros));data.append('serial_exclusions',JSON.stringify(Object.fromEntries(Object.entries(nextDecisions).filter(([,v])=>v.action==='exclude').map(([k,v])=>[k,v.reason]))));}
        if (isSalesOrder) {
          if (itemMaster) data.append('item_master', itemMaster);
          if (loadDate) data.append('load_date', loadDate);
          const resolutionObj = buildResolutionObject(nextDecisions, currentHashes, sequenceEdits);
          if (resolutionObj) data.append('resolutions', JSON.stringify(resolutionObj));
        }
        const response = await excelFetch(`/api/validate/${flow}`, {
          method: 'POST',
          headers: await buildAuthHeaders(),
          body: data,
        });
        const body = await response.json();
        if (!response.ok) throw new Error(typeof body.detail === 'string' ? body.detail : 'Check the selected files.');
        setResult(body);setRouteSequences(sequenceEdits);
        setDecisions(nextDecisions);
      }
      return true;
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Could not validate files.');
      return false;
    } finally { setBusy(false); }
  }

  async function validate(event: React.FormEvent) {
    event.preventDefault();
    if (mappingPending || (mappingLookup?.file===request && mappingLookup?.conflict && !requestColumns)) return;
    if (await runValidation({})) setStep(1);
  }

  async function applySelectTuple(rowKey: string, tupleKey: string) {
    const reason = (draftReasons[rowKey] || '').trim() || 'Operator selected inventory attribute tuple';
    const next: Record<string, ResolutionDecision> = {
      ...decisions,
      [rowKey]: {action: 'select_tuple', tuple_key: tupleKey, reason, stock_category: decisions[rowKey]?.stock_category},
    };
    await runValidation(next, result?.file_hashes);
  }

  async function applyExcludeRow(rowKey: string) {
    const reason = (draftReasons[rowKey] || '').trim();
    if (!reason) {
      setError('Enter an exclusion reason before excluding a request row.');
      return;
    }
    const next: Record<string, ResolutionDecision> = {
      ...decisions,
      [rowKey]: {action: 'exclude', reason, stock_category: decisions[rowKey]?.stock_category},
    };
    await runValidation(next, result?.file_hashes);
  }

  async function excludeMissingSerials() {
    const reason=bulkExclusionReason.trim();
    if (!reason || !result) return;
    const next={...decisions};
    for (const row of result.rows) if (row.status==='not_found' && row.row_key) next[row.row_key]={action:'exclude',reason};
    await runValidation(next,result.file_hashes);
  }

  async function clearRowDecision(rowKey: string) {
    const next = {...decisions};
    delete next[rowKey];
    await runValidation(next, result?.file_hashes);
  }

  function triggerBrowserDownload(url: string, filename: string, revokeBlob = false) {
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    link.click();
    if (revokeBlob) {
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    }
  }

  async function exportWorkbook(event: React.FormEvent) {
    event.preventDefault();
    if (!request || !inventory) return;
    setBusy(true); setError('');
    setProcessingMessage('Checking selected stock and creating the HighJump workbook.');
    try {
      {
        const data = new FormData();
        data.append('request', request);
        data.append('inventory', inventory);
        if (!isSalesOrder && requestColumns) data.append('column_mapping',JSON.stringify(requestColumns));
        if (flow === 'barcode') appendBarcodeOptions(data,decisions);
        if (isMonthEnd) {data.append('month_end_template',monthEndTemplate);data.append('month_end_request_section',firstRequestTable?'first':'all');data.append('month_end_workflow','true');data.append('month_end_job_id',jobId.trim());data.append('month_end_route',route.trim());data.append('load_date',loadDate);data.append('confirm_leading_zeros',String(confirmLeadingZeros));data.append('serial_exclusions',JSON.stringify(Object.fromEntries(Object.entries(decisions).filter(([,v])=>v.action==='exclude').map(([k,v])=>[k,v.reason]))));}
        if (isSalesOrder) {
          if (itemMaster) data.append('item_master', itemMaster);
          if (loadDate) data.append('load_date', loadDate);
          if (effectiveRoute) data.append('route', effectiveRoute);
          if (effectiveJobId) data.append('job_id', effectiveJobId);
          const resolutionObj = buildResolutionObject(decisions, result?.file_hashes);
          if (resolutionObj) data.append('resolutions', JSON.stringify(resolutionObj));
        }
        data.append('delivery_date', deliveryDate);
        data.append('arrival_date', arrivalDate);
        data.append('week', week);
        data.append('pick_label', pickLabel);
        const response = await excelFetch(`/api/export/${flow}`, {
          method: 'POST',
          headers: await buildAuthHeaders(),
          body: data,
        });
        if (!response.ok) {
          const body = await response.json();
          throw new Error(typeof body.detail === 'string' ? body.detail : 'Check the export fields.');
        }
        const blob = await response.blob();
        if (hasFinalPick) {
          const file=new File([blob], `SGL_${flow}_outbound.xlsx`);
          replaceOutbound(file);
          await rememberOutput(file);
        }
        setFeedback('Outbound workbook created and retained. Upload it to HighJump and release the load in Körber before importing allocation.');
        const url = URL.createObjectURL(blob);
        triggerBrowserDownload(url, `SGL_${flow}_outbound.xlsx`, true);
      }
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Export failed.');
    } finally { setBusy(false); }
  }

  function appendBarcodeOptions(data:FormData,rowDecisions:Record<string,ResolutionDecision>){
    data.append('exclude_missing_inventory','true');
    data.append('barcode_workflow','true');data.append('review_metadata','true');
    data.append('barcode_load_id',customLoadId.trim());data.append('barcode_job_id',jobId.trim());
    data.append('barcode_route',route.trim());data.append('barcode_load_date',loadDate);data.append('barcode_route_sequence',outletSequence);
    data.append('barcode_outlet',destination==='NO-OUTLET'?'none':'request');data.append('confirm_leading_zeros',String(confirmLeadingZeros));
    data.append('serial_exclusions',JSON.stringify(Object.fromEntries(Object.entries(rowDecisions).filter(([,v])=>v.action==='exclude').map(([k,v])=>[k,v.reason]))));
  }

  async function downloadReviewReport(missingOnly=false) {
    if (!request || !inventory || (!isSalesOrder && !(flow==='barcode' && missingOnly))) return;
    setBusy(true); setError('');
    setProcessingMessage('Preparing the item review report.');
    try {
      {
        const data = new FormData();
        data.append('request', request);
        data.append('inventory', inventory);
        if (itemMaster) data.append('item_master', itemMaster);
        if (loadDate) data.append('load_date', loadDate);
        const resolutionObj = buildResolutionObject(decisions, result?.file_hashes);
        if (resolutionObj) data.append('resolutions', JSON.stringify(resolutionObj));
        if (missingOnly) {data.append('review_kind','missing_inventory');data.append('job_id',effectiveJobId);}
        if (flow === 'barcode') {
          appendBarcodeOptions(data,decisions);
          if (requestColumns) data.append('column_mapping',JSON.stringify(requestColumns));
        }
        const response = await excelFetch(`/api/review-report/${flow}`, {
          method: 'POST',
          headers: await buildAuthHeaders(),
          body: data,
        });
        if (!response.ok) {
          const body = await response.json();
          throw new Error(typeof body.detail === 'string' ? body.detail : 'Could not build review report.');
        }
        const url = URL.createObjectURL(await response.blob());
        triggerBrowserDownload(url, missingOnly?'SGL_not_record.xlsx':'SGL_sales_order_review_report.xlsx', true);
      }
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Review report download failed.');
    } finally { setBusy(false); }
  }

  async function downloadIssuesReport(){
    setBusy(true);setError('');
    try{
      const data=new FormData();data.append('issues',JSON.stringify(collectIssues(step===3?[]:result?.rows,step===3?alignment?.issues:[])));
      const response=await excelFetch('/api/issues-report',{method:'POST',body:data});
      if(!response.ok)throw Error('Could not create the issues report.');
      triggerBrowserDownload(URL.createObjectURL(await response.blob()),`SGL_${flow}_issues.xlsx`,true);
    }catch(e){setError(e instanceof Error?e.message:String(e));}finally{setBusy(false);}
  }

  if (healthLoaded && !sessionHeaders && health.local_unauthenticated_allowed === false) {
    return <main><h1>Sign in required</h1><p>Refresh this page and sign in to continue.</p></main>;
  }

  const query = search.trim().toLowerCase();
  const allRows = result?.rows || [];
  const activeRows = allRows.filter(row =>
    row.status !== 'excluded' &&
    matchesReviewFilter(row,reviewFilter) && (!issuesOnly || needsAttention(row)) &&
    [row.serial, row.item, row.outlet || '', row.source_workbook || '', ...row.candidates.map(candidate => candidate.pallet)].some(value => value.toLowerCase().includes(query))
  );
  const excludedRows = allRows.filter(row => row.status === 'excluded');
  const allocationSelection=alignment?.rows?.find(row=>JSON.stringify([row.load_id,row.item])===selectedAllocation)||alignment?.rows?.find(row=>row.ordered!==row.allocated)||alignment?.rows?.[0];
  const filteredReviewRows=allRows.filter(row=>(reviewFilter==='all'||matchesReviewFilter(row,reviewFilter))&&`${row.serial} ${row.item} ${row.outlet} ${row.load_id} ${row.candidates.map(candidate=>candidate.pallet).join(' ')}`.toLowerCase().includes(query));
  const loadCount=new Set(allRows.filter(r=>r.status!=='excluded').map(r=>r.load_id|| (isSalesOrder?r.serial:'' )).filter(Boolean)).size;

  async function startNewJob(next:string) {
    setProcessingMessage('Saving the current job before starting another.');
    setBusy(true);
    try{
    await workspace.flush();
    if(finalDownload)URL.revokeObjectURL(finalDownload);
    restoredRequestRef.current=undefined;restoredOutboundRef.current=undefined;
    setDraftId(crypto.randomUUID());setFlow(next);setOperationsOpen(false);administration?.close();
    setRequest(undefined);setInventory(undefined);setItemMaster(undefined);setOutboundFile(undefined);setAllocationFile(undefined);
    setMonthEndTemplate('legacy');setFirstRequestTable(false);setBulkExclusionReason('');setInventorySavedAt('');
    setPickLabel(next==='month_end'?'MONTH END':'ROUTE PICK');setConfirmLeadingZeros(false);setCustomLoad(false);setCustomLoadId('');setDestination('');setOutletSequence('');
    setJobId('');setRoute('');setTemplateRoute('');setLoadDate('');setDeliveryDate('');setArrivalDate('');setWeek('');setRequestColumns(undefined);setRouteSequences({});
    setCorrectedJob('');setCorrectedArrival('');setStickerSequence('');setRouteCode('');setMetadataConfirmed(false);setReportComplete(false);
    resetFilesAndResolutions();setSearch('');setIssuesOnly(false);setReviewFilter('all');setFeedback('New job started.');
    }finally{setBusy(false);}
  }
  function changeFlow(next:string){
    setNavigationOpen(false);
    if(next===flow){administration?.close();setOperationsOpen(false);return;}
    void startNewJob(next).catch(e=>setStorageNotice(e instanceof Error?e.message:'Could not save the current job.'));
  }
  async function resumeWorkspaceJob(id:string){
    setProcessingMessage('Opening the saved job and checking its files.');
    setRestoring(true);setBusy(true);
    try{
      await workspace.flush();
      const {draft,files}=await loadWorkspaceDraft<typeof workspaceState>(userLabel||'local',id);
      const state=draft.state,v=state?.settings;if(!v||!state.decisions||!state.routeSequences)throw Error('This saved job is incomplete. Use its original files.');
      if(state.result&&(!Array.isArray(state.result.rows)||!files.request||!files.inventory))throw Error('The saved review is incomplete. Use your original files.');
      restoredRequestRef.current=files.request;restoredColumnsRef.current=state.requestColumns;restoredOutboundRef.current=files.outbound;
      autoFields.current=state.autoDetectedValues||{};editedFields.current=new Set(state.autoEditedFields||[]);
      setDraftId(draft.id);setFlow(draft.flow);setRequest(files.request);setInventory(files.inventory);setItemMaster(files.master);setOutboundFile(files.outbound);setAllocationFile(files.allocation);
      setFinalWorkbook(files.final);setFinalDownload(files.final?URL.createObjectURL(files.final):'');
      setResult(state.result);setDecisions(state.decisions);setDraftReasons(state.draftReasons||{});setRouteSequences(state.routeSequences);setRequestColumns(state.requestColumns);setInventorySavedAt(state.inventorySavedAt||'');
      setSearch(state.search||'');setReviewFilter(state.reviewFilter||'all');setIssuesOnly(false);
      setJobId(v.jobId);setRoute(v.route);setTemplateRoute(v.templateRoute||'');setLoadDate(v.loadDate);setDeliveryDate(v.deliveryDate);setArrivalDate(v.arrivalDate);setWeek(v.week);setPickLabel(v.pickLabel);setStockCategory(v.stockCategory);
      setCustomLoad(v.customLoad);setCustomLoadId(v.customLoadId);setDestination(v.destination);setOutletSequence(v.outletSequence);setMonthEndTemplate(v.monthEndTemplate);setFirstRequestTable(v.firstRequestTable);setConfirmLeadingZeros(v.confirmLeadingZeros);
      setCorrectedJob(v.correctedJob);setCorrectedArrival(v.correctedArrival);setStickerSequence(v.stickerSequence);setRouteCode(v.routeCode);
      setDetailsConfirmed(false);setMetadataConfirmed(false);setReportComplete(false);setError('');setStorageNotice('');
      setStep(files.final&&draft.step===4?4:files.outbound&&draft.step>=3?3:state.result?Math.min(draft.step,2):0);
      setOperationsOpen(false);administration?.close();setFeedback('Saved job resumed. Review the dates and allocation confirmation before creating another output.');
    }finally{setRestoring(false);setBusy(false);}
  }
  async function applyWorkspaceTemplate(template:WorkspaceTemplate){
    setProcessingMessage('Checking the selected template against your request.');
    setBusy(true);
    try{
    let mapping:ColumnMapping|undefined;
    if(template.settings.columns){
      if(!request)throw Error('Add the request file first so its column names can be checked against this template.');
      const saved=template.settings.columns,p=await previewRequestColumns(request,saved.sheet,saved.header_row);
      if(!Object.keys(saved.columns).every(key=>p.headers.includes(key)))throw Error('This request has different columns. Match the columns before using this template.');
      mapping={...saved,file_hash:p.file_hash};
    }
    const v=template.settings;resetFilesAndResolutions();setRouteSequences({});setStockCategory(v.stockCategory);setMonthEndTemplate(v.monthEndTemplate);setPickLabel(v.pickLabel);if(v.route.trim())editedFields.current.add('route');setRoute(v.route);setTemplateRoute(v.route);setRequestColumns(mapping);
    setFeedback(`Template ${template.name} applied. Job IDs, dates and files were not copied.`);
    }finally{setBusy(false);}
  }

  async function openOperations(){
    setNavigationOpen(false);
    setBusy(true);setProcessingMessage('Saving your current work before opening the operations board.');
    try{await workspace.flush();administration?.close();setOperationsOpen(true);}catch(e){setStorageNotice(e instanceof Error?e.message:'Could not save the current workspace.');}finally{setBusy(false);}
  }
  async function continueOperation(id:string,nextStep:number){await resumeWorkspaceJob(id);setStep(nextStep);}

  const canExport = result
    ? (isSalesOrder || isMonthEnd || flow==='barcode'
      ? (result.unresolved === 0 && (result.included_ready || 0) > 0)
      : (result.ready === result.request_rows && result.request_rows > 0))
    : false;

  const completedSteps = [!!result, canExport, false, !!finalDownload, false];
  const stepNames = ['Add files', 'Check items', 'HighJump file', 'Add allocation', 'Final pick'];
  const navigationTitle=administration?.active?'User management':operationsOpen?'Operations board':flowTitles[flow];

  return <div className={`app-shell ${isSalesOrder?'sales-order-workspace':'serial-workspace'}`}>
    <header className="global-header">
      <div className="global-brand"><button ref={navigationToggle} type="button" className="navigation-toggle" aria-label={navigationOpen?'Close navigation':'Open navigation'} aria-expanded={navigationOpen} aria-controls="workspace-navigation" onClick={()=>setNavigationOpen(open=>!open)}>{navigationOpen?<X size={20}/>:<List size={20}/>}</button><img className="efl-header-logo" src="/efl-logo.png" alt="EFL"/>EFL Operations <span>SGL · {navigationTitle}</span></div>
      <div className="auth-status"><span>{new Intl.DateTimeFormat('en-GB',{day:'numeric',month:'short',year:'numeric',timeZone:'Asia/Colombo'}).format(new Date())}</span>{accountControls}</div>
    </header>
    <aside ref={motion.sidebar} onPointerMove={trackReflection} id="workspace-navigation" className={`sidebar ${navigationOpen?'navigation-open':''}`} aria-label="Workspace navigation">
    <div className="brand"><img className="efl-sidebar-logo" src="/efl-logo.png" alt="EFL"/><small>SGL · OPERATIONS WORKSPACE</small></div>
    <p className="nav-caption">OPERATIONS</p><nav aria-label="Operations"><button type="button" disabled={busy} aria-current={!administration?.active&&operationsOpen?'page':undefined} className={!administration?.active&&operationsOpen?'active':''} onClick={()=>openOperations()}><Database size={22} aria-hidden="true"/><span>Operations board</span></button></nav>
    <p className="nav-caption">PICK PREPARATION</p>
    <nav aria-label="Pick types">
      <button type="button" disabled={busy} aria-current={!administration?.active&&!operationsOpen&&flow==='sales_order'?'page':undefined} className={!administration?.active && !operationsOpen && flow === 'sales_order' ? 'active' : ''} onClick={() => changeFlow('sales_order')}><Stack size={22} aria-hidden="true"/><span>Sales Orders</span></button>
      <button type="button" disabled={busy} aria-current={!administration?.active&&!operationsOpen&&flow==='barcode'?'page':undefined} className={!administration?.active && !operationsOpen && flow === 'barcode' ? 'active' : ''} onClick={() => changeFlow('barcode')}><Barcode size={22} aria-hidden="true"/><span>Barcode Pick</span></button>
      <button type="button" disabled={busy} aria-current={!administration?.active&&!operationsOpen&&flow==='month_end'?'page':undefined} className={!administration?.active && !operationsOpen && flow === 'month_end' ? 'active' : ''} onClick={() => changeFlow('month_end')}><CalendarBlank size={22} aria-hidden="true"/><span>Month End Pick</span></button>
    </nav>
    {administration && <><p className="nav-caption admin-nav-caption">ADMINISTRATION</p><nav aria-label="Administration"><button type="button" disabled={busy} className={administration.active?'active':''} aria-label="User management" aria-current={administration.active?'page':undefined} onClick={()=>{setNavigationOpen(false);administration.open();}}><UsersThree size={22} aria-hidden="true"/><span>User management</span></button></nav></>}
    <div className="sidebar-note">
      <Database size={25} weight="duotone" aria-hidden="true"/><strong>Browser processing</strong>
      <p>Files stay in your browser.</p>
    </div>
    <i className="nav-marker" hidden aria-hidden="true"/>
  </aside><main ref={motion.content}>
    {administration?.active && administration.content}
    {operationsOpen&&!administration?.active&&csrf&&<SharedOperations owner={userLabel||"local"} url={sharedOperationsUrl} headers={{"X-CSRF-Token":csrf}} revision={workspace.revision}/>}
    {operationsOpen&&!administration?.active&&<OperationsBoard owner={userLabel||'local'} revision={workspace.revision+legacyRevision} busy={busy} currentFlow={flow as PickFlow} continueJob={continueOperation} newJob={next=>startNewJob(next)}/>}
    <div hidden={!!administration?.active||operationsOpen}>
    <section className="intro desk-intro">
      <div className="eyebrow">SGL · PICK PREPARATION</div>
      <h1>{flowTitles[flow]}</h1>
      <p>{isSalesOrder
        ? 'Prepare the order. Check the stock. Create a ready-to-pick file.'
        : 'Prepare, check and export your outbound order.'}</p>
    </section>
    <details ref={workspaceMenuRef} className="desk-workspace-menu"><summary>Saved work & files <small>{workspace.status}</small></summary>    <WorkspaceControls owner={userLabel||'local'} flow={flow as PickFlow} busy={busy} revision={workspace.revision+legacyRevision} currentId={draftId} saveStatus={workspace.status} settings={{stockCategory,monthEndTemplate,pickLabel,route:effectiveRoute||route,...(requestColumns?{columns:requestColumns}:{})}} resume={resumeWorkspaceJob} newJob={()=>startNewJob(flow)} applyTemplate={applyWorkspaceTemplate}/><JobHistory owner={userLabel || 'local'} revision={historyRevision} busy={busy} resume={openHistoryJob}/></details>
    <div className="job-strip"><span className="job-title">Order job <b>{effectiveJobId || 'New'}</b></span><span className="route-tag">{effectiveRoute || (sourceMetadata.route.values.length>1&&!sourceMetadata.route.needsInput?'Routes from request':'Route not assigned')}</span><span className="load-date-label">Load date <b>{loadDate ? new Intl.DateTimeFormat('en-GB',{day:'numeric',month:'short',year:'numeric',timeZone:'UTC'}).format(new Date(loadDate+'T00:00:00Z')) : 'Not set'}</b></span>{busy && <span className="status-pill">Processing…</span>}</div>
    <nav className="workflow" aria-label="Order preparation steps">
      {stepNames.slice(0, hasFinalPick ? 5 : 3).map((name, index) => <button type="button" key={name} disabled={busy || ((index === 1 || index === 2) && !result) || (index === 4 && !finalDownload)} className={step === index ? 'current' : completedSteps[index] ? 'completed' : ''} aria-current={step === index ? 'step' : undefined} onClick={() => setStep(index)}><span>{completedSteps[index] && step !== index
        ? <svg className="step-check" viewBox="0 0 20 20" width="18" height="18" role="img" aria-label="Completed"><path d="M3 10l5 5 9-10" pathLength="1" fill="none" stroke="currentColor" strokeWidth="2.3" strokeLinecap="round" strokeLinejoin="round"/></svg>
        : String(index + 1).padStart(2, '0')}</span><div className="step-copy"><b>{name}</b><small>{['Request & inventory','Resolve stock choices','Export for upload','Released load report',isSalesOrder ? 'QR codes & stickers' : 'Summary & QR codes'][index]}</small></div></button>)}
    </nav>

    {feedback && <WorkflowNotice title="Saved output" tone="success">{feedback}</WorkflowNotice>}
    {busy && <WorkflowNotice title="Processing your files">{processingMessage} Please keep this page open.</WorkflowNotice>}
    {storageNotice && <p role="status">{storageNotice}</p>}
    <form className="source-form" hidden={step !== 0} key={flow} onSubmit={validate}>
      <div className="section-heading"><div><div className="eyebrow">STEP 01 · PREPARE</div><h2>Prepare your source files</h2><p>Add the request, use the latest inventory and choose SGL or Online stock.</p></div><span className="file-badge">Excel files · XLSX / XLSM</span></div>
      {isSalesOrder && !browserProcessing && <AIFileAssist status={health.ai} identify={identifyFiles} apply={applyAIFiles}/>}
      <fieldset disabled={busy}>
        {!isSalesOrder && <label>Pick type<select value={flow} onChange={event => changeFlow(event.target.value)}>
          <option value="barcode">Barcode Pick</option>
          <option value="month_end">Month End Pick</option>
          <option value="sales_order">Sales Order Pick</option>
        </select></label>}
        <SourceFiles salesOrder={isSalesOrder} request={request} inventory={inventory} master={itemMaster} inventorySavedAt={inventorySavedAt}
          suggestManualLoad={!!request && manualLoadRequest===request} stockCategory={stockCategory} loadDate={loadDate} customLoad={customLoad} customLoadId={customLoadId} destination={destination} outletSequence={outletSequence}
          onRequest={file=>{setRequest(file);resetFilesAndResolutions();}} onInventory={chooseInventory}
          onMaster={file=>{setItemMaster(file);resetFilesAndResolutions();}}
          onStock={value=>{setStockCategory(value);resetFilesAndResolutions();}} onDate={value=>{manualField('loadDate',value);resetFilesAndResolutions();}}
          onCustom={value=>{setCustomLoad(value);resetFilesAndResolutions();}} onLoadId={value=>{manualField('customLoadId',value);resetFilesAndResolutions();}}
          onDestination={value=>{setDestination(value);resetFilesAndResolutions();}} onSequence={value=>{setOutletSequence(value);resetFilesAndResolutions();}}/>
        <FileChecks files={{request,inventory,item_master:itemMaster}} flow={flow} mapping={requestColumns} firstTable={firstRequestTable} onDetected={acceptDetected}/>
        {detectedOrder&&<DetectedOrder fields={detectedOrder}/>}
        {isMonthEnd && <div className="files desk-setup">
          <h3>Job setup</h3><label>Month End template<select aria-label="Month End template" value={monthEndTemplate} onChange={e=>{setMonthEndTemplate(e.target.value);resetFilesAndResolutions();}}><option value="legacy">4-letter location codes - Pallet</option><option value="company_5">5-letter location codes - CUST_PART</option></select><small>Use the template matching your approved HighJump workbook. Existing Load IDs are kept.</small></label>
          <label className="checkbox-label"><input type="checkbox" checked={firstRequestTable} onChange={e=>{setFirstRequestTable(e.target.checked);resetFilesAndResolutions();}}/>Use first request table only when a prepared workbook has another section below it</label>
          <label>Load date<input aria-label="Load date" type="date" value={loadDate} onChange={e=>{manualField('loadDate',e.target.value);resetFilesAndResolutions();}}/><small>For raw requests: location code from the selected template + YYMMDD + supplied route sequence. Prepared Load IDs are kept.</small></label>
          <label>Job ID<input value={jobId} onChange={e=>{manualField('jobId',e.target.value);resetFilesAndResolutions();}} placeholder="Required if missing from request"/></label>
          <label>Route<input value={route} onChange={e=>{manualField('route',e.target.value);resetFilesAndResolutions();}} placeholder="Keep request route, or enter a correction"/></label>
          <label className="checkbox-label"><input type="checkbox" checked={confirmLeadingZeros} onChange={e=>{setConfirmLeadingZeros(e.target.checked);resetFilesAndResolutions();}}/>Allow a unique leading-zero serial difference for the same item</label>
        </div>}
        {flow === 'barcode' && <div className="files desk-setup"><h3>Job setup</h3>
          <label>Load ID (override or missing from request)<input value={customLoadId} onChange={e=>{manualField('customLoadId',e.target.value);resetFilesAndResolutions();}} placeholder="e.g. SGL-261216-11"/><small>Keep blank to preserve Approved No. Customer Order number is not used as a Load ID.</small></label>
          <label>Job ID (if missing from request)<input value={jobId} onChange={e=>{manualField('jobId',e.target.value);resetFilesAndResolutions();}}/></label>
          <label>Route override<input value={route} onChange={e=>{manualField('route',e.target.value);resetFilesAndResolutions();}} placeholder="Keep route from request"/><small>Enter a correction only when confirmed by the company.</small></label>
          <label>Load date<input aria-label="Load date" type="date" value={loadDate} onChange={e=>{manualField('loadDate',e.target.value);resetFilesAndResolutions();}}/><small>For missing Load IDs: first 5 location letters + YYMMDD + route sequence. Explicit Load IDs take priority.</small></label>
          <label>Route sequence (if missing from request)<input value={outletSequence} onChange={e=>{setOutletSequence(e.target.value);resetFilesAndResolutions();}} placeholder="Positive whole number"/></label>
          <label className="checkbox-label"><input type="checkbox" checked={destination==='NO-OUTLET'} onChange={e=>{setDestination(e.target.checked?'NO-OUTLET':'');resetFilesAndResolutions();}}/>Use NO-OUTLET for this special Barcode job instead of the request location</label>
          <label className="checkbox-label"><input type="checkbox" checked={confirmLeadingZeros} onChange={e=>{setConfirmLeadingZeros(e.target.checked);resetFilesAndResolutions();}}/>I confirm leading zeros may be missing from request serials. Match only a unique inventory serial with the same item.</label>
        </div>}
        {mappingPending&&<p role="status">Checking saved request formats…</p>}
        {mappingLookup?.file===request && mappingLookup?.message&&<p role="status">{mappingLookup.message}</p>}
        {request && <><RequestColumns key={flow} file={request} serial={!isSalesOrder} available={isSalesOrder&&!!health.ai?.available} storageKey={mappingStorageKey} share={csrf?async (mapping,headers)=>{
          const response=await fetch(mappingUrl,{method:'POST',credentials:'include',headers:{'Content-Type':'application/json','X-CSRF-Token':csrf},body:JSON.stringify({flow,sheet:mapping.sheet,header_row:mapping.header_row,columns:mapping.columns,headers})});
          if(!response.ok)throw Error('Mapping saved on this browser. Team sharing failed.');
        }:undefined} preview={previewRequestColumns} suggest={suggestRequestColumns} apply={mapping=>{setRequestColumns(mapping);resetFilesAndResolutions();}}/>
        {requestColumns && <p className="automatic-note">Custom mapping active: {requestColumns.sheet}, header row {requestColumns.header_row}. <button className="text-button" type="button" onClick={()=>{setRequestColumns(undefined);resetFilesAndResolutions();}}>Use standard format instead</button></p>}</>}
        <div className="action-bar"><button type="button" className="btn-secondary" onClick={()=>void openOperations()}>Back to board</button><span>{!request || !inventory ? 'Add the customer request and inventory to continue' : isSalesOrder && !itemMaster ? 'Add your Item Master to complete setup' : `${isSalesOrder?3:2} files ready for checking`}</span><button disabled={!request || !inventory || (isSalesOrder && !itemMaster) || mappingPending || (mappingLookup?.file===request && mappingLookup?.conflict && !requestColumns)}>{busy ? 'Checking files…' : 'Check order'}</button></div>
      </fieldset>
    </form>

    {hasFinalPick && <section className="allocation-stage" hidden={step !== 3}>
      <div className="eyebrow">STEP 04</div>
      <h2>Add the allocation report</h2>
      <p>Upload the report downloaded after the load was released in Körber. Keep the original columns.</p>
      <form className="allocation-form" onSubmit={exportFinalPick}><fieldset disabled={busy} className="desk-allocation-grid">
        <AllocationFiles outbound={outboundFile} allocation={allocationFile} onOutbound={replaceOutbound} onAllocation={chooseAllocation} download={()=>{if(outboundFile)triggerBrowserDownload(URL.createObjectURL(outboundFile),outboundFile.name,true);}}/>
        {outboundFile && !outboundMetadata && <p role="status">Checking the saved order details…</p>}
        {outboundMetadata && <div className="allocation-block desk-allocation-confirm">{allocationSelection&&<><h3>Allocation details</h3><dl className="desk-facts"><div><dt>Load</dt><dd>{allocationSelection.load_id}</dd></div><div><dt>Item</dt><dd>{allocationSelection.item}</dd></div><div><dt>Ordered / allocated</dt><dd>{allocationSelection.ordered} / {allocationSelection.allocated}</dd></div></dl>{allocationSelection.sources?.length?<details><summary>Pick locations and HU details ({allocationSelection.sources.length})</summary>{allocationSelection.sources.map((source,i)=><p key={i}>{source.pick_id} · {source.hu||'No HU supplied'} · {source.location||'No location'} · Qty {source.qty}<small>{source.source}</small></p>)}</details>:<p>No matched allocation rows for this load/item.</p>}</>}<div className="allocation-block-heading"><span className="allocation-step-number">03</span><div><h3>Confirm order details</h3><p>Read from the outbound workbook. Correct only what needs changing.</p></div></div>
          <p>Workbook Job ID: <b>{outboundMetadata.job_ids.join(', ') || 'Missing'}</b> · Arrival date: <b>{outboundMetadata.arrival_dates.join(', ') || 'Missing'}</b></p>
          {outboundMetadata.warnings.map(w=><p className="review-warning" key={w}>{w}</p>)}
          {!outboundMetadata.needs_job_id && <p>Job ID is taken from the workbook. The filename is not used.</p>}
          <div className="files">{outboundMetadata.needs_job_id && <label>Job ID (missing or conflicting in workbook)<input required value={correctedJob} onChange={e=>{setCorrectedJob(e.target.value);setMetadataConfirmed(false);}} placeholder="Enter the correct Job ID"/></label>}
          <label>Correct arrival date (if needed)<input required={!outboundMetadata.arrival_dates.length} type="date" value={correctedArrival} onChange={e=>{setCorrectedArrival(e.target.value);setMetadataConfirmed(false);}}/></label>
          {isSalesOrder && outboundMetadata.needs_outlet_sequence && <label>Sticker outlet sequence<input required type="number" min="1" step="1" value={stickerSequence} onChange={e=>{setStickerSequence(e.target.value);setMetadataConfirmed(false);}}/><small>Required for NO-OUTLET orders. Do not use the Load ID suffix unless that is the correct outlet sequence.</small></label>}</div>
          <label className="checkbox-label"><input required type="checkbox" checked={metadataConfirmed} onChange={e=>setMetadataConfirmed(e.target.checked)}/>{outboundMetadata.needs_job_id?'I confirm the corrected Job ID and dates':'I confirm the dates, including any corrections above'}</label>
        </div>}
        {isSalesOrder && <details className="optional-settings"><summary>Optional sticker settings</summary><label>Fallback route code<input value={routeCode} placeholder="e.g. KAND" onChange={e => setRouteCode(e.target.value)}/><small>Only used if the saved order has no route.</small></label></details>}
        {alignmentBusy && <p role="status">Comparing allocation with the saved order…</p>}
        <FileChecks files={{allocation:allocationFile}} flow={flow} firstTable={false}/>
        {alignmentError && <p role="alert" className="review-warning">{alignmentError}<br/>Next step: check that the outbound belongs to this job and replace the allocation report with its original complete export.</p>}
        {alignment&&<details className="desk-allocation-issues"><summary>Issues report · {alignment.issues.length} entries</summary><IssuesPanel issues={collectIssues([],alignment.issues)} download={downloadIssuesReport} busy={busy}/></details>}
        {alignment && <div className="allocation-block desk-reconciliation"><div className="allocation-block-heading"><span className="allocation-step-number">04</span><h3>Allocation check {alignment.blocking ? `· ${alignment.blocking} issues to fix` : '· ready to review'}</h3></div>
          <p><b>{alignment.requested_units}</b> ordered units · <b>{alignment.allocated_units}</b> allocated units</p>
          {alignment.other_loads_ignored>0 && <p>{alignment.other_loads_ignored} other loads in the report are ignored.</p>}
          {!alignment.issues.some(i=>i.code!=='metadata') && <p>Item quantities match. No allocation differences found.</p>}
          {alignment.issues.filter(i=>i.code!=='metadata').map((issue,index)=><p className={`review-warning issue-${issue.level==='blocking'?'blocking':'warning'}`} key={index}><b>{issue.level==='blocking'?'Fix required':'Review'}:</b> {issue.message}<br/><small>{issue.source}</small></p>)}
          <small>{alignment.note}</small><div className="desk-table-scroll"><table className="desk-table"><thead><tr><th>Load ID</th><th>Item</th><th className="quantity-cell">Ordered</th><th className="quantity-cell">Allocated</th><th className="quantity-cell">Difference</th></tr></thead><tbody>{alignment.rows?.map((row,i)=><tr key={i} className={row.ordered!==row.allocated?'desk-difference':''}><td>{row.load_id}</td><td>{row.item}</td><td className="quantity-cell">{row.ordered}</td><td className="quantity-cell">{row.allocated}</td><td className="quantity-cell">{row.allocated-row.ordered}</td></tr>)}</tbody></table></div></div>}
        <div className="allocation-finish"><label className="checkbox-label"><input type="checkbox" required disabled={!allocationFile || !alignment || alignmentBusy} checked={reportComplete} onChange={e => setReportComplete(e.target.checked)}/>This allocation report is complete for the released job</label>
        <p className="automatic-note">{isSalesOrder ? 'Summary, QR codes and stickers are created together. Sticker numbering restarts for each load.' : 'Serial picks include Summary and QR codes.'}</p>
        <button disabled={!outboundFile || !allocationFile || !reportComplete || !outboundMetadata || !metadataConfirmed || !alignment || alignment.blocking>0 || alignmentBusy || (isSalesOrder && outboundMetadata.needs_outlet_sequence && !stickerSequence)}>{busy?'Creating final pick…':'Create final pick'}</button></div>
      </fieldset></form>
    </section>}
    {step===4&&finalDownload&&<section className="desk-final"><div className="section-heading"><div><div className="eyebrow">STEP 05 · COMPLETE</div><h2>Your final pick is ready</h2><p>Final workbook created and retained on this browser.</p></div></div><div className="desk-final-layout"><WorkbookView file={finalWorkbook}/><aside className="desk-inspector"><h3>Job details</h3><dl className="desk-facts"><div><dt>Job</dt><dd>{correctedJob||outboundMetadata?.job_ids.join(', ')||effectiveJobId||'Read workbook'}</dd></div><div><dt>Process</dt><dd>{flowTitles[flow]}</dd></div><div><dt>Arrival</dt><dd>{correctedArrival?formatOrderDate(correctedArrival):outboundMetadata?.arrival_dates.length?outboundMetadata.arrival_dates.map(formatOrderDate).join(', '):arrivalDate?formatOrderDate(arrivalDate):'Read workbook'}</dd></div></dl><p>{isSalesOrder?'Summary, QR codes and one route sticker for every allocated unit.':'Summary and QR codes. Serial picks do not include route stickers.'}</p><details className="desk-final-files"><summary>Current files</summary>{([['Customer request',request],['Inventory report',inventory],['Item Master',itemMaster],['HighJump file',outboundFile],['Allocation report',allocationFile],['Final pick',finalWorkbook]] as [string,File|undefined][]).filter(([,file])=>!!file).map(([label,file])=><button key={label} type="button" className="text-button" aria-label={`Download ${label}`} onClick={()=>{if(file)triggerBrowserDownload(URL.createObjectURL(file),file.name,true);}}><strong>{label}</strong><small>{file?.name}</small></button>)}</details><details><summary>Activity</summary><p>View the saved file changes and review history on Operations board.</p><button type="button" className="btn-secondary" onClick={()=>void openOperations()}>View saved job history</button></details><button type="button" onClick={()=>triggerBrowserDownload(finalDownload,'SGL_final_pick.xlsx')}>Download final pick Excel</button></aside></div><div className="desk-action-bar"><button type="button" className="btn-secondary" onClick={()=>setStep(3)}>Back to allocation</button><button type="button" className="btn-secondary" onClick={()=>void openOperations()}>Return to Operations board</button></div></section>}
    {error && <p role="alert" className="error">{error}</p>}

    {result && <section hidden={step !== 1 && step !== 2} className={step === 2 ? 'export-stage' : 'review-stage'} aria-live="polite">
      {step===2 && <WorkflowNotice title="Ready to prepare the upload">This creates an Excel file. HighJump upload and Körber load release are completed separately in those systems.</WorkflowNotice>}
      {step === 1 && <div className="section-heading"><div><h2>{excludedRows.length===result.request_rows&&result.request_rows>0?'No included items remain':result.unresolved ? `${result.unresolved} items need your attention` : 'Your order is ready'}</h2><p>{excludedRows.length===result.request_rows&&result.request_rows>0?'Restore at least one row and resolve its issues before exporting.':result.unresolved ? isSalesOrder ? 'Choose stock for the highlighted items, or leave an exclusion reason.' : 'Resolve serial and item issues, or enter an explicit exclusion reason.' : isSalesOrder ? 'Stock selections are ready. Change a selection below or continue to create the HighJump file.' : 'Serial checks passed. Continue to create the HighJump file.'}</p></div></div>}

      {step===1&&<div className="desk-review-tools"><label>Search serial, item or pallet<input aria-label="Search review items" type="search" value={search} onChange={e=>setSearch(e.target.value)} placeholder="Find item, serial or load…"/></label><details className="desk-issues-drawer"><summary>Issues report · {collectIssues(result.rows).length} entries</summary><IssuesPanel issues={collectIssues(result.rows)} download={downloadIssuesReport} busy={busy}/></details><button type="button" className="btn-secondary" disabled={busy||!collectIssues(result.rows).length} onClick={downloadIssuesReport}>Download Issues Excel</button></div>}
      {step===1 && result.rows.some(row=>isSalesOrder ? row.base_status==="not_found" : flow==="barcode" && row.missing_inventory) && <button type="button" className="btn-secondary" disabled={busy} onClick={()=>downloadReviewReport(true)}>Download not record Excel</button>}
      <nav className="review-filters" aria-label="Filter review items">{([['all','All items'],['attention','Needs attention'],['missing','Missing'],['duplicates','Duplicates'],['attributes','Attributes'],['excluded','Excluded'],['ready','Ready']] as [ReviewFilter,string][]).map(([filter,label])=><button type="button" key={filter} aria-pressed={reviewFilter===filter} onClick={()=>{setReviewFilter(filter);setIssuesOnly(false);}}>{label} ({result.rows.filter(row=>matchesReviewFilter(row,filter)).length})</button>)}</nav>
      <div className="totals">
        <p><b>{result.request_rows}</b> {isSalesOrder ? 'order lines' : 'Request rows'}</p>
        <p><b>{isSalesOrder ? (result.included_ready ?? result.matched) : result.ready}</b> {isSalesOrder ? 'ready' : 'Passed row checks'}</p>
        <p><b>{loadCount}</b> loads</p>
        {isSalesOrder && <p><b>{result.backordered || 0}</b> stock shortages</p>}
        <p><b>{result.unresolved ?? (result.request_rows - result.ready)}</b> {isSalesOrder ? `need review · ${result.excluded || 0} excluded` : `Need review · ${result.excluded || 0} excluded`}</p>
      </div>
      {isMonthEnd && result.request_scope?.section_row && <WorkflowNotice title="First request table selected">{result.request_scope.skipped} later records after row {result.request_scope.section_row} in {result.request_scope.sheet} are outside this import. They are not treated as serial requests. This selection is recorded in the output.</WorkflowNotice>}
      {!isSalesOrder&&step===1&&<SerialReview noIncluded={allRows.length>0&&excludedRows.length===allRows.length} excludedRows={excludedRows} rows={result.rows.filter(row=>matchesReviewFilter(row,reviewFilter)&&`${row.serial} ${row.item} ${row.load_id} ${row.candidates.map(c=>c.pallet).join(' ')}`.toLowerCase().includes(search.toLowerCase()))} busy={busy} bulkReason={bulkExclusionReason} onBulkReason={setBulkExclusionReason} excludeMissing={excludeMissingSerials} restore={clearRowDecision} exclude={async(key,reason)=>{await runValidation({...decisions,[key]:{action:'exclude',reason}},result.file_hashes);}}/>}
      {isSalesOrder && step===1 && <details className="desk-secondary"><summary>Load IDs and outlet sequences</summary><LoadPlan rows={result.rows} busy={busy} overrides={routeSequences} apply={next=>runValidation({},undefined,next)}/></details>}
      {isSalesOrder && step===1 && <OrderReview externalFilter aiAvailable={health.ai?.stock_suggestions_available} askAI={askAIStock} rows={filteredReviewRows} busy={busy} category={stockCategory} select={applySelectTuple} restore={clearRowDecision} exclude={async (key,reason)=>{await runValidation({...decisions,[key]:{action:'exclude',reason,stock_category:decisions[key]?.stock_category}},result.file_hashes);}} changeCategory={(key,category)=>runValidation({...decisions,[key]:{action:'',stock_category:category}},result.file_hashes)}/>}
      {step===1&&<div className="desk-review-footer"><p>{canExport?'Included rows are ready for the HighJump workbook.':excludedRows.length===allRows.length?'Restore an included row before exporting.':`${result.unresolved??(result.request_rows-result.ready)} items need attention before export.`}</p><button type="button" disabled={!canExport||busy} onClick={()=>setStep(2)}>Continue to HighJump file</button></div>}
      <form className="outbound-form" hidden={step !== 2} onSubmit={exportWorkbook}>
        <div className="export-check-summary" aria-label="Export quantities"><p><small>Requested rows</small><b>{result.request_rows}</b></p><p><small>Included rows</small><b>{result.request_rows-excludedRows.length}</b></p><p><small>Excluded rows</small><b>{excludedRows.length}</b></p><p><small>Loads</small><b>{loadCount}</b></p><p><small>Pick type</small><b>{flowTitles[flow]}</b></p><p><small>Template</small><b>{isMonthEnd?(monthEndTemplate==='company_5'?'5-letter CUST_PART':'4-letter Pallet'):isSalesOrder?(stockCategory==='auto'?'Auto by location':stockCategory):'Barcode serial pick'}</b></p></div>
        <div className="eyebrow">STEP 03</div>
        <h2>{isSalesOrder ? 'Ready for HighJump' : 'Outbound Excel'}</h2>
        <p>{isSalesOrder
          ? 'Confirm the order details, then download the file to upload to HighJump.'
          : 'Export rechecks serials and inventory. Only validated, included rows are exported; excluded rows are listed with their reasons.'}</p>
        <fieldset disabled={busy} className="desk-export-grid"><div className="files desk-export-fields">
          <label>Delivery date<input required type="date" value={deliveryDate} onChange={e => {
            const value = e.target.value; manualField('deliveryDate',value);
            manualField('week',isoWeekFromDate(value));
          }}/></label>
          <label>Arrival date<input required type="date" value={arrivalDate} onChange={e => manualField('arrivalDate',e.target.value)}/></label>
          <label>Week number<input required type="number" min="1" max="53" step="1" value={week} onChange={e => manualField('week',e.target.value)}/><small>{!deliveryDate?'Choose a delivery date to calculate the week.':week && week!==isoWeekFromDate(deliveryDate)?'Manually adjusted. Changing the delivery date recalculates the week.':'Calculated from delivery date (ISO week). You can change it if needed.'}</small></label>
          <label>Pick label{isSalesOrder ? <select value={pickLabel} onChange={e => setPickLabel(e.target.value)}>{['ROUTE PICK','COLOMBO URGENT','ONLINE ORDER','URGENT ORDERS','CUSTOMER PICK UP','SOLAR DELIVERY','SPECIAL ORDER','MONTH END'].map(label => <option key={label}>{label}</option>)}</select> : <input required maxLength={100} value={pickLabel} onChange={e => setPickLabel(e.target.value)}/>}</label>
          {isSalesOrder && <>
            <label>Route<input required={sourceMetadata.route.needsInput} maxLength={100} placeholder={sourceMetadata.route.needsInput?'Enter the route':'Keep routes from request'} value={effectiveRoute} onChange={e => manualField('route',e.target.value)}/><small>{sourceMetadata.route.needsInput?'Some rows have no route, or the same load has conflicting routes. Enter the correct route.':route?'Your entered route will be used.':`Read from request: ${sourceMetadata.route.values.join(', ')}. No need to type it again.`}</small></label>
            <label>Job ID<input required={sourceMetadata.job.needsInput} maxLength={100} placeholder="Enter the Job ID" value={effectiveJobId} onChange={e => manualField('jobId',e.target.value)}/><small>{sourceMetadata.job.needsInput?'Job ID is missing or conflicting inside the request. Enter the correct value.':jobId?'Your entered Job ID will be used.':'Read from the request workbook. The filename is not used.'}</small></label>
          </>}
        </div>
        <aside className="desk-export-summary"><h3>Export summary</h3><p>{flowTitles[flow]}</p><dl className="desk-facts"><div><dt>Included rows</dt><dd>{result.request_rows-excludedRows.length}</dd></div><div><dt>Excluded rows</dt><dd>{excludedRows.length}</dd></div><div><dt>Loads</dt><dd>{loadCount}</dd></div></dl><div className="desk-table-scroll"><table className="desk-table"><thead><tr><th>Load ID</th><th>Included rows</th></tr></thead><tbody>{[...new Set(result.rows.filter(r=>r.status!=='excluded').map(r=>r.load_id).filter(Boolean))].map(load=><tr key={load}><td>{load}</td><td>{result.rows.filter(r=>r.status!=='excluded'&&r.load_id===load).length}</td></tr>)}</tbody></table></div><p>Creates the workbook for upload. HighJump upload and Körber release are completed separately.</p></aside>
        {<div className="catalogue-setup"><h3>Check before exporting</h3><p>Job ID: <b>{effectiveJobId || 'Not set'}</b> · Route: <b>{effectiveRoute || (sourceMetadata.route.needsInput?'Not set':sourceMetadata.route.values.join(', '))}</b></p><p>Delivery: <b>{deliveryDate || 'Not set'}</b> · Arrival: <b>{arrivalDate || 'Not set'}</b> · Week: <b>{week || 'Not set'}</b></p>
          {arrivalDate && Math.abs(Date.now()-Date.parse(arrivalDate))/86400000>366 && <p className="review-warning">Arrival date is more than a year from today. Check that this is not an old template value.</p>}
          {result.rows.some(r=>r.job_id && jobId && r.job_id!==jobId) && <p className="review-warning">The Job ID entered here differs from the request. Your entered value will be used.</p>}
          <label className="checkbox-label"><input required type="checkbox" checked={detailsConfirmed} onChange={e=>setDetailsConfirmed(e.target.checked)}/>I confirm the Job ID, route and dates for this order</label></div>}
        <div className="export-buttons"><button type="button" className="btn-secondary" onClick={()=>setStep(1)}>Back to review</button>
          <button type="submit" disabled={!canExport || !detailsConfirmed}>{busy ? 'Processing…' : 'Download HighJump Excel'}</button>
          {hasFinalPick && outboundFile && <button type="button" className="btn-secondary" onClick={() => setStep(3)}>Load released? Add allocation</button>}
          {isSalesOrder && (
            <button type="button" className="btn-secondary" disabled={busy} onClick={()=>downloadReviewReport()}>
              Download review report
            </button>
          )}
        </div>
        </fieldset>
      </form>
    </section>}
    <footer>Customer request → HighJump file → Allocation → Final pick</footer>
    </div>
  </main></div>;
}

function RootApp() {
  return <NativeAuth apiBase={API_BASE_URL}>{(user, csrf, controls, administration) =>
    <PickWorkspace key={user.id} getToken={async () => null} clerkEnabled={false}
      userLabel={`Operator: ${user.id}`} sessionHeaders={{'X-CSRF-Token':csrf}}
      accountControls={controls} administration={administration}/>
  }</NativeAuth>;
}
createRoot(document.getElementById('root')!).render(<RootApp/>);
