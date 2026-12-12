import React, { useEffect, useState, useRef } from 'react';
import { createRoot } from 'react-dom/client';
import {NativeAuth, type AdminSection} from './NativeAuth';
import {isoWeekFromDate} from './dateUtils';
import {requestMetadata} from './requestMetadata';
import {BrowserExcel} from './browserExcel';
import './style.css';
import './amber.css';
import './glass.css';
import './violet.css';
import {readSaved, writeSaved, saveJobHistory, type JobHistoryEntry} from './jobStorage';
import {JobHistory} from './JobHistory';
import {OrderReview} from './OrderReview';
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
  ready?: boolean;
  actionable_reason?: string;
  issues: string[];
  qty?: string;
  qty_int?: number;
  uom?: string;
  outlet?: string;
  route?: string;
  route_seq?: string;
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
  r2_configured?: boolean;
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
  const [step, setStep] = useState(0);
  const [finalDownload, setFinalDownload] = useState('');
  const [health, setHealth] = useState<HealthStatus>({});
  const [healthLoaded, setHealthLoaded] = useState(false);
  const [processingMode,setProcessingMode]=useState<'browser'|'server'>('browser');
  const browserEngine=useRef<BrowserExcel|null>(null);
  useEffect(()=>()=>{browserEngine.current?.dispose();browserEngine.current=null;},[]);
  const [storageMode, setStorageMode] = useState<'local' | 'r2'>('local');
  const [activeJobId, setActiveJobId] = useState('');
  const [request, setRequest] = useState<File>();
  const [requestColumns,setRequestColumns]=useState<ColumnMapping>();
  const [alignment,setAlignment]=useState<{blocking:number;requested_units:number;allocated_units:number;other_loads_ignored:number;note:string;issues:{level:string;code:string;message:string;source:string}[]}>();
  const [alignmentError,setAlignmentError]=useState('');
  const [alignmentBusy,setAlignmentBusy]=useState(false);
  const [inventory, setInventory] = useState<File>();
  const [itemMaster, setItemMaster] = useState<File>();
  const [loadDate, setLoadDate] = useState('');
  const [result, setResult] = useState<Result>();
  const [decisions, setDecisions] = useState<Record<string, ResolutionDecision>>({});
  const [draftReasons, setDraftReasons] = useState<Record<string, string>>({});
  const [error, setError] = useState('');
  const [feedback,setFeedback] = useState('');
  const [busy, setBusy] = useState(false);
  const [issuesOnly, setIssuesOnly] = useState(false);
  const [search, setSearch] = useState('');
  const [deliveryDate, setDeliveryDate] = useState('');
  const [arrivalDate, setArrivalDate] = useState(() => new Intl.DateTimeFormat('en-CA', {timeZone:'Asia/Colombo', year:'numeric', month:'2-digit', day:'2-digit'}).format(new Date()));
  const [week, setWeek] = useState('');
  const [pickLabel, setPickLabel] = useState('ROUTE PICK');
  const [route, setRoute] = useState('');
  const [jobId, setJobId] = useState('');
  const [stockCategory, setStockCategory] = useState('normal');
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
  const [savedReady, setSavedReady] = useState(false);
  const [storageNotice, setStorageNotice] = useState('');
  const [historyRevision, setHistoryRevision] = useState(0);
  const [inventorySavedAt, setInventorySavedAt] = useState('');
  const [processingMessage, setProcessingMessage] = useState('Checking your files.');

  useEffect(() => {
    readSaved<{outbound?: File; master?: File; inventory?: File; inventorySavedAt?:string; jobId?: string; route?: string}>(`sales-order:${userLabel || 'local'}`).then(saved => {
      if (saved?.master) setItemMaster(saved.master);
      if (saved?.inventory) setInventory(saved.inventory);
      if (saved?.inventorySavedAt) setInventorySavedAt(saved.inventorySavedAt);
      if (saved?.outbound) {setOutboundFile(saved.outbound); setStep(3);}
      if (saved?.jobId) setJobId(saved.jobId);
      if (saved?.route) setRoute(saved.route);
    }).catch(() => setStorageNotice('Browser storage is unavailable. Keep your downloaded outbound file.')).finally(() => setSavedReady(true));
  }, []);

  useEffect(() => {
    if (!savedReady || flow !== 'sales_order') return;
    writeSaved(`sales-order:${userLabel || 'local'}`, {outbound: outboundFile, master: itemMaster, inventory, inventorySavedAt, jobId, route}).catch(() => setStorageNotice('Could not save files on this browser. Keep the originals and your downloaded outbound file.'));
  }, [savedReady, outboundFile, itemMaster, inventory, inventorySavedAt, jobId, route, flow]);

  const isSalesOrder = flow === 'sales_order';
  const useR2 = storageMode === 'r2';
  const browserProcessing=CLOUD_MODE||(processingMode==='browser'&&!useR2);
  const sourceMetadata=requestMetadata(result?.rows || []);
  const effectiveJobId=jobId.trim() || sourceMetadata.job.value;
  const effectiveRoute=route.trim() || sourceMetadata.route.value;
  useEffect(()=>{setRequestColumns(undefined);setJobId('');setRoute('');},[request]);
  useEffect(()=>{
    let active=true;setAlignment(undefined);setAlignmentError('');setAlignmentBusy(false);
    if(outboundFile && allocationFile){
      setAlignmentBusy(true);const data=new FormData();data.append('outbound',outboundFile);data.append('allocation',allocationFile);
      buildAuthHeaders().then(headers=>excelFetch('/api/allocation-review',{method:'POST',headers,body:data})).then(async response=>{
        const body=await response.json();if(!response.ok)throw new Error(typeof body.detail==='string'?body.detail:'Cannot compare the allocation report.');if(active)setAlignment(body);
      }).catch(e=>{if(active)setAlignmentError(e.message || String(e));}).finally(()=>{if(active)setAlignmentBusy(false);});
    }
    return ()=>{active=false;};
  },[outboundFile,allocationFile,browserProcessing]);

  useEffect(()=>{
    let active=true;
    setOutboundMetadata(undefined);setMetadataConfirmed(false);setCorrectedJob('');setCorrectedArrival('');setStickerSequence('');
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
        if (body.r2_configured) {
          setStorageMode('r2');
        }
      })
      .catch(() => setHealthLoaded(true));
  }, []);

  async function excelFetch(path:string, init:RequestInit):Promise<Response> {
    if(!browserProcessing)return fetch(apiUrl(path),init);
    if(!(init.body instanceof FormData))throw new Error('Workbook processing requires file inputs.');
    if(!browserEngine.current)browserEngine.current=new BrowserExcel();
    return browserEngine.current.run(path,init.body,setProcessingMessage);
  }

  async function buildAuthHeaders(extra?: Record<string, string>): Promise<Record<string, string>> {
    const headers: Record<string, string> = {...(extra || {}), ...sessionHeaders};
    const token = await getToken();
    if (token) {
      headers['Authorization'] = `Bearer ${token}`;
    } else if (!sessionHeaders && (clerkEnabled || useR2 || !health.local_unauthenticated_allowed)) {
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
    setFinalDownload('');
    setStep(0);
    setResult(undefined);
    setActiveJobId('');
    setDecisions({});
    setDraftReasons({});
    setError('');
  }

  function replaceOutbound(file: File) {
    setOutboundFile(file);
    setAllocationFile(undefined);
    setReportComplete(false);
    setOutboundMetadata(undefined);
    setMetadataConfirmed(false);
    setAlignment(undefined);
    setAlignmentError('');
    if (finalDownload) URL.revokeObjectURL(finalDownload);
    setFinalDownload('');
    setError('');
  }

  function chooseInventory(file?:File) {
    setInventory(file);setInventorySavedAt(file?new Date().toISOString():'');resetFilesAndResolutions();
  }

  async function rememberOutput(outbound:File, final?:File) {
    try {
      await saveJobHistory(userLabel || 'local', {jobId: final ? correctedJob.trim() || outboundMetadata?.job_ids[0] || effectiveJobId : effectiveJobId, route: final ? '' : effectiveRoute},
        final ? {outbound, allocation:allocationFile, final} : {outbound, request, inventory, master:itemMaster});
      setHistoryRevision(v=>v+1);
    } catch {
      setStorageNotice('The output was created, but job history could not be saved. Browser storage may be full. Keep your downloaded files.');
    }
  }

  function openHistoryJob(job:JobHistoryEntry, outbound:File, final?:File) {
    resetFilesAndResolutions();setRequest(undefined);setJobId(job.jobId);setRoute(job.route);setLoadDate('');
    replaceOutbound(outbound);setFlow('sales_order');
    if(final){setFinalDownload(URL.createObjectURL(final));setStep(4);}else setStep(3);
    setFeedback(final?'Saved final pick opened.':'Saved HighJump file opened. Add its released allocation report to continue.');
  }

  function buildResolutionObject(nextDecisions: Record<string, ResolutionDecision>, currentHashes?: Result['file_hashes']) {
    const hashes = currentHashes || result?.file_hashes;
    return {file_hashes: hashes, decisions: nextDecisions, settings: {stock_category: stockCategory, stock_selection: 'highest_stock', component_mode: 'macro',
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
    setProcessingMessage('Reconciling allocation and creating Summary, QR codes and stickers.');
    try {
      const data = new FormData();
      data.append('outbound', outboundFile); data.append('allocation', allocationFile);
      data.append('route_code', routeCode); data.append('report_complete', String(reportComplete));
      data.append('outlet_sequence',stickerSequence);data.append('job_id_override',correctedJob.trim());
      if(correctedArrival)data.append('arrival_date_override',correctedArrival);
      const response = await excelFetch('/api/final-pick/sales_order', {method: 'POST', headers: await buildAuthHeaders(), body: data});
      if (!response.ok) {const body = await response.json(); throw new Error(body.detail || 'Final pick generation failed');}
      if (finalDownload) URL.revokeObjectURL(finalDownload);
      const finalFile = new File([await response.blob()], 'SGL_final_pick.xlsx');
      const url = URL.createObjectURL(finalFile);
      setFinalDownload(url); setStep(4);
      setFeedback('Final workbook created. Summary, QR codes and stickers are ready to download.');
      triggerBrowserDownload(url, 'SGL_final_pick.xlsx');
      await rememberOutput(outboundFile, finalFile);
    } catch (err) {setError(err instanceof Error ? err.message : String(err));}
    finally {setBusy(false);}
  }

  async function uploadFileToR2(r2JobId: string, role: 'request' | 'inventory' | 'item_master', file: File) {
    const contentType = file.type || XLSX_MIME;
    const presignResp = await fetch(apiUrl(`/api/jobs/${r2JobId}/upload-url`), {
      method: 'POST',
      headers: await buildAuthHeaders({'Content-Type': 'application/json'}),
      body: JSON.stringify({
        role,
        filename: file.name,
        content_length: file.size,
        content_type: contentType,
      }),
    });
    const presignBody = await presignResp.json();
    if (!presignResp.ok) {
      throw new Error(typeof presignBody.detail === 'string' ? presignBody.detail : `Could not get upload URL for ${role}.`);
    }
    const putResp = await fetch(presignBody.upload_url, {
      method: 'PUT',
      headers: presignBody.required_headers,
      body: file,
    });
    if (!putResp.ok) {
      throw new Error(`Direct R2 upload failed for ${file.name} (HTTP ${putResp.status}).`);
    }
  }

  async function runValidation(nextDecisions: Record<string, ResolutionDecision>, currentHashes?: Result['file_hashes']) {
    if (!request || !inventory) return false;
    setBusy(true); setError(''); setFeedback('');
    setProcessingMessage('Reading the request and inventory, expanding AC components and checking stock choices.');
    try {
      if (useR2) {
        let currentJob = activeJobId;
        if (!currentJob) {
          const createResp = await fetch(apiUrl('/api/jobs'), {
            method: 'POST',
            headers: await buildAuthHeaders({'Content-Type': 'application/json'}),
            body: JSON.stringify({flow}),
          });
          const createBody = await createResp.json();
          if (!createResp.ok) {
            throw new Error(typeof createBody.detail === 'string' ? createBody.detail : 'Could not create R2 job.');
          }
          currentJob = createBody.job_id;
          await uploadFileToR2(currentJob, 'request', request);
          await uploadFileToR2(currentJob, 'inventory', inventory);
          if (isSalesOrder && itemMaster) {
            await uploadFileToR2(currentJob, 'item_master', itemMaster);
          }
          setActiveJobId(currentJob);
        }
        const resolutionObj = isSalesOrder ? buildResolutionObject(nextDecisions, currentHashes) : undefined;
        const valResp = await fetch(apiUrl(`/api/jobs/${currentJob}/validate`), {
          method: 'POST',
          headers: await buildAuthHeaders({'Content-Type': 'application/json'}),
          body: JSON.stringify({
            load_date: (isSalesOrder && loadDate) ? loadDate : null,
            resolutions: resolutionObj || null,
          }),
        });
        const valBody = await valResp.json();
        if (!valResp.ok) {
          throw new Error(typeof valBody.detail === 'string' ? valBody.detail : 'R2 job validation failed.');
        }
        setResult(valBody);
        setDecisions(nextDecisions);
      } else {
        const data = new FormData();
        data.append('request', request);
        data.append('inventory', inventory);
        if (isSalesOrder) {
          if (itemMaster) data.append('item_master', itemMaster);
          if (loadDate) data.append('load_date', loadDate);
          const resolutionObj = buildResolutionObject(nextDecisions, currentHashes);
          if (resolutionObj) data.append('resolutions', JSON.stringify(resolutionObj));
        }
        const response = await excelFetch(`/api/validate/${flow}`, {
          method: 'POST',
          headers: await buildAuthHeaders(),
          body: data,
        });
        const body = await response.json();
        if (!response.ok) throw new Error(typeof body.detail === 'string' ? body.detail : 'Check the selected files.');
        setResult(body);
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
      if (useR2) {
        if (!activeJobId) throw new Error('Validate the R2 job before exporting.');
        const resolutionObj = isSalesOrder ? buildResolutionObject(decisions, result?.file_hashes) : undefined;
        const response = await fetch(apiUrl(`/api/jobs/${activeJobId}/export`), {
          method: 'POST',
          headers: await buildAuthHeaders({'Content-Type': 'application/json'}),
          body: JSON.stringify({
            delivery_date: deliveryDate,
            arrival_date: arrivalDate,
            week: Number(week),
            pick_label: pickLabel,
            load_date: (isSalesOrder && loadDate) ? loadDate : null,
            route: isSalesOrder ? effectiveRoute : '',
            job_id: isSalesOrder ? effectiveJobId : '',
            resolutions: resolutionObj || null,
          }),
        });
        const body = await response.json();
        if (!response.ok) {
          throw new Error(typeof body.detail === 'string' ? body.detail : 'R2 export failed.');
        }
        if (isSalesOrder) {
          const fileResponse = await fetch(body.download_url);
          if (!fileResponse.ok) throw new Error('Could not retain exported order. Download and upload the outbound file to continue.');
          const file = new File([await fileResponse.blob()], body.filename || 'SGL_sales_order_outbound.xlsx');
          replaceOutbound(file);
          setFeedback('HighJump workbook created and retained. Upload it to HighJump, release the load in Körber, then continue with the allocation report.');
          triggerBrowserDownload(URL.createObjectURL(file), file.name, true);
          await rememberOutput(file);
        } else triggerBrowserDownload(body.download_url, body.filename || `SGL_${flow}_outbound.xlsx`, false);
      } else {
        const data = new FormData();
        data.append('request', request);
        data.append('inventory', inventory);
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
        if (isSalesOrder) {
          const file=new File([blob], 'SGL_sales_order_outbound.xlsx');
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

  async function downloadReviewReport() {
    if (!request || !inventory || !isSalesOrder) return;
    setBusy(true); setError('');
    setProcessingMessage('Preparing the item review report.');
    try {
      if (useR2) {
        if (!activeJobId) throw new Error('Validate the R2 job before downloading the review report.');
        const resolutionObj = buildResolutionObject(decisions, result?.file_hashes);
        const response = await fetch(apiUrl(`/api/jobs/${activeJobId}/review-report`), {
          method: 'POST',
          headers: await buildAuthHeaders({'Content-Type': 'application/json'}),
          body: JSON.stringify({
            load_date: loadDate || null,
            resolutions: resolutionObj || null,
          }),
        });
        const body = await response.json();
        if (!response.ok) {
          throw new Error(typeof body.detail === 'string' ? body.detail : 'Could not build R2 review report.');
        }
        triggerBrowserDownload(body.download_url, body.filename || 'SGL_sales_order_review_report.xlsx', false);
      } else {
        const data = new FormData();
        data.append('request', request);
        data.append('inventory', inventory);
        if (itemMaster) data.append('item_master', itemMaster);
        if (loadDate) data.append('load_date', loadDate);
        const resolutionObj = buildResolutionObject(decisions, result?.file_hashes);
        if (resolutionObj) data.append('resolutions', JSON.stringify(resolutionObj));
        const response = await excelFetch('/api/review-report/sales_order', {
          method: 'POST',
          headers: await buildAuthHeaders(),
          body: data,
        });
        if (!response.ok) {
          const body = await response.json();
          throw new Error(typeof body.detail === 'string' ? body.detail : 'Could not build review report.');
        }
        const url = URL.createObjectURL(await response.blob());
        triggerBrowserDownload(url, 'SGL_sales_order_review_report.xlsx', true);
      }
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Review report download failed.');
    } finally { setBusy(false); }
  }

  if (healthLoaded && !sessionHeaders && health.local_unauthenticated_allowed === false) {
    return <main><h1>Sign in required</h1><p>Refresh this page and sign in to continue.</p></main>;
  }

  const query = search.trim().toLowerCase();
  const allRows = result?.rows || [];
  const activeRows = allRows.filter(row =>
    row.status !== 'excluded' &&
    (!issuesOnly || row.status !== 'matched' || row.issues.length > 0) &&
    [row.serial, row.item, row.outlet || '', row.source_workbook || '', ...row.candidates.map(candidate => candidate.pallet)].some(value => value.toLowerCase().includes(query))
  );
  const excludedRows = allRows.filter(row => row.status === 'excluded');

  function changeFlow(next: string) {
    if (finalDownload) URL.revokeObjectURL(finalDownload);
    setFinalDownload(''); setAllocationFile(undefined); setReportComplete(false);
    administration?.close();
    setFlow(next);
    setRequest(undefined);
    setInventory(undefined);
    setItemMaster(undefined);
    setLoadDate('');
    resetFilesAndResolutions();
    setSearch('');
    setIssuesOnly(false);
  }

  const canExport = result
    ? (isSalesOrder
      ? (result.unresolved === 0 && (result.included_ready || 0) > 0)
      : (result.ready === result.request_rows && result.request_rows > 0))
    : false;

  const stepNames = ['Add files', 'Check items', 'HighJump file', 'Add allocation', 'Final pick'];

  return <div className="app-shell">
    <header className="global-header">
      <div className="global-brand">SGL Operations <span>Order preparation workspace</span></div>
      <div className="auth-status"><span>{new Intl.DateTimeFormat('en-GB',{day:'numeric',month:'short',year:'numeric',timeZone:'Asia/Colombo'}).format(new Date())}</span>{accountControls}</div>
    </header>
    <aside className="sidebar">
    <div className="brand"><strong>SGL<span className="brand-dot">.</span></strong><small>OPERATIONS WORKSPACE</small></div>
    <p className="nav-caption">PICK PREPARATION</p>
    <nav aria-label="Pick types">
      <button disabled={busy} className={!administration?.active && flow === 'sales_order' ? 'active' : ''} onClick={() => changeFlow('sales_order')}>Sales Orders</button>
      <button disabled={busy} className={!administration?.active && flow === 'barcode' ? 'active' : ''} onClick={() => changeFlow('barcode')}>Barcode Pick</button>
      <button disabled={busy} className={!administration?.active && flow === 'month_end' ? 'active' : ''} onClick={() => changeFlow('month_end')}>Month End Pick</button>
    </nav>
    {administration && <><p className="nav-caption admin-nav-caption">ADMINISTRATION</p><nav aria-label="Administration"><button disabled={busy} className={administration.active?'active':''} aria-current={administration.active?'page':undefined} onClick={administration.open}>User management</button></nav></>}
    <div className="sidebar-note">
      <span className="connection-dot"/>{useR2 ? 'Cloud workspace' : browserProcessing?'Browser processing':'Local workspace'}
      <p>{useR2
        ? 'Your connected order workspace.'
        : browserProcessing?'Excel files are processed in this browser.':'Excel files are processed by the Python server.'}</p>
    </div>
  </aside><main>
    {administration?.active && administration.content}
    <div hidden={!!administration?.active}>
    <section className="intro" hidden={step!==0}>
      <div className="eyebrow">YOUR DAILY OPERATIONS, SIMPLIFIED</div>
      <h1>{flowTitles[flow]}</h1>
      <p>{isSalesOrder
        ? 'Prepare the order. Check the stock. Create a pick your team can use.'
        : 'Prepare, check and export your outbound order.'}</p>
    </section>
    <div className="job-strip"><span className="job-title">Order job <b>{effectiveJobId || 'New'}</b></span><span className="route-tag">{effectiveRoute || (sourceMetadata.route.values.length>1&&!sourceMetadata.route.needsInput?'Routes from request':'Route not assigned')}</span><span className="load-date-label">Load date <b>{loadDate || 'Not set'}</b></span>{busy && <span className="status-pill">Processing…</span>}</div>
    <nav className="workflow" aria-label="Order preparation steps">
      {stepNames.slice(0, isSalesOrder ? 5 : 3).map((name, index) => <button type="button" key={name} disabled={busy || ((index === 1 || index === 2) && !result) || (index === 4 && !finalDownload)} className={step === index ? 'current' : ((index === 0 && result) || (index === 1 && canExport) || (index === 3 && finalDownload)) ? 'completed' : ''} aria-current={step === index ? 'step' : undefined} onClick={() => setStep(index)}><span>{String(index + 1).padStart(2, '0')}</span><div className="step-copy"><b>{name}</b><small>{['Request & inventory','Resolve stock choices','Export for upload','Released load report','QR codes & stickers'][index]}</small></div></button>)}
    </nav>
    {isSalesOrder && <JobHistory owner={userLabel || 'local'} revision={historyRevision} busy={busy} resume={openHistoryJob}/>}
    {feedback && <WorkflowNotice title="Saved output" tone="success">{feedback}</WorkflowNotice>}
    {busy && <WorkflowNotice title="Processing your files">{processingMessage} Please keep this page open.</WorkflowNotice>}
    {!CLOUD_MODE && (health.r2_configured || clerkEnabled) && (
      <details className="cloud-bar"><summary>Storage settings</summary>
        <label>Storage workflow
          <select value={storageMode} onChange={e => {setStorageMode(e.target.value as 'local' | 'r2'); resetFilesAndResolutions();}}>
            <option value="r2">Company cloud storage</option>
            <option value="local">Process on this computer</option>
          </select>
        </label>
      </details>
    )}
    {!useR2 && !CLOUD_MODE && <details className="cloud-bar"><summary>Processing settings <span>{browserProcessing?'This browser':'Python server'}</span></summary><label>Process Excel files with<select disabled={busy} value={processingMode} onChange={e=>{browserEngine.current?.dispose();browserEngine.current=null;setProcessingMode(e.target.value as 'browser'|'server');resetFilesAndResolutions();}}><option value="browser">This browser</option><option value="server">Python server</option></select></label><p>{browserProcessing?'Request, inventory, allocation, QR codes and Excel exports are processed here. The Excel engine loads on first use.':'Workbook files are sent to your configured Python API for processing.'}</p></details>}
    {storageNotice && <p role="status">{storageNotice}</p>}
    <form className="source-form" hidden={step !== 0} key={flow} onSubmit={validate}>
      <div className="section-heading"><div><div className="eyebrow">STEP 01 · PREPARE</div><h2>Start with your customer request</h2><p>Add the request, use the latest inventory and choose SGL or Online stock.</p></div><span className="file-badge">Excel files · XLSX / XLSM</span></div>
      {isSalesOrder && <div className="setup-overview" aria-label="Order setup checklist"><div><span>01</span><section><b>Customer request</b><small>{request?'File selected for this order':'Add a new file for each order'}</small></section><em>{request?'Ready':'Required'}</em></div><div><span>02</span><section><b>Inventory report</b><small>{inventory?'Saved report available — check the date':'Latest export from Körber'}</small></section><em>{inventory?'Available':'Required'}</em></div><div><span>03</span><section><b>Item Master</b><small>{itemMaster?'Saved catalogue available':'Add once to identify AC components'}</small></section><em>{itemMaster?'Available':'Setup'}</em></div></div>}
      {isSalesOrder && !browserProcessing && <AIFileAssist status={health.ai} identify={identifyFiles} apply={applyAIFiles}/>}
      <fieldset disabled={busy}>
        {!isSalesOrder && <label>Pick type<select value={flow} onChange={event => changeFlow(event.target.value)}>
          <option value="barcode">Barcode Pick</option>
          <option value="month_end">Month End Pick</option>
          <option value="sales_order">Sales Order Pick</option>
        </select></label>}
        <div className="files">
          <label className={`upload-card ${request ? 'has-file' : ''}`}>Customer request<input required={!request} type="file" accept=".xlsx,.xlsm" onInput={event => {setRequest(event.currentTarget.files?.[0]); resetFilesAndResolutions();}}/>
            <FileStatus file={request}/>
            <small>{isSalesOrder
              ? 'Upload the original customer order Excel file.'
              : 'Original request or prepared request workbook'}</small>
          </label>
          <div className={`upload-card inventory-card ${inventory ? 'has-file' : ''}`}><label>{inventory ? 'Replace inventory report' : 'Inventory report'}<input key={inventory ? `${inventory.name}:${inventory.lastModified}` : 'no-inventory'} required={!inventory} type="file" accept=".xlsx,.xlsm" onInput={event => {const file=event.currentTarget.files?.[0];if(file)chooseInventory(file);}}/></label>
            <FileStatus file={inventory}/>
            <small>{isSalesOrder
              ? 'Saved on this browser for your next order. Replace it with the latest Körber report before checking stock.'
              : 'Serials are matched against Supplier Hu'}</small>
            {inventory && <><small>File modified: {new Date(inventory.lastModified).toLocaleString()}</small>{inventorySavedAt && <small>Saved here: {new Date(inventorySavedAt).toLocaleString()}</small>}
              <p className={Date.now()-inventory.lastModified>86400000?'review-warning':'inventory-freshness'}>{Date.now()-inventory.lastModified>86400000?'File modified over 24 hours ago. Check whether a newer Körber export is available.':'File modified within the last 24 hours. Confirm it is the latest Körber export.'}</p>
              <button type="button" className="text-button" onClick={()=>chooseInventory()}>Remove inventory report</button></>}
          </div>
          {isSalesOrder && <>
            <div className="stock-choice-group" role="group" aria-label="Stock source"><div><h3>Where should stock come from?</h3><p>You can change this for individual items during review.</p></div><div className="stock-choice-options">
              {[['normal','SGL Location','Normal stock'],['online','ONLINE Location','Online orders']].map(([value,title,description])=><label key={value} className={`stock-choice ${stockCategory===value?'is-selected':''}`}><input type="radio" name="stock-source" value={value} checked={stockCategory===value} onChange={()=>{setStockCategory(value);resetFilesAndResolutions();}}/><span><strong>{title}</strong><small>{description}</small></span></label>)}
            </div><details className="other-category"><summary>Need another stock category?</summary><button type="button" className="btn-secondary" onClick={()=>{setStockCategory('other');resetFilesAndResolutions();}}>{stockCategory==='other'?'Other category selected':'Choose from all inventory stock'}</button></details></div>
            <details className="catalogue-setup" open={!itemMaster}><summary>Item Master <span>{itemMaster ? 'Saved on this browser' : 'One-time setup required'}</span></summary>
              {itemMaster && <FileStatus file={itemMaster}/>}
              <p>Used to add AC components automatically. Parent quantities are copied to matching components.</p>
              <label>{itemMaster ? 'Replace Item Master' : 'Add Item Master'}<input required={!itemMaster} type="file" accept=".xlsx,.xlsm" onInput={event => {setItemMaster(event.currentTarget.files?.[0]); resetFilesAndResolutions();}}/></label>
              <small>You only need to replace this when the item catalogue changes.</small>
            </details>
            <label>Load date<input type="date" value={loadDate} onInput={event => {setLoadDate(event.currentTarget.value); resetFilesAndResolutions();}}/>
              <small>Used when creating new Load IDs. Existing Load IDs are kept.</small>
            </label>
            <details className="catalogue-setup"><summary>Special customer order / custom Load ID</summary>
              <label className="checkbox-label"><input type="checkbox" checked={customLoad} onChange={e=>{setCustomLoad(e.target.checked);resetFilesAndResolutions();}}/>Use one Load ID for every item in this request</label>
              {customLoad && <><label>Load ID<input required value={customLoadId} placeholder="e.g. SGL-261204-4" onChange={e=>{setCustomLoadId(e.target.value);resetFilesAndResolutions();}}/></label>
              <label>Destination / outlet<input required value={destination} placeholder="Outlet code, or NO-OUTLET" onChange={e=>{setDestination(e.target.value);resetFilesAndResolutions();}}/></label>
              <label>Sticker outlet sequence<input required type="number" min="1" step="1" value={outletSequence} placeholder="e.g. 1" onChange={e=>{setOutletSequence(e.target.value);resetFilesAndResolutions();}}/></label>
              <small>This applies to the entire request. Sales Order No and Picked Location remain available in item details.</small></>}
            </details>
          </>}
        </div>
        {isSalesOrder && request && <><RequestColumns file={request} available={!!health.ai?.available} storageKey={`sgl-column-mappings:${userLabel || 'local'}`} preview={previewRequestColumns} suggest={suggestRequestColumns} apply={mapping=>{setRequestColumns(mapping);resetFilesAndResolutions();}}/>
        {requestColumns && <p className="automatic-note">Custom mapping active: {requestColumns.sheet}, header row {requestColumns.header_row}. <button className="text-button" type="button" onClick={()=>{setRequestColumns(undefined);resetFilesAndResolutions();}}>Use standard format instead</button></p>}</>}
        <div className="action-bar"><span>{!request || !inventory ? 'Add the customer request and inventory to continue' : isSalesOrder && !itemMaster ? 'Add your Item Master to complete setup' : 'Files ready. Next, check the order items.'}</span><button disabled={!request || !inventory || (isSalesOrder && !itemMaster)}>{busy ? 'Checking files…' : 'Check order'}</button></div>
      </fieldset>
    </form>
    {isSalesOrder && <section hidden={step !== 3}>
      <div className="eyebrow">STEP 04</div>
      <h2>Add the allocation report</h2>
      <p>Upload the report downloaded after the load was released in Körber. Keep the original columns.</p>
      <form onSubmit={exportFinalPick}><fieldset disabled={busy}>
        {outboundFile && <div className="catalogue-setup"><h3>Retained outbound file</h3><FileStatus file={outboundFile}/><p>This file stays available on this browser until you replace it. Add the allocation report for this saved order below.</p><button type="button" className="btn-secondary" onClick={()=>triggerBrowserDownload(URL.createObjectURL(outboundFile),outboundFile.name,true)}>Download retained outbound</button></div>}
        <details open={!outboundFile}><summary>{outboundFile ? 'Replace outbound file' : 'Upload a saved outbound file'}</summary><label>Saved outbound Excel<input required={!outboundFile} type="file" accept=".xlsx" onChange={e => {const file=e.currentTarget.files?.[0];if(file)replaceOutbound(file);e.currentTarget.value='';}}/></label><small>{outboundFile?'The retained file is kept if you cancel. Choosing a replacement clears the previous allocation and final pick.':'Upload the HighJump outbound file to resume an existing order.'}</small></details>
        <label className={`upload-card ${allocationFile?'has-file':''}`}>Allocation report<input required={!allocationFile} type="file" accept=".xlsx" onInput={e => {setAllocationFile(e.currentTarget.files?.[0]); setReportComplete(false);}}/><FileStatus file={allocationFile}/><small>No manual column cleanup needed.</small></label>
        <details className="optional-settings"><summary>Optional sticker settings</summary><label>Fallback route code<input value={routeCode} placeholder="e.g. KAND" onChange={e => setRouteCode(e.target.value)}/><small>Only used if the saved order has no route.</small></label></details>
        {outboundFile && !outboundMetadata && <p role="status">Checking the saved order details…</p>}
        {outboundMetadata && <div className="catalogue-setup"><h3>Saved order details</h3>
          <p>Workbook Job ID: <b>{outboundMetadata.job_ids.join(', ') || 'Missing'}</b> · Arrival date: <b>{outboundMetadata.arrival_dates.join(', ') || 'Missing'}</b></p>
          {outboundMetadata.warnings.map(w=><p className="review-warning" key={w}>{w}</p>)}
          {!outboundMetadata.needs_job_id && <p>Job ID is taken from the workbook. The filename is not used.</p>}
          <div className="files">{outboundMetadata.needs_job_id && <label>Job ID (missing or conflicting in workbook)<input required value={correctedJob} onChange={e=>{setCorrectedJob(e.target.value);setMetadataConfirmed(false);}} placeholder="Enter the correct Job ID"/></label>}
          <label>Correct arrival date (if needed)<input required={!outboundMetadata.arrival_dates.length} type="date" value={correctedArrival} onChange={e=>{setCorrectedArrival(e.target.value);setMetadataConfirmed(false);}}/></label>
          {outboundMetadata.needs_outlet_sequence && <label>Sticker outlet sequence<input required type="number" min="1" step="1" value={stickerSequence} onChange={e=>{setStickerSequence(e.target.value);setMetadataConfirmed(false);}}/><small>Required for NO-OUTLET orders. Do not use the Load ID suffix unless that is the correct outlet sequence.</small></label>}</div>
          <label className="checkbox-label"><input required type="checkbox" checked={metadataConfirmed} onChange={e=>setMetadataConfirmed(e.target.checked)}/>{outboundMetadata.needs_job_id?'I confirm the corrected Job ID and dates':'I confirm the dates, including any corrections above'}</label>
        </div>}
        {alignmentBusy && <p role="status">Comparing allocation with the saved order…</p>}
        {alignmentError && <p role="alert" className="review-warning">{alignmentError}</p>}
        {alignment && <div className="catalogue-setup"><h3>Files check {alignment.blocking ? `· ${alignment.blocking} issues to fix` : '· ready to review'}</h3>
          <p><b>{alignment.requested_units}</b> ordered units · <b>{alignment.allocated_units}</b> allocated units</p>
          {alignment.other_loads_ignored>0 && <p>{alignment.other_loads_ignored} other loads in the report are ignored.</p>}
          {!alignment.issues.some(i=>i.code!=='metadata') && <p>Item quantities match. No allocation differences found.</p>}
          {alignment.issues.filter(i=>i.code!=='metadata').map((issue,index)=><p className="review-warning" key={index}><b>{issue.level==='blocking'?'Fix required':'Review'}:</b> {issue.message}<br/><small>{issue.source}</small></p>)}
          <small>{alignment.note}</small></div>}
        <label className="checkbox-label"><input type="checkbox" required checked={reportComplete} onChange={e => setReportComplete(e.target.checked)}/>This allocation report is complete for the released job</label>
        <p className="automatic-note">Summary, QR codes and stickers are created together. Sticker numbering restarts for each load.</p>
        <button disabled={!outboundFile || !allocationFile || !reportComplete || !outboundMetadata || !metadataConfirmed || !alignment || alignment.blocking>0 || alignmentBusy || (outboundMetadata.needs_outlet_sequence && !stickerSequence)}>{busy?'Creating final pick…':'Create final pick'}</button>
      </fieldset></form>
    </section>}
    {step === 4 && finalDownload && <section className="final-panel"><div className="eyebrow">STEP 05 · COMPLETE</div><h2>Your final pick is ready</h2><p>Your workbook includes the reconciled allocation, Summary with QR codes and route stickers.</p><div className="deliverables"><div><b>Summary</b><p>Order and allocated quantities, with actual pick locations.</p></div><div><b>QR codes</b><p>Item and Load ID codes, ready to scan.</p></div><div><b>Route stickers</b><p>One sticker for every allocated unit.</p></div></div><button type="button" onClick={() => triggerBrowserDownload(finalDownload, 'SGL_final_pick.xlsx')}>Download final pick Excel</button></section>}
    {error && <p role="alert" className="error">{error}</p>}
    {result && <section hidden={step !== 1 && step !== 2} className={step === 2 ? 'export-stage' : 'review-stage'} aria-live="polite">
      {step===2 && <WorkflowNotice title="Ready to prepare the upload">This creates an Excel file. HighJump upload and Körber load release are completed separately in those systems.</WorkflowNotice>}
      {step === 1 && <div className="section-heading"><div><h2>{result.unresolved ? `${result.unresolved} items need your attention` : 'Your order is ready'}</h2><p>{result.unresolved ? 'Choose stock for the highlighted items, or leave an exclusion reason.' : 'Stock selections are ready. Change a selection below or continue to create the HighJump file.'}</p></div><button type="button" disabled={!canExport || busy} onClick={() => setStep(2)}>Continue to HighJump file</button></div>}
      {isSalesOrder && step===1 && result.rows.some(row=>row.auto_selected) && <WorkflowNotice title="Stock selected automatically">{result.rows.filter(row=>row.auto_selected).length} items use the highest available stock in their selected category. You can change any selection below.</WorkflowNotice>}
      <div className="totals">
        <p><b>{result.request_rows}</b> {isSalesOrder ? 'order lines' : 'Request rows'}</p>
        <p><b>{isSalesOrder ? (result.included_ready ?? result.matched) : result.ready}</b> {isSalesOrder ? 'ready' : 'Passed row checks'}</p>
        {isSalesOrder && <p><b>{result.backordered || 0}</b> stock shortages</p>}
        <p><b>{isSalesOrder ? (result.unresolved ?? (result.request_rows - result.ready)) : (result.request_rows - result.ready)}</b> {isSalesOrder ? `need review · ${result.excluded || 0} excluded` : 'Need review'}</p>
      </div>
      {isSalesOrder && step===1 && <OrderReview aiAvailable={health.ai?.stock_suggestions_available} askAI={askAIStock} rows={result.rows} busy={busy} category={stockCategory} select={applySelectTuple} restore={clearRowDecision} exclude={async (key,reason)=>{await runValidation({...decisions,[key]:{action:'exclude',reason,stock_category:decisions[key]?.stock_category}},result.file_hashes);}} changeCategory={(key,category)=>runValidation({...decisions,[key]:{action:'',stock_category:category}},result.file_hashes)}/>}
      <div className={`legacy-review ${isSalesOrder?'sales-order-legacy':''}`}>
      <div className="source-summary">
        {activeJobId && <p><strong>R2 Job ID</strong> {activeJobId}</p>}
        <p><strong>Request</strong> {request?.name} {result.file_hashes?.request && <small>(SHA-256: {result.file_hashes.request.slice(0, 12)}…)</small>}</p>
        <p><strong>Inventory</strong> {inventory?.name} {result.file_hashes?.inventory && <small>(SHA-256: {result.file_hashes.inventory.slice(0, 12)}…)</small>}</p>
        {isSalesOrder && <p><strong>Item Master</strong> {itemMaster?.name || (result.item_master_rows ? `Embedded (${result.item_master_rows} items)` : 'Not supplied (default UOM NOS, no variant expansion)')}</p>}
        <p><strong>Report download dates</strong> {result.inventory_report_dates.join(' · ') || 'Not supplied in report'}</p>
      </div>
      <label className="filter"><input type="checkbox" checked={issuesOnly} onChange={event => setIssuesOnly(event.target.checked)}/> Show rows needing review</label>
      <label className="search">Search {isSalesOrder ? 'Load ID, outlet, item or stock' : 'serial, item or pallet'}<input type="search" value={search} onChange={event => setSearch(event.target.value)} placeholder="Search results"/></label>
      <p className="result-count">Showing {activeRows.length} active rows ({excludedRows.length} excluded) of {result.request_rows} total rows · {result.inventory_rows.toLocaleString()} inventory rows checked</p>
      <div className="table"><table><thead><tr>
        <th>Source (Workbook · Sheet · Row)</th>
        <th>{isSalesOrder ? 'Load ID / Outlet' : 'Serial'}</th>
        <th>{isSalesOrder ? 'Item / Qty / Row Type' : 'Item'}</th>
        <th>Validation Status &amp; Reason</th>
        <th>{isSalesOrder ? 'Inventory Tuples &amp; Operator Resolution' : 'Inventory details'}</th>
      </tr></thead><tbody>
        {activeRows.map((row, index) => {
          const rowKey = row.row_key || `${row.sheet}:${row.row}:${row.item}:${index}`;
          const isFlagged = row.status !== 'matched' || row.issues.length > 0;
          return <tr key={rowKey}>
            <td>
              {row.source_workbook ? `${row.source_workbook} · ` : ''}{row.sheet} · row {row.row}
            </td>
            <td>{isSalesOrder ? `${row.serial}${row.outlet ? ` (${row.outlet})` : ''}` : (row.serial || 'Empty')}</td>
            <td>
              <strong>{row.item}</strong>
              {isSalesOrder && row.qty ? ` · Qty ${row.qty} ${row.uom || 'NOS'}` : ''}
              {isSalesOrder && <div><small>
                {row.is_variant
                  ? `Generated variant (parent row ${row.parent_row} · ${row.variant_of})`
                  : 'Original request row'}
              </small></div>}
            </td>
            <td className={row.status === 'matched' ? 'ok' : 'review'}>
              <div><strong>{labels[row.status] || row.status}</strong></div>
              {row.actionable_reason && <div><small>{row.actionable_reason}</small></div>}
              {isSalesOrder && row.stock_before_line !== null && row.stock_before_line !== undefined && (
                <div><small>Shared tuple stock: {row.stock_before_line} before → {row.stock_after_line} after</small></div>
              )}
              {row.issues.map(issue => <div className="review" key={issue}>{issue}</div>)}
            </td>
            <td>
              {!isSalesOrder && <>
                {row.candidates.map(candidate => <div key={candidate.row}>{candidate.pallet} · row {candidate.row}</div>)}
                {row.suggestions.map(suggestion => <div key={suggestion.row}>Leading-zero difference: {suggestion.serial} · {suggestion.item} · row {suggestion.row}</div>)}
              </>}
              {isSalesOrder && <>
                <label>Line stock category<select disabled={busy} value={decisions[rowKey]?.stock_category || stockCategory} onChange={e => runValidation({...decisions, [rowKey]: {action: '', stock_category: e.target.value}}, result.file_hashes)}>
                  <option value="normal">Normal</option><option value="online">Online</option><option value="other">Other</option>
                </select></label>
                {row.candidates.map(candidate => {
                  const tKey = candidate.tuple_key || String(candidate.row);
                  const diffs = candidate.differing_attributes || [];
                  return <div key={tKey} className={`candidate-card ${candidate.selected ? 'selected-tuple' : ''}`}>
                    <div>
                      <strong>{candidate.eligible ? 'Selected category' : 'Other category / incomplete'}</strong>
                      {candidate.selected ? ' ✓ Selected' : ''} · Unalloc: <b>{candidate.unallocated_qty}</b> (Total avail: {candidate.total_available_qty})
                    </div>
                    <div><small>
                      Attrs: {candidate.attributes?.join(' | ')}
                    </small></div>
                    {diffs.length > 0 && <div><small className="review">
                      Differs on: {diffs.map(d => `${d.name}=${d.value}`).join(', ')}
                    </small></div>}
                    <div><small>Source rows ({candidate.source_row_count}): {formatRowRange(candidate.source_rows)}</small></div>
                    {candidate.eligible && (row.base_status === 'ambiguous_attributes' || row.candidates.filter(c => c.eligible && c.standard_catalog).length > 1) && (
                      <button type="button" className="btn-small" disabled={busy || candidate.selected}
                        onClick={() => applySelectTuple(rowKey, tKey)}>
                        {candidate.selected ? 'Tuple selected' : `Select tuple (${candidate.attributes?.[1]} · ${candidate.attributes?.[3]})`}
                      </button>
                    )}
                  </div>;
                })}
                {!row.candidates.length && <div><small>0 matching rows in Inventory Report</small></div>}
                {(isFlagged || row.resolution) && <div className="resolution-actions">
                  <input type="text" placeholder="Required reason to exclude (or note for selection)"
                    value={draftReasons[rowKey] ?? (row.resolution?.reason || '')}
                    onChange={e => setDraftReasons({...draftReasons, [rowKey]: e.target.value})}/>
                  <div className="resolution-buttons">
                    <button type="button" className="btn-exclude" disabled={busy} onClick={() => applyExcludeRow(rowKey)}>
                      Exclude row
                    </button>
                    {row.resolution && (
                      <button type="button" className="btn-secondary" disabled={busy} onClick={() => clearRowDecision(rowKey)}>
                        Reset decision
                      </button>
                    )}
                  </div>
                </div>}
              </>}
            </td>
          </tr>;
        })}
        {!activeRows.length && <tr><td colSpan={5}>No active rows match these filters.</td></tr>}
      </tbody></table></div>

      {isSalesOrder && excludedRows.length > 0 && <div className="excluded-section">
        <h3>Excluded Request Rows ({excludedRows.length})</h3>
        <div className="table"><table><thead><tr>
          <th>Source (Workbook · Sheet · Row)</th>
          <th>Load ID / Outlet</th>
          <th>Item / Qty / Row Type</th>
          <th>Initial Status</th>
          <th>Exclusion Reason &amp; Action</th>
        </tr></thead><tbody>
          {excludedRows.map(row => {
            const rowKey = row.row_key!;
            return <tr key={rowKey}>
              <td>{row.source_workbook} · {row.sheet} · row {row.row}</td>
              <td>{row.serial} ({row.outlet})</td>
              <td>
                <strong>{row.item}</strong> · Qty {row.qty} {row.uom}
                <div><small>{row.is_variant ? `Generated variant (parent row ${row.parent_row} · ${row.variant_of})` : 'Original request row'}</small></div>
              </td>
              <td className="review">{labels[row.base_status || ''] || row.base_status}</td>
              <td>
                <div><strong>Reason:</strong> {row.resolution?.reason}</div>
                <button type="button" className="btn-secondary" disabled={busy} onClick={() => clearRowDecision(rowKey)}>
                  Restore row to review
                </button>
              </td>
            </tr>;
          })}
        </tbody></table></div>
      </div>}

      {isSalesOrder && result.summary_by_load && result.summary_by_item && <div className="summaries-grid">
        <div>
          <h3>Quantities by Load ID</h3>
          <div className="table"><table><thead><tr>
            <th>Load ID</th><th>Req Qty (Rows)</th><th>Included Qty (Rows)</th><th>Excluded Qty (Rows)</th>
          </tr></thead><tbody>
            {result.summary_by_load.map(s => <tr key={s.key}>
              <td>{s.key}</td>
              <td>{s.requested_qty} ({s.requested_rows})</td>
              <td className="ok">{s.included_qty} ({s.included_rows})</td>
              <td className={s.excluded_qty > 0 ? 'review' : ''}>{s.excluded_qty} ({s.excluded_rows})</td>
            </tr>)}
          </tbody></table></div>
        </div>
        <div>
          <h3>Quantities by Item Code</h3>
          <div className="table"><table><thead><tr>
            <th>Item Code</th><th>Req Qty (Rows)</th><th>Included Qty (Rows)</th><th>Excluded Qty (Rows)</th>
          </tr></thead><tbody>
            {result.summary_by_item.map(s => <tr key={s.key}>
              <td>{s.key}</td>
              <td>{s.requested_qty} ({s.requested_rows})</td>
              <td className="ok">{s.included_qty} ({s.included_rows})</td>
              <td className={s.excluded_qty > 0 ? 'review' : ''}>{s.excluded_qty} ({s.excluded_rows})</td>
            </tr>)}
          </tbody></table></div>
        </div>
      </div>}

      </div>
      <form className="outbound-form" hidden={step !== 2} onSubmit={exportWorkbook}>
        <div className="eyebrow">STEP 03</div>
        <h2>{isSalesOrder ? 'Ready for HighJump' : 'Outbound Excel'}</h2>
        <p>{isSalesOrder
          ? 'Confirm the order details, then download the file to upload to HighJump.'
          : 'Use a prepared request containing Approved No, Job Id and Req Qty. Export rechecks all rows and stock availability.'}</p>
        <fieldset disabled={busy}><div className="files">
          <label>Delivery date<input required type="date" value={deliveryDate} onChange={e => {
            const value = e.target.value; setDeliveryDate(value);
            setWeek(isoWeekFromDate(value));
          }}/></label>
          <label>Arrival date<input required type="date" value={arrivalDate} onChange={e => setArrivalDate(e.target.value)}/></label>
          <label>Week number<input required type="number" min="1" max="53" step="1" value={week} onChange={e => setWeek(e.target.value)}/><small>{!deliveryDate?'Choose a delivery date to calculate the week.':week && week!==isoWeekFromDate(deliveryDate)?'Manually adjusted. Changing the delivery date recalculates the week.':'Calculated from delivery date (ISO week). You can change it if needed.'}</small></label>
          <label>Pick label{isSalesOrder ? <select value={pickLabel} onChange={e => setPickLabel(e.target.value)}>{['ROUTE PICK','COLOMBO URGENT','ONLINE ORDER','URGENT ORDERS','CUSTOMER PICK UP','SOLAR DELIVERY','SPECIAL ORDER','MONTH END'].map(label => <option key={label}>{label}</option>)}</select> : <input required maxLength={100} value={pickLabel} onChange={e => setPickLabel(e.target.value)}/>}</label>
          {isSalesOrder && <>
            <label>Route<input required={sourceMetadata.route.needsInput} maxLength={100} placeholder={sourceMetadata.route.needsInput?'Enter the route':'Keep routes from request'} value={effectiveRoute} onChange={e => setRoute(e.target.value)}/><small>{sourceMetadata.route.needsInput?'Some rows have no route, or the same load has conflicting routes. Enter the correct route.':route?'Your entered route will be used.':`Read from request: ${sourceMetadata.route.values.join(', ')}. No need to type it again.`}</small></label>
            <label>Job ID<input required={sourceMetadata.job.needsInput} maxLength={100} placeholder="Enter the Job ID" value={effectiveJobId} onChange={e => setJobId(e.target.value)}/><small>{sourceMetadata.job.needsInput?'Job ID is missing or conflicting inside the request. Enter the correct value.':jobId?'Your entered Job ID will be used.':'Read from the request workbook. The filename is not used.'}</small></label>
          </>}
        </div>
        {isSalesOrder && <div className="catalogue-setup"><h3>Check before exporting</h3><p>Job ID: <b>{effectiveJobId || 'Not set'}</b> · Route: <b>{effectiveRoute || (sourceMetadata.route.needsInput?'Not set':sourceMetadata.route.values.join(', '))}</b></p><p>Delivery: <b>{deliveryDate || 'Not set'}</b> · Arrival: <b>{arrivalDate || 'Not set'}</b> · Week: <b>{week || 'Not set'}</b></p>
          {arrivalDate && Math.abs(Date.now()-Date.parse(arrivalDate))/86400000>366 && <p className="review-warning">Arrival date is more than a year from today. Check that this is not an old template value.</p>}
          {result.rows.some(r=>r.job_id && jobId && r.job_id!==jobId) && <p className="review-warning">The Job ID entered here differs from the request. Your entered value will be used.</p>}
          <label className="checkbox-label"><input required type="checkbox" checked={detailsConfirmed} onChange={e=>setDetailsConfirmed(e.target.checked)}/>I confirm the Job ID, route and dates for this order</label></div>}
        <div className="export-buttons">
          <button type="submit" disabled={!canExport || (isSalesOrder && !detailsConfirmed)}>{busy ? 'Processing…' : 'Download HighJump Excel'}</button>
          {isSalesOrder && outboundFile && <button type="button" className="btn-secondary" onClick={() => setStep(3)}>Load released? Add allocation</button>}
          {isSalesOrder && (
            <button type="button" className="btn-secondary" disabled={busy} onClick={downloadReviewReport}>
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
