import { adminGet, adminPostJson, authorizedFetch } from './adminApi';

/** Where a cleaner's special pay came from: an agreement for the whole work order, or for that one visit. */
export type SpecialPayScope = 'WorkOrder' | 'Visit';
/**
 * One cleaner's part of a visit: its scheduled hours (split between the cleaners who did it) × their rate, plus any extra
 * agreed per visit. rate is the special pay rate when an agreement sets one, else the profile rate.
 */
export interface LedgerWorker { employeeId: string; name: string; paidHours: number; rate: number | null; payNet: number | null; payVat: number | null;
  extraNet?: number; specialPayNet?: number; specialPay?: SpecialPayScope | null; specialPayReason?: string | null; profileRate?: number | null }
/** A scheduled visit. incomeNet is null for a visit covered by a monthly fee, which is income of the location. */
export interface LedgerVisit { shiftId: string; shiftName: string; startUtc: string; endUtc: string; scheduledHours: number; completed: boolean;
  inMonthlyFee: boolean; incomeNet: number | null; workers: LedgerWorker[] }
export interface LedgerIncomeLine { shiftId: string; shiftName: string; pricingMode: string; description: string; netAmount: number; occurrences: number }
export interface LedgerBranch { branchId: string; name: string; incomeNet: number; payNet: number; payVat: number; profitNet: number;
  completedVisits: number; openVisits: number; missingRates: number; incomeLines: LedgerIncomeLine[]; visits: LedgerVisit[] }
export interface LedgerCompany { companyId: string; name: string; incomeNet: number; payNet: number; payVat: number; profitNet: number; missingRates: number; branches: LedgerBranch[] }
export interface LedgerPersonLine { companyId: string; companyName: string; branchId: string; branchName: string; shiftId: string; shiftName: string;
  startUtc: string; endUtc: string; paidHours: number; rate: number | null; payNet: number | null; payVat: number | null;
  extraNet?: number; specialPayNet?: number; specialPay?: SpecialPayScope | null; specialPayReason?: string | null }
/** A completed key pickup or handover on the job's day. It carries no hours or pay. */
export interface LedgerKeyJob { requestId: string; companyId: string; companyName: string; branchId: string; branchName: string; kind: string; date: string;
  startUtc: string | null; endUtc: string | null; keys: string[]; keysNotMoved: string[] }
export interface LedgerPerson { employeeId: string; name: string; currentRate: number | null; shifts: number; hours: number; payNet: number; payVat: number;
  toPay: number; missingRates: number; lines: LedgerPersonLine[]; specialPayNet?: number;
  /** Company expenses this person paid themselves in the month, owed back to them; already inside toPay. */
  reimbursementsGross?: number; keyJobs?: LedgerKeyJob[] | null }
/** An approved company expense paid in the month. reimbursable: the employee paid it and is owed it back. */
export interface LedgerExpense { id: string; paidOn: string; employeeId: string | null; employeeName: string | null; category: string; description: string;
  paidBy: string; amountGross: number; vatAmount: number; netAmount: number; companyId: string | null; branchId: string | null; reimbursable: boolean;
  status: string; reimbursedOn: string | null }
export interface LedgerWarning { kind: string; message: string; shiftId?: string | null; employeeId?: string | null }
export interface FinanceLedger { month: string; payVatRatePercent: number; incomeNet: number; payNet: number; payVat: number; toPay: number; profitNet: number;
  companies: LedgerCompany[]; people: LedgerPerson[]; warnings: LedgerWarning[]; specialPayNet?: number;
  /** Company expenses paid in the month, excl. VAT; profitAfterExpensesNet = profitNet − expensesNet. reimbursementsGross is inside toPay. */
  expensesNet?: number; profitAfterExpensesNet?: number; reimbursementsGross?: number; expenses?: LedgerExpense[] | null }

const isLedger = (value: unknown): value is FinanceLedger => {
  const v = value as FinanceLedger | null;
  return !!v && typeof v.month === 'string' && Array.isArray(v.companies) && Array.isArray(v.people) && Array.isArray(v.warnings);
};

export const financeApi = {
  /** The ledger for one calendar month (YYYY-MM). Null when it could not be read. Never cached: figures change as work is done. */
  ledger: async (month: string): Promise<FinanceLedger | null> => {
    const data = await adminGet<unknown>(`/api/v1/admin/finance/ledger?month=${encodeURIComponent(month)}`, false);
    return isLedger(data) ? data : null;
  },
  /**
   * Downloads the ledger as a PDF statement: the whole month, one company, one of its locations, or one person.
   * Returns false when it could not be made, so the page can say so.
   */
  downloadStatement: async (scope: StatementScope): Promise<boolean> => {
    const query = new URLSearchParams({ month: scope.month });
    if (scope.companyId) query.set('companyId', scope.companyId);
    if (scope.companyId && scope.branchId) query.set('branchId', scope.branchId);
    if (scope.personId) query.set('personId', scope.personId);
    return downloadPdf(`/api/v1/admin/finance/ledger/pdf?${query}`, `finance-${scope.month}.pdf`);
  },
  /**
   * Downloads one employee's own work summary for the month: address, date, hours and pay with VAT, without customer names.
   * Returns false when it could not be made.
   */
  downloadWorkSummary: (month: string, personId: string): Promise<boolean> =>
    downloadPdf(`/api/v1/admin/finance/people/${encodeURIComponent(personId)}/work-summary/pdf?month=${encodeURIComponent(month)}`, `work-summary-${month}.pdf`),
  /** Emails the work summary to the email on the employee's profile. Throws with a message to show when it was not sent. */
  sendWorkSummary: (month: string, personId: string): Promise<{ sentTo: string; fileName: string }> =>
    adminPostJson(`/api/v1/admin/finance/people/${encodeURIComponent(personId)}/work-summary/send?month=${encodeURIComponent(month)}`),
};

export interface StatementScope { month: string; companyId?: string | null; branchId?: string | null; personId?: string | null }

async function downloadPdf(path: string, fallbackName: string): Promise<boolean> {
  let response: Response;
  try { response = await authorizedFetch(path, { cache: 'no-store' }); } catch { return false; }
  if (!response.ok) return false;
  const blob = await response.blob();
  const name = /filename="?([^";]+)"?/.exec(response.headers.get('Content-Disposition') ?? '')?.[1] ?? fallbackName;
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = name;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  return true;
}
