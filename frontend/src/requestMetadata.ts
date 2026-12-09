type SourceRow = {status:string; job_id?:string; route?:string; load_id?:string};

/** Values come only from included workbook rows, never filenames or previous jobs. */
export function requestMetadata(rows: SourceRow[]) {
  const active=rows.filter(row=>row.status!=='excluded');
  const jobs=[...new Set(active.map(row=>row.job_id?.trim()||'').filter(Boolean))];
  const routes=[...new Set(active.map(row=>row.route?.trim()||'').filter(Boolean))];
  const jobsMissing=!active.length||active.some(row=>!row.job_id?.trim());
  const routesMissing=!active.length||active.some(row=>!row.route?.trim());
  const byLoad=new Map<string,Set<string>>();
  for(const row of active){
    const load=row.load_id?.trim();
    if(load&&row.route?.trim()){
      const values=byLoad.get(load)||new Set<string>();values.add(row.route.trim());byLoad.set(load,values);
    }
  }
  const routeConflict=[...byLoad.values()].some(values=>values.size>1);
  return {
    job:{value:!jobsMissing&&jobs.length===1?jobs[0]:'',values:jobs,needsInput:jobsMissing||jobs.length!==1},
    // Different loads may legitimately have different routes; preserve those row values.
    route:{value:!routesMissing&&!routeConflict&&routes.length===1?routes[0]:'',values:routes,needsInput:routesMissing||routeConflict},
  };
}
