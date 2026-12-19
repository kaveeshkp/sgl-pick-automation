export type ReviewFilter='all'|'attention'|'missing'|'duplicates'|'attributes'|'excluded'|'ready';
export type Reviewable={status:string;ready?:boolean;issues:string[];warnings?:string[];load_id?:string;serial?:string};
export const needsAttention=(r:Reviewable)=>r.status!=='excluded'&&(r.status!=='matched'||r.ready===false||r.issues.length>0||!!r.warnings?.length);
export function matchesReviewFilter(r:Reviewable,filter:ReviewFilter) {
  if(filter==='excluded')return r.status==='excluded';
  if(r.status==='excluded')return false;
  const message=r.issues.join(' ').toLowerCase();
  if(filter==='attention')return needsAttention(r);
  if(filter==='missing')return ['not_found','missing_item','missing_serial','no_normal_stock'].includes(r.status);
  if(filter==='duplicates')return r.status==='multiple_matches'||/duplicate|more than once|same inventory serial/.test(message);
  if(filter==='attributes')return ['ambiguous_attributes','item_mismatch'].includes(r.status)||!!r.warnings?.length||/attribute|color|size|supplier/.test(message);
  if(filter==='ready')return r.status==='matched'&&r.ready!==false&&!r.issues.length;
  return true;
}
