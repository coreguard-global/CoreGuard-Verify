/* Pure installment math — shared by the Sanad calculator UI and tests.
   The server remains the authority when a sanad is actually created; this
   module only previews the same arithmetic so the Pioneer sees the total
   cost before signing anything. No interest is charged by CoreGuard:
   latePercent here is a documented term between the two parties. */

export interface ScheduleItem {
  seq: number;
  amountPi: number;
  dueDate: string;
}

const DAY = 86400000;

export function splitAmount(total: number, count: number): number[] {
  const safeCount = Math.max(1, Math.min(36, Math.round(count) || 1));
  const per = Math.round((total / safeCount) * 100) / 100;
  const parts = Array.from({ length: safeCount }, () => per);
  parts[safeCount - 1] = Math.round((total - per * (safeCount - 1)) * 100) / 100;
  return parts;
}

export function buildSchedule(
  total: number,
  count: number,
  intervalDays: number,
  firstDueISO: string,
): ScheduleItem[] {
  const first = Date.parse(firstDueISO);
  const safeFirst = Number.isFinite(first) ? first : Date.now();
  return splitAmount(total, count).map((amountPi, i) => ({
    seq: i + 1,
    amountPi,
    dueDate: new Date(safeFirst + i * intervalDays * DAY).toISOString(),
  }));
}

/** Documented late charge on the unpaid remainder, after the grace window. */
export function lateFeePi(
  unpaidPi: number,
  latePercent: number,
  daysLate: number,
  graceDays: number,
): number {
  if (daysLate <= graceDays || latePercent <= 0 || unpaidPi <= 0) return 0;
  return Math.round(unpaidPi * (latePercent / 100) * 100) / 100;
}

export const PLAN_PRESETS = [
  { id: 'daily-7', label: 'Daily · 7 days', days: 7, intervalDays: 1 },
  { id: 'daily-14', label: 'Daily · 14 days', days: 14, intervalDays: 1 },
  { id: 'daily-30', label: 'Daily · 30 days', days: 30, intervalDays: 1 },
  { id: 'short-1m', label: 'Short · 1 month, 0% window', days: 30, intervalDays: 30 },
  { id: 'short-2m', label: 'Short · 2 months', days: 60, intervalDays: 30 },
  { id: 'medium-3m', label: 'Medium · 3 months', days: 90, intervalDays: 30 },
  { id: 'medium-6m', label: 'Medium · 6 months', days: 180, intervalDays: 30 },
  { id: 'long-1y', label: 'Long · 1 year', days: 365, intervalDays: 30 },
  { id: 'long-2y', label: 'Long · 2 years', days: 730, intervalDays: 30 },
  { id: 'long-3y', label: 'Long · 3 years', days: 1095, intervalDays: 30 },
] as const;
