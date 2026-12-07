import { adminGetList, adminSendJsonResult, type AdminJsonResult } from './adminApi';

/** One version of a special pay agreement. hourlyRateNet replaces the profile rate; extraPerVisitNet is added per visit. */
export interface SpecialPayVersion { effectiveFrom: string; hourlyRateNet: number | null; extraPerVisitNet: number | null; reason: string; changedUtc: string }
/**
 * Pay agreed with one cleaner: for all their visits on a work order (versions from a date, optional end date) or for one
 * visit. Admin only; managers never see pay.
 */
export interface SpecialPay { id: string; employeeId: string; shiftId: string; shiftName: string; scope: 'WorkOrder' | 'Visit';
  visitStartUtc: string | null; endsOn: string | null; versions: SpecialPayVersion[] }
export interface SpecialPayTerms { hourlyRateNet: number | null; extraPerVisitNet: number | null; reason: string }

const base = (employeeId: string) => `/api/v1/admin/employees/${employeeId}/special-pay`;

export const specialPayApi = {
  /** Null when it could not be read, so the page can offer a retry instead of an empty list. */
  list: (employeeId: string) => adminGetList<SpecialPay>(base(employeeId), false),
  create: (employeeId: string, body: SpecialPayTerms & { shiftId: string; visitStartUtc?: string | null; effectiveFrom?: string | null; endsOn?: string | null }):
    Promise<AdminJsonResult<SpecialPay>> => adminSendJsonResult<SpecialPay>(base(employeeId), 'POST', body),
  change: (employeeId: string, id: string, body: SpecialPayTerms & { effectiveFrom?: string | null }) =>
    adminSendJsonResult<SpecialPay>(`${base(employeeId)}/${id}/changes`, 'POST', body),
  end: (employeeId: string, id: string, endsOn: string) => adminSendJsonResult<SpecialPay>(`${base(employeeId)}/${id}/end`, 'POST', { endsOn }),
};

/** The version in force on a date (YYYY-MM-DD): none before it starts or after it ends. A one-visit agreement has one. */
export function versionOn(agreement: SpecialPay, date: string): SpecialPayVersion | null {
  if (agreement.scope === 'Visit') return agreement.versions[agreement.versions.length - 1] ?? null;
  if (agreement.endsOn && date > agreement.endsOn) return null;
  return [...agreement.versions].filter(v => v.effectiveFrom <= date).sort((a, b) => a.effectiveFrom.localeCompare(b.effectiveFrom)).pop() ?? null;
}

/** Ended: a work order agreement past its end date, or a one-visit agreement whose visit is in the past. */
export function isEnded(agreement: SpecialPay, today: string): boolean {
  if (agreement.scope === 'Visit') return !!agreement.visitStartUtc && agreement.visitStartUtc.slice(0, 10) < today;
  return !!agreement.endsOn && agreement.endsOn < today;
}
