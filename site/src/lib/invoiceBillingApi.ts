import { authorizedFetch, invalidateAdminCache } from './adminApi';

export type BillingAddress = { street: string; postalCode: string; city: string; country: string };
export type InvoiceIssuer = { companyName: string; businessId: string; companyAddress: BillingAddress; email: string; phone: string; bankAccountIBAN: string; bankBic: string; paymentTermsDays: number; defaultVatRatePercent: number; isSampleData?: boolean };
export type PricingPlan = { mode: 'Monthly' | 'Hourly' | 'PerOccurrence'; rateNet: number; vatRatePercent: number; effectiveFrom: string };
export type OccurrencePrice = { occurrenceStartUtc: string; rateNet: number; reason: string };
export type BranchPriceVersion = { effectiveFrom: string; mode: 'Monthly' | 'Hourly' | 'PerOccurrence'; priceNet: number; vatRatePercent: number; durationMinutes: number };
// A shift billed from its branch carries branchPriceVersions and the version it uses; its own plans are then unused.
// The price one visit is billed at: its override, else the plan in force on its date (contract, branch or property price).
// rateNet is a per-visit price only for PerOccurrence; otherwise it is the monthly fee or hourly rate.
export type VisitPrice = { mode: PricingPlan['mode']; rateNet: number; vatRatePercent: number; overridden: boolean };
export type ShiftPricing = { plans: PricingPlan[]; overrides: OccurrencePrice[]; branchPriceVersions?: BranchPriceVersion[] | null; branchPriceEffectiveFrom?: string | null; visitPrice?: VisitPrice | null };
export type MonthlyOverride = { shiftId: string; month: string; amountNet: number; reason: string };
export type UnstartedVisitDecision = { shiftId: string; startUtc: string; include: boolean };
export type ShiftInvoiceInput = { partnerMonth?: boolean; companyId: string; shiftIds: string[]; from: string; to: string; billingAddress: BillingAddress; language: string; monthlyOverrides: MonthlyOverride[]; unstartedDecisions?: UnstartedVisitDecision[]; extraLines?: InvoiceExtraLine[]; lineDiscounts?: LineDiscountInput[]; invoiceDiscount?: DiscountInput | null };
/** A discount before VAT: a percentage of the amount or a euro amount, with an optional label printed on the invoice. */
export type DiscountInput = { type: 'Percent' | 'Amount'; value: number; label?: string };
/** A discount on one preview line, matched by its line key. */
export type LineDiscountInput = DiscountInput & { lineKey: string };
/** A line added by hand to a shift invoice in the preview, priced excl. VAT. */
export type InvoiceExtraLine = { description: string; quantity: number; unitPriceNet: number };
// A scheduled visit with no started work yet. It is billed only when included.
export type UnstartedVisit = { shiftId: string; shiftName: string; startUtc: string; endUtc: string; included: boolean };
export type ManualInvoiceInput = { companyId: string; submissionId: string; billingAddress: BillingAddress; language: string; lines: { description: string; quantity: number; unitPriceNet: number; discount?: DiscountInput | null }[]; invoiceDiscount?: DiscountInput | null };
export type ShiftInvoiceLine = { lineKey: string; description: string; shiftId?: string; shiftName?: string; branchName?: string; branchId?: string; completedOn?: string; hours?: number; occurrences?: number; pricingMode?: string; periodFrom?: string; periodTo?: string; month?: string; quantity: number; unitPriceNet: number; netAmount: number; vatRatePercent: number; vatAmount: number; total: number; overrideReason?: string;
  netBeforeDiscount?: number | null; discountType?: DiscountInput['type'] | null; discountValue?: number | null; discountLabel?: string | null; discountAmount?: number; invoiceDiscountShare?: number };
export type ShiftInvoice = { id: string; invoiceNumber: string; customer: { name: string }; issuer: InvoiceIssuer; lines: ShiftInvoiceLine[]; total: { net: number; vat: number; gross: number }; issueDate: string; dueDate: string; status: string; companyId?: string; billingAddress?: BillingAddress | null; periodFrom?: string; periodTo?: string; language?: string; previewToken?: string; issuerIsSample?: boolean; unstartedVisits?: UnstartedVisit[];
  discount?: (DiscountInput & { amount: number; label?: string | null }) | null; droppedDiscountKeys?: string[] | null };

export class InvoiceRequestError extends Error {
  constructor(message: string, public readonly status: number) { super(message); }
}
async function request<T>(path: string, method = 'GET', body?: unknown): Promise<T> {
  const response = await authorizedFetch(path, { method, body: body === undefined ? undefined : JSON.stringify(body), cache: 'no-store' });
  if (!response.ok) {
    const problem = await response.json().catch(() => ({}));
    const errors = problem.errors && typeof problem.errors === 'object' ? Object.values(problem.errors).flat().join(' ') : '';
    throw new InvoiceRequestError(errors || problem.detail || problem.title || `Request failed (${response.status}). Please retry.`, response.status);
  }
  if (method !== 'GET') invalidateAdminCache();
  return response.status === 204 ? undefined as T : response.json();
}
const invoices = '/api/v1/admin/invoices';
export const invoiceBillingApi = {
  list: () => request<ShiftInvoice[]>(invoices),
  issuer: () => request<InvoiceIssuer>(`${invoices}/issuer`),
  saveIssuer: (issuer: InvoiceIssuer) => request<InvoiceIssuer>(`${invoices}/issuer`, 'PUT', issuer),
  preview: (input: ShiftInvoiceInput) => request<ShiftInvoice>(`${invoices}/shift-preview`, 'POST', input),
  issue: (input: ShiftInvoiceInput, previewToken: string) => request<ShiftInvoice>(`${invoices}/shifts`, 'POST', { ...input, previewToken }),
  previewManual: (input: ManualInvoiceInput) => request<ShiftInvoice>(`${invoices}/manual-preview`, 'POST', input),
  issueManual: (input: ManualInvoiceInput, previewToken: string) => request<ShiftInvoice>(`${invoices}/manual`, 'POST', { ...input, previewToken }),
  markPaid: (id: string) => request<void>(`${invoices}/${id}/mark-paid`, 'POST', { paidAtUtc: new Date().toISOString() }),
  void: (id: string) => request<void>(`${invoices}/${id}/void`, 'POST'),
  pricing: (id: string, occurrenceStartUtc?: string) => request<ShiftPricing>(`/api/v1/admin/shifts/${id}/pricing${occurrenceStartUtc ? `?occurrenceStartUtc=${encodeURIComponent(occurrenceStartUtc)}` : ''}`),
  savePricing: (id: string, plan: PricingPlan) => request<ShiftPricing>(`/api/v1/admin/shifts/${id}/pricing`, 'PUT', plan),
  selectBranchPrice: (id: string, effectiveFrom: string) => request<ShiftPricing>(`/api/v1/admin/shifts/${id}/branch-price`, 'PUT', { effectiveFrom }),
  saveOccurrencePrice: (id: string, value: OccurrencePrice) => request<ShiftPricing>(`/api/v1/admin/shifts/${id}/occurrence-price`, 'PUT', value),
  download: async (id: string) => {
    const response = await authorizedFetch(`${invoices}/${id}/pdf`, { cache: 'no-store' });
    if (!response.ok) throw new Error('Could not download invoice PDF. Please retry.');
    const url = URL.createObjectURL(await response.blob()); const a = document.createElement('a');
    a.href = url; a.download = `invoice-${id}.pdf`; a.click(); setTimeout(() => URL.revokeObjectURL(url), 1000);
  },
};
