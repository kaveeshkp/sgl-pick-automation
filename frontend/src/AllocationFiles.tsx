import {useId} from 'react';
import {FileXls} from '@phosphor-icons/react/dist/csr/FileXls';
import {ArrowsClockwise} from '@phosphor-icons/react/dist/csr/ArrowsClockwise';
import {UploadSimple} from '@phosphor-icons/react/dist/csr/UploadSimple';
import {DownloadSimple} from '@phosphor-icons/react/dist/csr/DownloadSimple';
import {Trash} from '@phosphor-icons/react/dist/csr/Trash';

function AllocationFile({title,number,file,hint,onFile,download}:{title:string;number:string;file?:File;hint:string;onFile:(file?:File)=>void;download?:()=>void}) {
  const id=useId();
  return <article className={`allocation-file ${file?'is-ready':''}`}>
    <div className="allocation-file-heading"><span className="allocation-step-number">{number}</span><h3>{title}</h3><span className={`allocation-file-state ${file?'ready':''}`}>{file?'Selected':'Required'}</span></div>
    <div className="allocation-file-body"><FileXls size={42} weight="light" aria-hidden="true"/><div><strong title={file?.name}>{file?.name || `Add ${title.toLowerCase()}`}</strong><small>{file ? `${Math.max(1,Math.round(file.size/1024)).toLocaleString()} KB · Excel workbook` : 'Excel · XLSX'}</small></div></div>
    <p>{hint}</p>
    <div className="allocation-file-actions">
      <label className="file-pick-action" htmlFor={id}>{file?<ArrowsClockwise size={16} aria-hidden="true"/>:<UploadSimple size={16} aria-hidden="true"/>}{file?'Replace file':'Add file'}
        <input id={id} aria-label={title} required={!file} type="file" accept=".xlsx" onChange={event=>{const selected=event.currentTarget.files?.[0];if(selected)onFile(selected);event.currentTarget.value='';}}/>
      </label>
      {file && download && <button type="button" className="btn-secondary" onClick={download}><DownloadSimple size={16} aria-hidden="true"/>Download</button>}
      {file && <button type="button" className="text-button danger-text" aria-label={`Remove ${title.toLowerCase()}`} onClick={()=>onFile()}><Trash size={16} aria-hidden="true"/>Remove</button>}
    </div>
  </article>;
}
export function AllocationFiles({outbound,allocation,onOutbound,onAllocation,download}:{outbound?:File;allocation?:File;onOutbound:(file?:File)=>void;onAllocation:(file?:File)=>void;download:()=>void}) {
  return <div className="allocation-files">
    <AllocationFile title="Outbound file" number="01" file={outbound} onFile={onOutbound} download={download} hint="Use the HighJump workbook for this job. It stays saved in this browser until replaced or removed."/>
    <AllocationFile title="Allocation report" number="02" file={allocation} onFile={onAllocation} hint="Add the original report after the load is released in Körber. Keep all columns; cleanup is automatic."/>
  </div>;
}
