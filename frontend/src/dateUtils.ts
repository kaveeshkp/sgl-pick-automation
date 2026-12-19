/** ISO week (Monday first, week 1 contains Jan 4), independent of local timezone. */
export function isoWeekFromDate(value: string): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return '';
  const day = new Date(`${value}T00:00:00Z`);
  if (!Number.isFinite(day.getTime()) || day.toISOString().slice(0, 10) !== value) return '';
  day.setUTCDate(day.getUTCDate() + 4 - (day.getUTCDay() || 7));
  const yearStart = new Date(0);
  yearStart.setUTCFullYear(day.getUTCFullYear(), 0, 1);
  return String(Math.ceil(((day.getTime() - yearStart.getTime()) / 86400000 + 1) / 7));
}

/** Presentation only. Worksheet values and date input values stay unchanged. */
export function formatOrderDate(value: string): string {
  if(!isoWeekFromDate(value))return value||'Not entered';
  return new Intl.DateTimeFormat('en-GB',{day:'2-digit',month:'short',year:'numeric',timeZone:'UTC'}).format(new Date(`${value}T00:00:00Z`));
}
export const operationsTimeZone='Asia/Colombo';
export const operationsTimeLabel='UTC+05:30';
export function formatSavedTime(value: string): string {
  const date=new Date(value);
  if(!Number.isFinite(date.getTime()))return 'Unknown time';
  return `${new Intl.DateTimeFormat('en-GB',{hour:'2-digit',minute:'2-digit',second:'2-digit',hourCycle:'h23',timeZone:operationsTimeZone}).format(date)} (${operationsTimeLabel})`;
}
export function formatTimestamp(value: string): string {
  const date=new Date(value);
  if(!Number.isFinite(date.getTime()))return 'Unknown time';
  const day=new Intl.DateTimeFormat('en-GB',{day:'2-digit',month:'short',year:'numeric',timeZone:operationsTimeZone}).format(date);
  return `${day}, ${formatSavedTime(value)}`;
}
