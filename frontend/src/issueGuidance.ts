export type PickIssue={severity:'blocking'|'warning'|'excluded';code:string;source:string;item:string;serial:string;load:string;message:string;action:string};
export function issueAction(code:string):string {
  const actions:Record<string,string>={not_found:'Check the serial against the latest inventory report. Correct the request, or exclude it with an approved reason.',missing_serial:'Enter the serial in the request and upload the corrected file.',multiple_matches:'Check duplicate inventory records and choose the correct stock where available.',duplicate:'Check repeated serials or allocation rows with the company. Upload the corrected report.',item_mismatch:'Verify that the serial belongs to the requested item. Correct the source file.',wrong_report:'Request the complete allocation report containing this job’s Load IDs. Replace the current report.',unknown_item:'Check the Load ID and item against the HighJump workbook. Obtain a corrected allocation report.',quantity:'Correct the invalid quantity in the source report and upload it again.',overallocated:'Resolve the excess allocation in the warehouse system and download a fresh report.',shortage:'Confirm whether the allocation report is complete. Review the short quantity before final export.',missing_fields:'Obtain a report with Pick ID and pick location populated.',pallet:'Check the HU/pallet against the requested stock and obtain the corrected allocation.',metadata:'Review and confirm the Job ID and dates before final export.',excluded:'Review the recorded exclusion reason before continuing.'};
  if(code.includes('duplicate'))return actions.duplicate;
  return actions[code]||'Review the source row and stock details. Correct the input or record an explicit exclusion reason where permitted.';
}
export function collectIssues(rows:{status:string;sheet:string;row:number;item:string;serial:string;load_id?:string;issues:string[];warnings?:string[];actionable_reason?:string;resolution?:{reason?:string}|null}[]=[],allocation:{level:string;code:string;source:string;message:string}[]=[]):PickIssue[]{
  const result:PickIssue[]=[];
  for(const row of rows){
    const base={source:`${row.sheet} row ${row.row}`,item:row.item,serial:row.serial,load:row.load_id||''};
    if(row.status==='excluded'){result.push({...base,severity:'excluded',code:'excluded',message:row.resolution?.reason||'No exclusion reason recorded.',action:issueAction('excluded')});continue;}
    const blocking=row.issues.filter(i=>!i.startsWith('Backordered'));
    const duplicate=blocking.some(message=>/more than once|same inventory serial|duplicate/i.test(message));
    const code=duplicate?'duplicate_serial':row.status==='matched'?'review':row.status;
    const descriptions:Record<string,string>={not_found:'Serial not found in inventory.',missing_serial:'The request row has no serial.',multiple_matches:'The serial matches multiple inventory rows.',item_mismatch:'The serial belongs to a different inventory item.'};
    if(row.status!=='matched'||blocking.length)result.push({...base,severity:'blocking',code,message:[row.actionable_reason||descriptions[row.status],...blocking].filter(Boolean).join(' · ')||`Serial/item check: ${row.status.replaceAll('_',' ')}`,action:issueAction(code)});
    for(const message of [...(row.warnings||[]),...row.issues.filter(i=>i.startsWith('Backordered'))])result.push({...base,severity:'warning',code:'source_warning',message,action:'Review this source value and confirm it with the company before exporting.'});
  }
  for(const issue of allocation)result.push({severity:issue.level==='blocking'?'blocking':'warning',code:issue.code,source:issue.source,item:'',serial:'',load:'',message:issue.message,action:issueAction(issue.code)});
  return result;
}
