import { adminGet, authorizedFetch } from './adminApi';

/** One cleaner's part of a visit: its scheduled hours (split between the cleaners who did it) × their pay rate. */
export interface LedgerWorker { employeeId: string; name: string; paidHours: number; rate: number | null; payNet: number | null; payVat: number | null }
/** A scheduled visit. incomeNet is null for a visit covered by a monthly fee, which is income of the location. */
export interface LedgerVisit { shiftId: string; shiftName: string; startUtc: string; endUtc: string; scheduledHours: number; completed: boolean;
  inMonthlyFee: boolean; incomeNet: number | null; workers: LedgerWorker[] }
export interface LedgerIncomeLine { shiftId: string; shiftName: string; pricingMode: string; description: string; netAmount: number; occurrences: number }
export interface LedgerBranch { branchId: string; name: string; incomeNet: number; payNet: number; payVat: number; profitNet: number;
  completedVisits: number; openVisits: number; missingRates: number; incomeLines: LedgerIncomeLine[]; visits: LedgerVisit[] }
export interface LedgerCompany { companyId: string; name: string; incomeNet: number; payNet: number; payVat: number; profitNet: number; missingRates: number; branches: LedgerBranch[] }
export interface LedgerPersonLine { companyId: string; companyName: string; branchId: string; branchName: string; shiftId: string; shiftName: string;
  startUtc: string; endUtc: string; paidHours: number; rate: number | null; payNet: number | null; payVat: number | null }
export interface LedgerPerson { employeeId: string; name: string; currentRate: number | null; shifts: number; hours: number; payNet: number; payVat: number;
  toPay: number; missingRates: number; lines: LedgerPersonLine[] }
export interface LedgerWarning { kind: string; message: string; shiftId?: string | null; employeeId?: string | null }
export interface FinanceLedger { month: string; payVatRatePercent: number; incomeNet: number; payNet: number; payVat: number; toPay: number; profitNet: number;
  companies: LedgerCompany[]; people: LedgerPerson[]; warnings: LedgerWarning[] }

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
    let response: Response;
    try { response = await authorizedFetch(`/api/v1/admin/finance/ledger/pdf?${query}`, { cache: 'no-store' }); } catch { return false; }
    if (!response.ok) return false;
    const blob = await response.blob();
    const name = /filename="?([^";]+)"?/.exec(response.headers.get('Content-Disposition') ?? '')?.[1] ?? `finance-${scope.month}.pdf`;
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url; a.download = name;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    return true;
  },
};

export interface StatementScope { month: string; companyId?: string | null; branchId?: string | null; personId?: string | null }
