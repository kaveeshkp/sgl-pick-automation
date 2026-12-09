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
