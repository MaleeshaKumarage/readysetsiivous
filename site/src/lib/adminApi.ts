// Admin API client: attaches the in-memory Keycloak bearer token.

import { API_URL } from './api';
import { token, refreshToken, login } from './auth';
import { cacheScopeFor, requestSignal } from './requestScope';

export interface Booking {
  id: string;
  bookingNumber: string;
  customer: { name: string; phone: string; email: string };
  service: { nameFi: string; durationMinutes: number; priceNet: number };
  startLocalDate: string;
  startLocalTime: string;
  status: string;
  employeeId?: string | null;
  employeeName?: string | null;
  startUtc?: string;
  endUtc?: string;
  history?: { status: string; atUtc: string; by: string; note?: string | null }[];
}

export interface Invoice {
  id: string;
  invoiceNumber: string;
  bookingNumber: string;
  customer: { name: string };
  total: { net: number; vat: number; gross: number };
  status: string;
  issueDate: string;
  dueDate: string;
}

export interface Employee { autoAcceptWork?: boolean;
  /** A freelancer's Finnish business ID (1234567-8); empty for an employee without one. */
  businessId?: string;
  shiftCalendarEnabled?: boolean;
  id: string;
  email: string;
  keycloakUserId?: string;
  inviteLastSentUtc?: string | null;
  inviteError?: string | null;
  identitySyncPending?: boolean;
  firstName: string;
  lastName: string;
  phone: string;
  role: string;
  partnerCompanyId?: string | null;
  isActive: boolean;
  colorHex?: string | null;
  skills: string[];
  serviceAreas: string[];
  payRate?: number | null;
  certifications: { name: string; expiresAtUtc?: string | null }[];
  notes?: string | null;
  defaultHours: Record<string, { start?: string | null; end?: string | null }>;
}

export async function authorizedFetch(path: string, init: RequestInit = {}): Promise<Response> {
  let t = token();
  if (!t) t = await refreshToken();
  if (!t) await login();

  // Reads get a timeout so a hung page can settle. Writes do not: the server may still commit a create or invite after the client gives up, and a retry would duplicate it.
  const isRead = !init.method || init.method === 'GET';
  const send = (bearer: string | undefined) => fetch(`${API_URL}${path}`, {
    ...init,
    signal: isRead ? requestSignal(init.signal) : init.signal,
    headers: {
      ...(init.headers ?? {}),
      ...(bearer ? { Authorization: `Bearer ${bearer}` } : {}),
      // FormData sets its own multipart boundary, so it must not be forced to JSON.
      ...(init.body && !(init.body instanceof FormData) ? { "Content-Type": "application/json" } : {}),
    },
  });

  let response = await send(t);

  if (response.status === 401) {
    const refreshed = await refreshToken();
    // Without a fresh token the original 401 is the answer; never retry with an empty bearer.
    if (!refreshed) return response;
    response = await send(refreshed);
  }

  return response;
}

// In-memory GET cache so navigating between admin pages does not re-fetch
// unchanged lists. Mutations clear it.
const _cache = new Map<string, { data: unknown; ts: number }>();
const _CACHE_TTL = 30_000;

export function invalidateAdminCache() {
  _cache.clear();
}

let _cacheScope = 'anonymous';

// A null result means the read failed (HTTP error, timeout or network). Callers already treat null as "could not load".
export async function adminGet<T>(path: string, useCache = true): Promise<T | null> {
  // Responses are only reused for the same signed-in user; a different user or no user clears them.
  const scope = cacheScopeFor(token());
  if (scope !== _cacheScope) { _cache.clear(); _cacheScope = scope; }
  const hit = useCache ? _cache.get(path) : undefined;
  if (hit && Date.now() - hit.ts < _CACHE_TTL) return hit.data as T;
  try {
    const response = await authorizedFetch(path, useCache ? {} : { cache: 'no-store' });
    if (!response.ok) return null;
    const data = (await response.json()) as T;
    // Cache only if the same user is still signed in; a response that landed after a user switch must not be stored for the next user.
    if (useCache && cacheScopeFor(token()) === scope) _cache.set(path, { data, ts: Date.now() });
    return data;
  } catch {
    return null;
  }
}

/** A list read: like adminGet, but a response that is not a list counts as a failed read, so a page shows its
 *  "could not load" state instead of crashing on an unexpected shape. */
export async function adminGetList<T>(path: string, useCache = true): Promise<T[] | null> {
  const data = await adminGet<unknown>(path, useCache);
  return Array.isArray(data) ? (data as T[]) : null;
}

export async function adminSend(
  path: string,
  method: 'POST' | 'PUT' | 'DELETE',
  body?: unknown
): Promise<boolean> {
  const response = await authorizedFetch(path, {
    method,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const ok = response.ok || response.status === 204;
  if (ok) invalidateAdminCache();
  return ok;
}

export type AdminSendResult = { ok: true } | { ok: false; message: string; status: number };

// Turns an RFC 7807 problem into one readable sentence. Field-level messages are used when
// there is no detail, so validation failures still say what to change.
export function problemText(problem: unknown, fallback: string): string {
  const body = (problem ?? {}) as { detail?: unknown; title?: unknown; errors?: Record<string, unknown> };
  if (typeof body.detail === 'string' && body.detail.trim()) return body.detail.trim();
  if (body.errors && typeof body.errors === 'object') {
    const messages = Object.values(body.errors).flat().filter((m): m is string => typeof m === 'string' && m.trim() !== '');
    if (messages.length) return [...new Set(messages)].slice(0, 3).join(' ');
  }
  if (typeof body.title === 'string' && body.title.trim()) return body.title.trim();
  return fallback;
}

// Guidance for failures that are not about the form's content: an ended session or a missing permission.
export function failureMessage(status: number, problem: unknown, fallback: string): string {
  if (status === 401) return 'Your session has ended. Sign in again, then retry the change.';
  if (status === 403) return 'Your account is not allowed to make this change. Ask an owner to check your access.';
  return problemText(problem, fallback);
}

// Like adminSend, but keeps the server's reason (problem detail) so the user can act on it.
export async function adminSendResult(
  path: string,
  method: 'POST' | 'PUT' | 'DELETE',
  body?: unknown
): Promise<AdminSendResult> {
  let response: Response;
  try {
    response = await authorizedFetch(path, { method, body: body === undefined ? undefined : JSON.stringify(body) });
  } catch {
    return { ok: false, message: 'Could not reach the server. Check your connection, then save again.', status: 0 };
  }
  if (response.ok || response.status === 204) { invalidateAdminCache(); return { ok: true }; }
  const problem = await response.json().catch(() => null);
  return { ok: false, message: failureMessage(response.status, problem, `The change was not saved (error ${response.status}). Check the fields, then save again.`), status: response.status };
}

export type AdminJsonResult<T> = { ok: true; value: T } | { ok: false; message: string; status: number };

// Like adminSendJson, but keeps the server's reason so the form can say what to change.
export async function adminSendJsonResult<T>(path: string, method: 'POST' | 'PUT', body?: unknown): Promise<AdminJsonResult<T>> {
  let response: Response;
  try {
    response = await authorizedFetch(path, { method, body: body === undefined ? undefined : JSON.stringify(body) });
  } catch {
    return { ok: false, message: 'Could not reach the server. Check your connection, then save again.', status: 0 };
  }
  if (!response.ok) {
    const problem = await response.json().catch(() => null);
    return { ok: false, message: failureMessage(response.status, problem, `The change was not saved (error ${response.status}). Check the fields, then save again.`), status: response.status };
  }
  invalidateAdminCache();
  return { ok: true, value: (await response.json()) as T };
}

export async function adminSendJson<T>(
  path: string,
  method: 'POST' | 'PUT',
  body?: unknown
): Promise<T | null> {
  const response = await authorizedFetch(path, {
    method,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (!response.ok) return null;
  const data = (await response.json()) as T;
  invalidateAdminCache();
  return data;
}

export async function adminPostJson<T>(path: string): Promise<T> {
  const response = await authorizedFetch(path, { method: 'POST' });
  if (!response.ok) {
    const problem = await response.json().catch(() => ({})) as { detail?: string; title?: string };
    throw Object.assign(new Error(problem.detail || problem.title || `Request failed (${response.status}). Please retry.`), { status: response.status });
  }
  invalidateAdminCache();
  return await response.json() as T;
}

export async function adminDelete(path: string): Promise<void> {
  const response = await authorizedFetch(path, { method: 'DELETE' });
  if (!response.ok) {
    const problem = await response.json().catch(() => ({})) as { detail?: string; title?: string };
    throw Object.assign(new Error(problem.detail || problem.title || `Delete failed (${response.status}). Please retry.`), { status: response.status });
  }
  invalidateAdminCache();
}

export type WorkQueueView = 'needs-action' | 'scheduled' | 'in-progress' | 'completed' | 'cancelled';
export type WorkQueueSource = 'all' | 'booking' | 'partner' | 'shift';

export interface WorkQueueItem {
  source: 'booking' | 'partner' | 'shift';
  id: string;
  reference: string;
  customerName: string;
  scheduledLocal: string;
  status: string;
  stateLabel: string;
  assigneeName: string | null;
  href: string;
  /** Shift items only: the visit identity and versions the Scheduler sends to assign or move it. */
  visit?: WorkQueueVisit | null;
  /** Bookings only: the booked service and its length. */
  service?: string | null;
  durationMinutes?: number | null;
}

export interface WorkQueueVisit {
  shiftId: string; startUtc: string; endUtc: string; originalStartUtc: string | null;
  exceptionId: string | null; extraExceptionId: string | null; status: number | null; visitEmployeeId: string | null;
  rosterVersion: string; assignmentVersion: string | null; isBranchMain: boolean; branchName: string | null;
  cleaningType: string | null; notes: string | null; offeredEmployeeId: string | null; offerRevision: number;
}

export interface WorkQueuePage {
  view: WorkQueueView;
  source: WorkQueueSource;
  items: WorkQueueItem[];
  total: number;
  counts: Record<WorkQueueView, number>;
}

/** One bounded page of the admin work queue. Null on any failure so callers can offer retry. */
export const adminWorkQueue = {
  page: async (params: { view: WorkQueueView; source: WorkQueueSource; q?: string; from?: string; to?: string; assignee?: string; skip: number; take: number }): Promise<WorkQueuePage | null> => {
    const qs = new URLSearchParams({ view: params.view, source: params.source, skip: String(params.skip), take: String(params.take) });
    // 'unassigned' is a sentinel for work with no employee; the server takes it as its own flag.
    if (params.assignee === 'unassigned') qs.set('unassigned', 'true'); else if (params.assignee) qs.set('assignee', params.assignee);
    if (params.q) qs.set('q', params.q);
    if (params.from) qs.set('from', params.from);
    if (params.to) qs.set('to', params.to);
    const page = await adminGet<WorkQueuePage>(`/api/v1/admin/work-queue?${qs.toString()}`, false);
    if (!page || !Array.isArray(page.items) || !Number.isInteger(page.total) || page.total < 0 || !page.counts) return null;
    return page;
  },
};

export const adminBookings = {
  list: (query = '') => adminGetList<Booking>(`/api/v1/admin/bookings${query}`),
  detail: (id: string) => adminGet<Booking>(`/api/v1/admin/bookings/${id}`, false),
  confirm: (id: string) => adminSend(`/api/v1/admin/bookings/${id}/confirm`, 'POST', {}),
  cancel: (id: string) => adminSend(`/api/v1/admin/bookings/${id}/cancel`, 'POST', {}),
  complete: (id: string) => adminSend(`/api/v1/admin/bookings/${id}/complete`, 'POST', {}),
  assign: (id: string, employeeId: string) =>
    adminSend(`/api/v1/admin/bookings/${id}/assign`, 'POST', { employeeId }),
  unassign: (id: string) => adminSend(`/api/v1/admin/bookings/${id}/unassign`, 'POST'),
  schedule: (date: string, employeeId: string) =>
    adminGetList<Booking>(`/api/v1/admin/schedule?date=${encodeURIComponent(date)}&employeeId=${encodeURIComponent(employeeId)}`, false),
};

export interface ServiceFields {
  slug: string;
  category: string;
  name: Record<string, string>;
  description: Record<string, string>;
  additionalInfo?: Record<string, string> | null;
  durationMinutes: number;
  priceNet: number;
  vatRatePercent: number;
  currency: string;
  isFeatured: boolean;
  sortOrder: number;
  icon?: string | null;
  imageUrl?: string | null;
}

export const adminServices = {
  list: (includeInactive = false) =>
    adminGetList<{ id: string; slug: string; category: string; name: { values: Record<string, string> }; description: { values: Record<string, string> }; additionalInfo: { values: Record<string, string> } | null; icon: string; imageUrl: string; durationMinutes: number; priceNet: number; vatRatePercent: number; isActive: boolean; isFeatured: boolean; sortOrder: number }>(
      `/api/v1/admin/services?includeInactive=${includeInactive}`
    ),
  create: (fields: ServiceFields): Promise<AdminSendResult> => adminSendResult('/api/v1/admin/services', 'POST', { fields }),
  update: (id: string, fields: ServiceFields, isActive: boolean): Promise<AdminSendResult> =>
    adminSendResult(`/api/v1/admin/services/${id}`, 'PUT', { fields, isActive }),
  remove: (id: string) => adminSend(`/api/v1/admin/services/${id}`, 'DELETE'),
  deleteInactive: (id: string) => adminDelete(`/api/v1/admin/services/${id}`),
  uploadImage: async (id: string, file: File): Promise<string | null> => {
    const t = token();
    const body = new FormData();
    body.append('file', file);
    const response = await fetch(`${API_URL}/api/v1/admin/services/${id}/image`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${t}` },
      body,
    });
    if (!response.ok) return null;
    const data = (await response.json()) as { imageUrl: string };
    return `${API_URL}${data.imageUrl}`;
  },
};

export const adminInvoices = {
  list: () => adminGetList<Invoice>('/api/v1/admin/invoices'),
  listForCustomer: (companyId: string) => adminGetList<Invoice>(`/api/v1/admin/invoices?companyId=${encodeURIComponent(companyId)}`, false),
  create: (bookingId: string) => adminSend('/api/v1/admin/invoices', 'POST', { bookingId }),
  markPaid: (id: string) =>
    adminSend(`/api/v1/admin/invoices/${id}/mark-paid`, 'POST', { paidAtUtc: new Date().toISOString() }),
  void: (id: string) => adminSend(`/api/v1/admin/invoices/${id}/void`, 'POST'),
  pdfUrl: (id: string) => `${API_URL}/api/v1/admin/invoices/${id}/pdf`,
};

export interface EmployeeFields {
  businessId?: string | null;
  email: string;
  firstName: string;
  lastName: string;
  phone: string;
  role: string;
  partnerCompanyId?: string | null;
  colorHex?: string | null;
  defaultHours: Record<string, { start?: string | null; end?: string | null }>;
  skills?: string[];
  serviceAreas?: string[];
  payRate?: number | null;
  certifications?: { name: string; expiresAtUtc?: string | null }[];
  notes?: string | null;
}

async function employeeMutation(path: string, body?: unknown): Promise<boolean> {
  const response = await authorizedFetch(path, { method: 'POST', body: body === undefined ? undefined : JSON.stringify(body) });
  if (!response.ok) {
    const problem = await response.json().catch(() => ({})) as { detail?: string; title?: string };
    throw new Error(problemText(problem, `The change was not saved (error ${response.status}). Check the fields, then save again.`));
  }
  invalidateAdminCache(); return true;
}

export const adminEmployees = {
  list: (includeInactive = false) => adminGetList<Employee>(`/api/v1/admin/employees${includeInactive ? '?includeInactive=true' : ''}`, false),
  create: (fields: EmployeeFields) => employeeMutation('/api/v1/admin/employees', { fields }),
  reactivate: (id: string) => employeeMutation(`/api/v1/admin/employees/${id}/reactivate`),
  update: (id: string, fields: EmployeeFields, isActive: boolean): Promise<AdminSendResult> =>
    adminSendResult(`/api/v1/admin/employees/${id}`, 'PUT', { fields, isActive }),
  deactivate: (id: string): Promise<AdminSendResult> => adminSendResult(`/api/v1/admin/employees/${id}/deactivate`, 'POST'),
  deleteInactive: (id: string) => adminDelete(`/api/v1/admin/employees/${id}`),
  invite: async (id: string): Promise<{ email: string; keycloakUserId: string; status: 'Sent' | 'AlreadySent'; sentUtc: string }> => {
    const response = await authorizedFetch(`/api/v1/admin/employees/${id}/invite`, { method: 'POST' });
    if (!response.ok) {
      const problem = await response.json().catch(() => ({})) as { detail?: string; title?: string };
      throw new Error(problem.detail || problem.title || `Invitation failed (${response.status}).`);
    }
    invalidateAdminCache(); return response.json();
  },
};

export interface AgreementSignerDto {
  id: string; name: string; email: string; status: string; token: string;
}
export interface AgreementListItem {
  hasSignedEvidence?: boolean;
  companyId?: string;
  companyName?: string;
  employeeId?: string | null;
  employeeName?: string | null;
  id: string; title: string; code: string; status: string; isActive: boolean; signerCount: number; signedCount: number; createdUtc: string;
}
export interface AgreementDetail extends AgreementListItem {
  signers: AgreementSignerDto[];
  completedUtc: string | null;
}

export const adminTenant = {
  get: () => adminGet<{ companyName: string; timeZoneId?: string }>('/api/v1/admin/tenant'),
};

// Parse RFC 7807 problem details into a single human-readable message, so the
// create form can show *why* creation failed instead of a generic "Failed".
async function agreementCreateError(response: Response): Promise<string> {
  try {
    const body = (await response.json()) as { title?: string; detail?: string; errors?: Record<string, string[]> };
    if (body.errors) {
      const first = Object.values(body.errors).flat()[0];
      if (first) return first;
    }
    // The detail explains what to change; the title is only a category.
    if (body.detail) return body.detail;
    if (body.title) return body.title;
  } catch {
    // fall through
  }
  return `The agreement was not created (error ${response.status}). Check the fields and the PDF, then create it again.`;
}

export const adminAgreements = {
  list: () => adminGetList<AgreementListItem>('/api/v1/admin/agreements'),
  /** Agreements with employees, such as freelancer contracts. */
  listEmployees: () => adminGetList<AgreementListItem>('/api/v1/admin/agreements?party=employee', false),
  /** One employee's agreements, for the employee's Agreements tab. */
  listForEmployee: (employeeId: string) => adminGetList<AgreementListItem>(`/api/v1/admin/agreements?employeeId=${encodeURIComponent(employeeId)}`, false),
  listForCustomer: (companyId: string) => adminGetList<AgreementListItem>(`/api/v1/admin/agreements?companyId=${encodeURIComponent(companyId)}`, false),
  get: (id: string) => adminGet<AgreementDetail>(`/api/v1/admin/agreements/${id}`),
  create: async (title: string, party: { companyId: string } | { employeeId: string }, pdf: File, signers: { name: string; email: string }[]):
    Promise<{ ok: true; data: AgreementDetail } | { ok: false; error: string }> => {
    const form = new FormData();
    form.append('title', title);
    if ('employeeId' in party) form.append('employeeId', party.employeeId); else form.append('companyId', party.companyId);
    form.append('pdf', pdf);
    form.append('signersJson', JSON.stringify(signers));
    const t = token();
    const response = await fetch(`${API_URL}/api/v1/admin/agreements`, {
      method: 'POST', headers: { Authorization: `Bearer ${t}` }, body: form,
    });
    if (response.ok) {
      invalidateAdminCache();
      return { ok: true, data: (await response.json()) as AgreementDetail };
    }
    return { ok: false, error: await agreementCreateError(response) };
  },
  addSigner: (id: string, name: string, email: string) =>
    adminSend(`/api/v1/admin/agreements/${id}/signers`, 'POST', { name, email }),
  removeSigner: (id: string, signerId: string) =>
    adminSend(`/api/v1/admin/agreements/${id}/signers/${signerId}`, 'DELETE'),
  cancel: (id: string) => adminSend(`/api/v1/admin/agreements/${id}/cancel`, 'POST'),
  activate: (id: string) => adminSend(`/api/v1/admin/agreements/${id}/activate`, 'POST'),
  deactivate: (id: string) => adminSend(`/api/v1/admin/agreements/${id}/deactivate`, 'POST'),
  deleteInactive: (id: string, confirmSigned = false) => adminDelete(`/api/v1/admin/agreements/${id}${confirmSigned ? '?confirmSigned=true' : ''}`),
  // A preview without both lists counts as a failed read, so the page reports it instead of crashing.
  legacyRepairPreview: async () => {
    const preview = await adminGet<LegacyAgreementRepairPreview>('/api/v1/admin/agreements/legacy-repairs');
    return preview && Array.isArray(preview.agreements) && Array.isArray(preview.companies) ? preview : null;
  },
  repairLegacyCompany: async (agreementId: string, companyId: string, expectedVersion: string): Promise<{ ok: boolean; error?: string }> => {
    const response = await authorizedFetch(`/api/v1/admin/agreements/${agreementId}/repair-company`, {
      method: 'POST', body: JSON.stringify({ companyId, expectedVersion }),
    });
    if (response.ok) { invalidateAdminCache(); return { ok: true }; }
    const body = await response.json().catch(() => ({})) as { detail?: string; title?: string };
    return { ok: false, error: body.detail || body.title || `Repair failed (${response.status}).` };
  },
  /** Moves a company agreement to the active employee with this email. Signed copies, signatures and links stay. */
  moveToEmployee: (agreementId: string, employeeEmail: string): Promise<AdminSendResult> =>
    adminSendResult(`/api/v1/admin/agreements/${agreementId}/move-to-employee`, 'POST', { employeeEmail }),
  documentUrl: (id: string) => `${API_URL}/api/v1/admin/agreements/${id}/document`,
  downloadDocument: async (id: string): Promise<void> => {
    const t = token();
    const response = await fetch(`${API_URL}/api/v1/admin/agreements/${id}/document`, {
      headers: { Authorization: `Bearer ${t}` },
    });
    if (!response.ok) return;
    const blob = await response.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `agreement-${id}.pdf`;
    a.click();
    URL.revokeObjectURL(url);
  },
};

export interface LegacyAgreementRepairCandidate {
  agreementId: string;
  title: string;
  status: string;
  missingCompanyId: string;
  expectedVersion: string;
  createdUtc: string;
}

export interface LegacyAgreementRepairPreview {
  agreements: LegacyAgreementRepairCandidate[];
  companies: Company[];
}

export async function downloadInvoicePdf(id: string): Promise<void> {
  const t = token();
  const response = await fetch(adminInvoices.pdfUrl(id), {
    headers: { Authorization: `Bearer ${t}` },
  });
  if (!response.ok) return;
  const blob = await response.blob();
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `invoice-${id}.pdf`;
  a.click();
  URL.revokeObjectURL(url);
}

// ---------- Companies and Branches ----------
export interface Company {
  /** This company's key pickup or handover fee, excl. VAT. Null: the default fee applies. */
  keyRequestFeeNet?: number | null;
  /** Added, excl. VAT, to a visit made Deep. Null: not set, so visits cannot be made Deep. */
  deepCleaningPriceNet?: number | null;
  /** Added, excl. VAT, to a visit made SuperDeep. Null: not set, so visits cannot be made SuperDeep. */
  superDeepCleaningPriceNet?: number | null;
  isPartnerEnabled?: boolean;
  isQualityCycleEnabled?: boolean;
  qualityCycleTemplateId?: string | null;
  id: string;
  businessId: string;
  name: string;
  contactName?: string | null;
  contactEmail?: string | null;
  contactPhone?: string | null;
  notes?: string | null;
  isActive: boolean;
}

export interface Branch {
  roomCount?: number | null;
  bedCount?: number | null;
  sizeM2?: number | null;
  priceNet?: number | null;
  vatRatePercent?: number | null;
  estimatedDurationMinutes?: number | null;
  pricingVersion?: number;
  pricingReady?: boolean;
  quoteRequestedUtc?: string | null;
  quoteRejectedUtc?: string | null;
  quoteRejectionReason?: string | null;
  // Dated price history; the current price is the version in force today.
  priceVersions?: { effectiveFrom: string; mode: string; priceNet: number; vatRatePercent: number; durationMinutes: number }[] | null;
  // What one partner cleaning costs: the visit price, or the hourly rate for the estimated hours. Null for a monthly fee.
  cleaningPriceNet?: number | null;
  pricingMode?: 'PerOccurrence' | 'Hourly' | 'Monthly' | null;
  // Partner listing only: the company's deep and super deep cleaning prices, null when not set.
  deepCleaningPriceNet?: number | null;
  superDeepCleaningPriceNet?: number | null;
  id: string;
  companyId: string;
  name: string;
  street?: string | null;
  postalCode?: string | null;
  city?: string | null;
  country?: string | null;
  contactPhone?: string | null;
  contactEmail?: string | null;
  isActive: boolean;
}

export interface CompanyDetail {
  company: Company;
  branches: Branch[];
}

// ---------- Shifts ----------
export type TimeRange = {
  start: string; // HH:mm
  end: string;   // HH:mm
};

// System.Text.Json serializes enums as numbers by default (no JsonStringEnumConverter),
// so the wire values are 0..6 matching the server enum's declaration order.
export const ShiftScheduleType = {
  DailySameTime: 0,
  DailyDifferentTime: 1,
  Weekly: 2,
  BiWeekly: 3,
  OnCallFlexible: 4,
  Monthly: 5,
  OneTime: 6,
} as const;

export type ShiftScheduleType =
  (typeof ShiftScheduleType)[keyof typeof ShiftScheduleType];

export interface ShiftSchedule {
  type: ShiftScheduleType;
  dailyStart?: string | null;
  dailyEnd?: string | null;
  dailyTimes?: Record<string, TimeRange> | null;
  weeklyDay?: number | null;
  weeklyDays?: number[] | null;
  weeklyStart?: string | null;
  weeklyEnd?: string | null;
  biWeeklyWeekParity?: number | null;
  biWeeklyDay?: number | null;
  biWeeklyStart?: string | null;
  biWeeklyEnd?: string | null;
  monthlyDay?: number | null;
  monthlyStart?: string | null;
  monthlyEnd?: string | null;
  oneTimeDate?: string | null; // YYYY-MM-DD, tenant local calendar date
  oneTimeStart?: string | null; // HH:mm
  oneTimeEnd?: string | null; // HH:mm
}

export interface Shift {
  id: string;
  companyId: string;
  branchId: string;
  name: string;
  schedule: ShiftSchedule;
  notes?: string | null;
  isActive: boolean;
  validFrom?: string | null;
  validUntil?: string | null;
  qualityCycleTemplateId?: string | null;
  /** The shift's own contract price: 0 = monthly fee, 1 = price per completed visit. Null: the branch price applies. */
  pricingMode?: number | null;
  rateNet?: number | null;
  vatRatePercent?: number | null;
  /** One-time visit whose checklist has been submitted. */
  isCompleted?: boolean;
  /** A property's main visit shift: visits are added with Add visit and numbered. */
  isBranchMain?: boolean;
  /** On a main visit shift: the employee each new visit is offered to. */
  defaultEmployeeId?: string | null;
}

export interface ShiftAssignment {
  id: string;
  shiftId: string;
  employeeId: string;
  assignedAtUtc: string;
  isActive: boolean;
  note?: string | null;
}

export interface VisitAssigneesInput {
  originalStartUtc: string | null; extraExceptionId: string | null;
  mode: number; employeeIds: string[]; reason: string; rosterVersion: string;
  assignmentVersion: string | null; fromThisDate: boolean; preview: boolean;
}
export interface ScheduleVisit {
  shiftId: string; shiftName: string; startUtc: string; endUtc: string;
  // Set on the employee schedule only; the overlap audit sends the four fields above.
  exceptionId?: string | null; companyName?: string | null; branchName?: string | null; address?: string | null;
  /** completed, in-progress, scheduled or needs-action (the API's work-queue view names), or Offered. */
  workStatus?: string | null;
  visitNotes?: string | null; visitNumber?: number | null;
  /** This employee's checklist for the visit: ticked items and all items. Null before a checklist exists. */
  checklistDone?: number | null; checklistTotal?: number | null;
  // Identity and versions for moving or reassigning the visit from the calendar.
  originalStartUtc?: string | null; extraExceptionId?: string | null;
  /** Normal, Deep or SuperDeep. Deep and SuperDeep add the company's price for that type to the visit. */
  cleaningType?: string | null; companyId?: string | null;
  /** 1 moved, 4 manual (extra) visit; null for an unchanged scheduled visit. */
  status?: number | null;
  /** The employee stored on the visit's change record; a move sends it back unchanged. */
  visitEmployeeId?: string | null;
  assigneeIds?: string[]; rosterVersion?: string; assignmentVersion?: string | null;
  isBranchMain?: boolean; isPartnerBooking?: boolean;
  /** Why the calendar cannot move this visit; null when it can (a not-started visit on a past day still can). */
  moveLockReason?: string | null;
  /** Why the visit cannot be given to another employee, e.g. a past visit; null when it can. */
  reassignLockReason?: string | null;
  /** A work order visit offered to this employee who has not accepted it yet; it can be offered to someone else with its OfferRevision. */
  offerPending?: boolean; offerRevision?: number | null;
}
export interface EmployeeDaySchedule { employeeId: string; localDay: string; visits: ScheduleVisit[] }
export interface OverlapFinding { employeeId: string; earlier: ScheduleVisit; later: ScheduleVisit }
export interface VisitAssignmentResult { employeeIds: string[]; message: string; preview: boolean }
/** One line of a work order's history: who changed what, and each field before and after. */
export interface ActivityChange { record: string; kind: 'Added' | 'Changed' | 'Removed' | string; field: string; before: string | null; after: string | null; visitStartUtc: string | null }
export interface ActivityEntry { id: string; occurredUtc: string; actorName: string; actorRole: string; action: string; summary: string; reason: string | null; visitStartUtc: string | null; changes: ActivityChange[] }
export interface ActivityPage { items: ActivityEntry[]; nextBeforeUtc: string | null }
/** One line of the app-wide activity log: a sign-in or any change, by anyone. */
export interface ActivityFeedItem extends ActivityEntry { actorEmployeeId: string | null; sessionId: string | null; area: string; subjectId: string; device: string | null }
export interface ActivitySessionInfo { signedInUtc: string; lastActiveUtc: string; device: string }
export interface ActivityFeedPage { items: ActivityFeedItem[]; next: string | null; sessions: Record<string, ActivitySessionInfo> }
export interface ActivityFeedFilters { employeeId?: string | null; role?: string | null; area?: string | null; sessionId?: string | null; fromUtc?: string | null; toUtc?: string | null; q?: string | null }

export const adminActivity = {
  /** The newest entries first, 50 at a time; pass the previous page's `next` as `cursor` for older ones. */
  list: (filters: ActivityFeedFilters, cursor?: string | null) => {
    const query = new URLSearchParams({ limit: '50' });
    for (const [key, value] of Object.entries(filters)) if (value) query.set(key, value);
    if (cursor) query.set('cursor', cursor);
    return adminGet<ActivityFeedPage>(`/api/v1/admin/activity?${query}`, false);
  },
};

export interface ShiftOccurrence {
  startUtc: string;
  endUtc: string;
  exceptionId?: string | null;
  originalStartUtc?: string | null;
  status?: number | null;
  reason?: string | null;
  employeeId?: string | null;
  assigneeIds?: string[]; assignmentSource?: string; assignmentMode?: number | null;
  assignmentVersion?: string | null; overrideEmployeeIds?: string[];
  assignmentReason?: string | null; rosterVersion?: string; canAssign?: boolean; assignmentLockReason?: string | null;
  // Set for visits of a property's main visit shift only.
  visitNumber?: number | null; visitSource?: string | null; visitNotes?: string | null; visitCleaningType?: string | null;
  offeredEmployeeId?: string | null; offerRevision?: number | null; isPartnerBooking?: boolean;
  /** A manually created visit that was cancelled; it can be restored. */
  isCancelledManualVisit?: boolean;
  // Work state from the visit's quality forms: completed, in-progress, scheduled or needs-action. Null when cancelled.
  workStatus?: string | null;
}

/** A visit on a property's main shift. It carries no price: the price comes from the property. */
export interface BranchVisit {
  id: string; shiftId: string; branchId: string; number: number; source: string; startUtc: string; endUtc: string;
  fromDate: string; toDate: string; notes?: string | null; employeeId?: string | null; offeredEmployeeId?: string | null;
  offerRevision: number; partnerRequestId?: string | null; status: 'Unassigned' | 'Offered' | 'Assigned'; cleaningType: string; timeZoneId: string;
}
export interface AddBranchVisitInput {
  branchId: string; fromDate: string; toDate: string; startTime: string; endTime: string;
  notes: string | null; employeeId: string | null; useDefaultEmployee: boolean; cleaningType: string;
}

export interface ShiftOccurrenceExceptionInput {
  id?: string | null;
  originalStartUtc?: string | null;
  startUtc: string;
  endUtc: string;
  status: number;
  reason: string;
  employeeId?: string | null;
  /** Instructions for this visit only. Omitted keeps them; an empty value clears them. */
  notes?: string | null;
}

export interface VisitMoveInput extends Omit<ShiftOccurrenceExceptionInput, 'reason' | 'notes'> { shiftId: string }

export interface ShiftConflictDetail { shiftId: string; shiftName: string; startUtc: string; endUtc: string; recurrence?: string; openEnded?: boolean }

// Overlap refusals carry the clashing shift so the assignment dialog can offer a fix.
export class VisitConflictError extends Error {
  constructor(message: string, public readonly conflicts: ShiftConflictDetail[]) { super(message); this.name = 'VisitConflictError'; }
}

export async function occurrenceRequest<T>(path: string, method: 'PUT' | 'DELETE' | 'POST', body?: unknown): Promise<T> {
  const response = await authorizedFetch(path, { method, cache: 'no-store',
    ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  if (!response.ok) {
    const problem = await response.json().catch(() => null);
    const message = problemText(problem, 'Could not update this visit. Please retry.');
    const conflicts = Array.isArray(problem?.conflicts) ? problem.conflicts as ShiftConflictDetail[] : [];
    if (response.status === 409 && conflicts.length > 0) throw new VisitConflictError(message, conflicts);
    throw new Error(message);
  }
  invalidateAdminCache();
  return method === 'DELETE' ? undefined as T : await response.json() as T;
}

// Assignment failures must reach the UI; the generic admin boolean helpers are
// retained for other pages. Roster reads bypass their 30-second in-memory cache.
async function shiftAssignmentRequest<T>(path: string, method = 'GET', body?: unknown): Promise<T> {
  const operation = method === 'GET' ? 'load assignments' : method === 'DELETE' ? 'remove employee' : 'assign employee';
  let response: Response;
  try {
    response = await authorizedFetch(path, { method, cache: 'no-store',
      ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  } catch {
    throw new Error(`Could not confirm the operation. Refresh assignments before retrying to ${operation}.`);
  }
  if (!response.ok) {
    const problem = await response.json().catch(() => null);
    throw new Error(response.status < 500 ? problemText(problem, `Could not ${operation}. Please retry.`) : `Could not ${operation}. Please retry.`);
  }
  if (method !== 'GET') { invalidateAdminCache(); return undefined as T; }
  try {
    const data = await response.json();
    if (!Array.isArray(data) || data.some(a => !a || typeof a.employeeId !== 'string' || typeof a.isActive !== 'boolean')) throw new Error('The assigned employees could not be read. Refresh the page to retry.');
    return data as T;
  }
  catch { throw new Error('Could not load assignments. Please retry.'); }
}

// One request for every shift's active assignment count, so the shift list never fans out per shift.
// Active assignee names for the shifts on one page, so the Employees column can name them.
async function shiftAssigneeNames(shiftIds: string[]): Promise<Record<string, string[]>> {
  if (shiftIds.length === 0) return {};
  const response = await authorizedFetch(`/api/v1/admin/shifts/assignee-names?shiftIds=${encodeURIComponent(shiftIds.join(','))}`, { cache: 'no-store' });
  if (!response.ok) throw new Error('Could not load assignees. Refresh the page to retry.');
  return (await response.json()) as Record<string, string[]>;
}

async function shiftAssignmentCounts(): Promise<Record<string, number>> {
  let response: Response;
  try { response = await authorizedFetch('/api/v1/admin/shifts/assignment-counts', { cache: 'no-store' }); }
  catch { throw new Error('Could not load employee counts. Refresh the page to retry.'); }
  if (!response.ok) throw new Error('Could not load employee counts. Refresh the page to retry.');
  const data = await response.json().catch(() => null);
  if (!data || typeof data !== 'object' || Array.isArray(data) || Object.values(data).some(value => typeof value !== 'number'))
    throw new Error('Could not load employee counts. Refresh the page to retry.');
  return data as Record<string, number>;
}

export type ShiftTab = 'active' | 'completed' | 'inactive';
export interface ShiftPageResult { items: Shift[]; total: number; counts: { active: number; completed: number; inactive: number } }
export const adminShifts = {
  // One page of one tab, with counts for every tab. Never cached, so a save is visible in the counts at once.
  page: (params: { tab: ShiftTab; skip: number; take: number; companyId?: string | null; scheduleType?: string | null }) => {
    const query = new URLSearchParams({ tab: params.tab, skip: String(params.skip), take: String(params.take) });
    if (params.companyId) query.set('companyId', params.companyId);
    if (params.scheduleType) query.set('scheduleType', params.scheduleType);
    return adminGet<ShiftPageResult>(`/api/v1/admin/shifts/page?${query.toString()}`, false);
  },
  list: (companyId?: string, branchId?: string, includeInactive = false, useCache = true) => {
    const query = new URLSearchParams();
    if (companyId) query.set('companyId', companyId);
    if (branchId) query.set('branchId', branchId);
    if (includeInactive) query.set('includeInactive', 'true');
    const suffix = query.toString();
    return adminGetList<Shift>(`/api/v1/admin/shifts${suffix ? `?${suffix}` : ''}`, useCache);
  },
  listForCustomer: (companyId: string) => adminGetList<Shift>(`/api/v1/admin/shifts?companyId=${encodeURIComponent(companyId)}&includeInactive=true`, false),
  // `fresh` bypasses the response cache, for a shift the admin is about to act on.
  get: (id: string, fresh = false) => adminGet<Shift>(`/api/v1/admin/shifts/${id}`, !fresh),
  create: (fields: unknown) => adminSendJsonResult<Shift>('/api/v1/admin/shifts', 'POST', fields),
  update: (id: string, fields: unknown) =>
    adminSendJsonResult<Shift>(`/api/v1/admin/shifts/${id}`, 'PUT', fields),
  setQualityCycleTemplate: (id: string, templateId: string | null) => adminSendJson<Shift>(`/api/v1/admin/shifts/${id}/quality-cycle-template`, "PUT", { templateId }),
  deactivate: (id: string) => adminSend(`/api/v1/admin/shifts/${id}/deactivate`, 'POST'),
  reactivate: (id: string) => adminSendJson<Shift>(`/api/v1/admin/shifts/${id}/reactivate`, 'POST'),
  deleteInactive: (id: string) => adminDelete(`/api/v1/admin/shifts/${id}`),
  assignmentCounts: shiftAssignmentCounts,
  assigneeNames: shiftAssigneeNames,
  employeeSchedule: (fromDate: string, toDate: string) =>
    adminGetList<EmployeeDaySchedule>(`/api/v1/admin/shifts/employee-schedule?from=${fromDate}T00:00:00Z&to=${toDate}T00:00:00Z`, false),
  overlapAudit: (fromDate: string, toDate: string) =>
    adminGetList<OverlapFinding>(`/api/v1/admin/shifts/overlap-audit?from=${fromDate}T00:00:00Z&to=${toDate}T00:00:00Z`, false),
  assignments: (id: string) =>
    shiftAssignmentRequest<ShiftAssignment[]>(`/api/v1/admin/shifts/${id}/assignments`),
  assign: (id: string, employeeId: string) =>
    shiftAssignmentRequest<void>(`/api/v1/admin/shifts/${id}/assignments`, 'POST', { employeeId }),
  unassign: (id: string, employeeId: string) =>
    shiftAssignmentRequest<void>(`/api/v1/admin/shifts/${id}/assignments/${employeeId}`, 'DELETE'),
  /** The work order's history, newest first. Administrators only. Null when it could not be loaded. */
  activity: (id: string, options: { visitStartUtc?: string | null; beforeUtc?: string | null } = {}) => {
    const query = new URLSearchParams({ limit: '30' });
    if (options.visitStartUtc) query.set('visitStartUtc', options.visitStartUtc);
    if (options.beforeUtc) query.set('beforeUtc', options.beforeUtc);
    return adminGet<ActivityPage>(`/api/v1/admin/shifts/${id}/activity?${query}`, false);
  },
  occurrences: (id: string, fromUtc: string, toUtc: string) =>
    adminGetList<ShiftOccurrence>(
      `/api/v1/admin/shifts/${id}/occurrences?from=${encodeURIComponent(fromUtc)}&to=${encodeURIComponent(toUtc)}`
    ),
  setVisitAssignees: (id: string, fields: VisitAssigneesInput) =>
    occurrenceRequest<VisitAssignmentResult>(`/api/v1/admin/shifts/${id}/visit-assignees`, 'PUT', fields),
  saveOccurrenceException: (id: string, fields: ShiftOccurrenceExceptionInput) =>
    occurrenceRequest<ShiftOccurrence>(`/api/v1/admin/shifts/${id}/occurrence-exceptions`, 'PUT', fields),
  /** Moves one employee's own visits to new times together: all are checked against each other and saved, or none are. */
  reorderVisits: (body: { employeeId: string; moves: VisitMoveInput[]; reason: string }) =>
    occurrenceRequest<ShiftOccurrence[]>('/api/v1/admin/shifts/visit-order', 'POST', body),
  deleteOccurrenceException: (id: string, exceptionId: string) =>
    occurrenceRequest<void>(`/api/v1/admin/shifts/${id}/occurrence-exceptions/${exceptionId}`, 'DELETE'),
  /** Cancels a manually created visit. Status 2 = customer cancelled, 3 = company cancelled. It can be restored. */
  cancelVisit: (id: string, visitId: string, body: { status: number; reason: string }) =>
    occurrenceRequest<ShiftOccurrence>(`/api/v1/admin/shifts/${id}/visits/${visitId}/cancel`, 'POST', body),
  restoreVisit: (id: string, visitId: string) =>
    occurrenceRequest<ShiftOccurrence>(`/api/v1/admin/shifts/${id}/visits/${visitId}/restore`, 'POST'),
};

export const adminBranchVisits = {
  add: (fields: AddBranchVisitInput) => adminSendJsonResult<BranchVisit>('/api/v1/admin/branch-visits', 'POST', fields),
  setDefaultEmployee: (shiftId: string, employeeId: string | null) =>
    adminSendJsonResult<{ shiftId: string; defaultEmployeeId?: string | null }>(`/api/v1/admin/branch-visits/shifts/${shiftId}/default-employee`, 'PUT', { employeeId }),
  setEmployee: (shiftId: string, visitId: string, employeeId: string | null, offerRevision: number) =>
    adminSendJsonResult<BranchVisit>(`/api/v1/admin/branch-visits/shifts/${shiftId}/visits/${visitId}/employee`, 'PUT', { employeeId, offerRevision }),
  setCleaningType: (shiftId: string, visitId: string, cleaningType: string) =>
    adminSendJsonResult<BranchVisit>(`/api/v1/admin/branch-visits/shifts/${shiftId}/visits/${visitId}/cleaning-type`, 'PUT', { cleaningType }),
  /** Any visit of a shift, found by its current start; exceptionId names its record when it has one. */
  setScheduledCleaningType: (shiftId: string, startUtc: string, cleaningType: string, exceptionId: string | null) =>
    adminSendJsonResult<{ shiftId: string; startUtc: string; cleaningType: string }>(`/api/v1/admin/branch-visits/shifts/${shiftId}/cleaning-type`, 'PUT', { startUtc, cleaningType, exceptionId }),
};

// Keep company/branch failures visible without changing legacy helper semantics.
async function companyRequest<T>(path: string, method: 'POST' | 'PUT', body: unknown): Promise<T> {
  const response = await authorizedFetch(path, { method, body: JSON.stringify(body) });
  if (!response.ok) {
    const problem = await response.json().catch(() => null);
    throw new Error(response.status < 500 ? problemText(problem, 'Could not save. Please retry.') : 'Could not save. Please retry.');
  }
  const result = await response.json() as T;
  invalidateAdminCache();
  return result;
}

export type CompanyRemovalSummary = {
  branches: number; shifts: number; shiftsWithChecklists: number; invoices: number; paidInvoices: number;
  agreements: number; checklistSubmissions: number; partnerRequests: number; partnerAccounts: number; templates: number; leads: number;
};
export type CompanyRemovalRequest = { branches: boolean; shifts: boolean; invoices: boolean; confirmPaidInvoices: boolean };
export type CompanyRemovalResult = { shiftsRemoved: number; placesRemoved: number; invoicesRemoved: number; companyRemoved: boolean };

export const adminCompanies = {
  /** Sets the company's own key request fee, excl. VAT; null clears it so the default applies. */
  setKeyRequestFee: (id: string, feeNet: number | null): Promise<AdminSendResult> =>
    adminSendResult(`/api/v1/admin/companies/${id}/key-request-fee`, 'PUT', { feeNet }),
  /** Sets the company's deep cleaning price, excl. VAT; null clears it, so no visit can be made Deep. */
  setDeepCleaningPrice: (id: string, priceNet: number | null): Promise<AdminSendResult> =>
    adminSendResult(`/api/v1/admin/companies/${id}/deep-cleaning-price`, 'PUT', { priceNet }),
  /** Sets the company's super deep cleaning price, excl. VAT; null clears it, so no visit can be made SuperDeep. */
  setSuperDeepCleaningPrice: (id: string, priceNet: number | null): Promise<AdminSendResult> =>
    adminSendResult(`/api/v1/admin/companies/${id}/super-deep-cleaning-price`, 'PUT', { priceNet }),
  list: (search = '', skip = 0, take = 100, status: 'all' | 'active' | 'inactive' = 'all') =>
    adminGet<{ items: Company[]; total: number }>(
      `/api/v1/admin/companies?search=${encodeURIComponent(search)}&skip=${skip}&take=${take}&status=${status}`,
      false
    ),
  summary: () => adminGet<{ all: number; active: number; inactive: number }>('/api/v1/admin/companies/summary', false),
  listAll: async (): Promise<Company[] | null> => {
    const records: Company[] = [];
    const ids = new Set<string>();
    let expectedTotal: number | undefined;
    for (let skip = 0; ; ) {
      let page: { items: Company[]; total: number };
      try {
        const response = await authorizedFetch(`/api/v1/admin/companies?search=&skip=${skip}&take=100`, { cache: 'no-store' });
        if (!response.ok) return null;
        page = await response.json();
      } catch { return null; }
      if (!page || !Array.isArray(page.items) || !Number.isInteger(page.total) || page.total < 0) return null;
      expectedTotal ??= page.total;
      if (page.total !== expectedTotal) return null;
      for (const item of page.items) {
        if (!item || typeof item.id !== 'string' || typeof item.isActive !== 'boolean' || ids.has(item.id)) return null;
        ids.add(item.id); records.push(item);
      }
      skip += page.items.length;
      if (skip >= expectedTotal) return skip === expectedTotal ? records : null;
      if (page.items.length === 0) return null;
    }
  },
  get: (id: string) => adminGet<CompanyDetail>(`/api/v1/admin/companies/${id}`),
  create: (body: {
    isPartnerEnabled?: boolean;
    isQualityCycleEnabled?: boolean;
    qualityCycleTemplateId?: string | null;
    businessId: string;
    name: string;
    contactName?: string;
    contactEmail?: string;
    contactPhone?: string;
    notes?: string;
  }) => companyRequest<Company>('/api/v1/admin/companies', 'POST', body),
  update: (
    id: string,
    body: {
      isPartnerEnabled?: boolean;
      isQualityCycleEnabled?: boolean;
      qualityCycleTemplateId?: string | null;
      businessId: string;
      name: string;
      contactName?: string;
      contactEmail?: string;
      contactPhone?: string;
      notes?: string;
      isActive: boolean;
    }
  ) => companyRequest<Company>(`/api/v1/admin/companies/${id}`, 'PUT', { id, ...body }),
  deactivate: (id: string) => adminSend(`/api/v1/admin/companies/${id}/deactivate`, 'POST'),
  deleteInactive: (id: string) => adminDelete(`/api/v1/admin/companies/${id}`),
  clearRelated: (id: string, deleteSignedAgreements = false) => adminPostJson<{ shiftsDeleted: number; employeesUnassigned: number; branchesDeleted: number; invoicesVoided: number; partnerRecordsDeleted: number; agreementsDeleted: number }>(`/api/v1/admin/companies/${id}/clear-related?deleteSignedAgreements=${deleteSignedAgreements}`),
  removalSummary: (id: string) => adminGet<CompanyRemovalSummary>(`/api/v1/admin/companies/${id}/removal-summary`, false),
  // Throws with the server's reason on a refusal, so the dialog shows it and stays open.
  remove: async (id: string, body: CompanyRemovalRequest) => {
    const result = await adminSendJsonResult<CompanyRemovalResult>(`/api/v1/admin/companies/${id}/remove`, 'POST', body);
    if (!result.ok) throw Object.assign(new Error(result.message), { status: result.status });
    return result.value;
  },
};

export const adminBranches = {
  create: (
    companyId: string,
    body: {
      name: string;
      street?: string;
      postalCode?: string;
      city?: string;
      country?: string;
      contactPhone?: string;
      contactEmail?: string;
      roomCount?: number | null; bedCount?: number | null; sizeM2?: number | null; priceNet?: number | null; vatRatePercent?: number | null; estimatedDurationMinutes?: number | null;
    }
  ) => companyRequest<Branch>(`/api/v1/admin/companies/${companyId}/branches`, 'POST', { companyId, ...body }),
  update: (
    id: string,
    body: {
      name: string;
      street?: string;
      postalCode?: string;
      city?: string;
      country?: string;
      contactPhone?: string;
      contactEmail?: string;
      roomCount?: number | null; bedCount?: number | null; sizeM2?: number | null; priceNet?: number | null; vatRatePercent?: number | null; estimatedDurationMinutes?: number | null;
      isActive: boolean;
    }
  ) => adminSendJson<Branch>(`/api/v1/admin/companies/branches/${id}`, 'PUT', { id, ...body }),
  deactivate: (id: string) => adminSend(`/api/v1/admin/companies/branches/${id}/deactivate`, 'POST'),
  deleteInactive: (id: string) => adminDelete(`/api/v1/admin/companies/branches/${id}`),
};
