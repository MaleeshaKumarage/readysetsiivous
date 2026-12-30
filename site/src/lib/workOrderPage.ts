// Labels, choices and conversions for the Work orders page (app/admin/shifts/page.tsx). No screen code, so they can be tested alone.
import type { ShiftOccurrence } from '@/lib/adminApi';

// The price version in force today (or the earliest when all start later): the default billing price for a new shift.
export const defaultPriceVersion = (versions?: { effectiveFrom: string }[] | null) => {
  const today = new Date().toISOString().slice(0, 10);
  const sorted = [...(versions ?? [])].sort((a, b) => a.effectiveFrom.localeCompare(b.effectiveFrom));
  return (sorted.filter(v => v.effectiveFrom <= today).pop() ?? sorted[0])?.effectiveFrom ?? null;
};

export const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
/** The Show visits filter of a work order's visits panel. */
export type VisitFilter = 'all' | 'scheduled' | 'ongoing' | 'completed' | 'cancelled' | 'noclean';
export const VISIT_FILTERS: [VisitFilter, string][] = [['all', 'All'], ['scheduled', 'Scheduled'], ['ongoing', 'Ongoing'], ['completed', 'Completed'], ['cancelled', 'Cancelled'], ['noclean', 'Unassigned']];
/** The employees a main shift visit's employee picker starts with: its own or offered employee, then any extra employees. */
export const visitEmployeePicks = (v: ShiftOccurrence): string[] => {
  const primary = v.employeeId ?? v.offeredEmployeeId ?? null;
  const extras = v.assignmentMode === 2 ? v.overrideEmployeeIds ?? [] : [];
  return [...new Set([...(primary ? [primary] : []), ...extras])];
};
export const visitStatusOf = (v: ShiftOccurrence): 'scheduled' | 'ongoing' | 'completed' | 'cancelled' =>
  v.isCancelledManualVisit ? 'cancelled' : v.workStatus === 'completed' ? 'completed' : v.workStatus === 'in-progress' ? 'ongoing' : 'scheduled';
export const visitMatchesFilter = (v: ShiftOccurrence, filter: VisitFilter) =>
  filter === 'all' ? true : filter === 'noclean' ? visitStatusOf(v) === 'scheduled' && (v.assigneeIds ?? []).length === 0 : visitStatusOf(v) === filter;
export const VISIT_NOTES: Record<string, string> = {
  ongoing: 'Ongoing: the time can’t change and it can’t be cancelled.',
  completed: 'Completed: only the cleaning type and price can change.',
  cancelled: 'Cancelled: restore it to change employees or time.',
};

export const SCHEDULE_TYPES = [
  { value: '0', label: 'Daily' },
  { value: '1', label: 'Varied times by weekday' },
  { value: '2', label: 'Specific days' },
  { value: '3', label: 'Bi-weekly' },
  { value: '4', label: 'On-call / flexible' },
  { value: '5', label: 'Monthly' },
  { value: '6', label: 'One-time' },
];


export const OCCURRENCE_STATUSES = [
  { value: '1', label: 'Move / change time' },
  { value: '2', label: 'Customer cancelled' },
  { value: '3', label: 'Company cancelled' },
  { value: '4', label: 'Extra visit' },
];

// Performance Optimization: Cache Intl.DateTimeFormat instances by timeZone.
// Reusing formatter instances avoids expensive re-instantiation overhead in JS engines (~10x-20x faster)
// and eliminates GC pressure caused by repeatedly reconstructing formatter instances and intermediate
// object spreading via .reduce() inside tight conversion loops.
const dateTimeFormatterCache = new Map<string, Intl.DateTimeFormat>();

function getDateTimeFormatter(timeZone: string): Intl.DateTimeFormat {
  let fmt = dateTimeFormatterCache.get(timeZone);
  if (!fmt) {
    fmt = new Intl.DateTimeFormat('en-CA', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    });
    dateTimeFormatterCache.set(timeZone, fmt);
  }
  return fmt;
}

export const localInputValue = (utc: string, timeZone: string) => {
  const parts = getDateTimeFormatter(timeZone).formatToParts(new Date(utc));
  let year = '', month = '', day = '', hour = '', minute = '';
  for (let i = 0; i < parts.length; i++) {
    const p = parts[i];
    if (p.type === 'year') year = p.value;
    else if (p.type === 'month') month = p.value;
    else if (p.type === 'day') day = p.value;
    else if (p.type === 'hour') hour = p.value;
    else if (p.type === 'minute') minute = p.value;
  }
  return `${year}-${month}-${day}T${hour}:${minute}`;
};

export const tenantLocalToUtc = (value: string, timeZone: string) => {
  const [date, time] = value.split('T');
  const [year, month, day] = date.split('-').map(Number);
  const [hour, minute] = time.split(':').map(Number);
  const wanted = Date.UTC(year, month - 1, day, hour, minute);
  let instant = wanted;
  const fmt = getDateTimeFormatter(timeZone);
  for (let attempt = 0; attempt < 4; attempt++) {
    const parts = fmt.formatToParts(new Date(instant));
    let y = 0, m = 0, d = 0, h = 0, min = 0;
    for (let i = 0; i < parts.length; i++) {
      const p = parts[i];
      if (p.type === 'year') y = Number(p.value);
      else if (p.type === 'month') m = Number(p.value);
      else if (p.type === 'day') d = Number(p.value);
      else if (p.type === 'hour') h = Number(p.value);
      else if (p.type === 'minute') min = Number(p.value);
    }
    const represented = Date.UTC(y, m - 1, d, h, min);
    if (represented === wanted) return new Date(instant).toISOString();
    instant += wanted - represented;
  }
  throw new Error('That local time does not exist in the tenant time zone. Choose another time.');
};

export const addCalendarDays = (date: string, days: number) => {
  const [year, month, day] = date.split('-').map(Number);
  return new Date(Date.UTC(year, month - 1, day + days)).toISOString().slice(0, 10);
};

// What undoing a visit change does: delete an extra visit, restore a cancelled one, or put a moved one back.
export function undoVisitCopy(item: { status?: number | null }) {
  if (item.status === 4) return { action: 'Delete visit', keep: 'Keep visit', effect: 'The extra visit is removed from the schedule and is not invoiced.' };
  if (item.status === 2 || item.status === 3) return { action: 'Restore visit', keep: 'Keep cancelled', effect: 'The cancellation and its reason are discarded. The visit is scheduled and invoiced again.' };
  return { action: 'Restore original time', keep: 'Keep new time', effect: 'The visit goes back to its original time. The new time and its reason are discarded.' };
}
