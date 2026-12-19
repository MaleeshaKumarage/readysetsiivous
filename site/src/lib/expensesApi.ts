import { adminGetList, adminSendJsonResult, authorizedFetch, failureMessage, invalidateAdminCache, type AdminJsonResult } from './adminApi';

export type ExpenseKind = 'Company' | 'Personal';
export type ExpensePaidBy = 'Employee' | 'Company';
export type ExpenseStatus = 'Submitted' | 'Approved' | 'Rejected' | 'Reimbursed';
export const EXPENSE_CATEGORIES = ['Supplies', 'Travel', 'Parking', 'Tools', 'Phone', 'Other'] as const;
export const CATEGORY_LABELS: Record<string, string> = {
  Supplies: 'Supplies', Travel: 'Travel & fuel', Parking: 'Parking', Tools: 'Tools & equipment', Phone: 'Phone', Other: 'Other',
};
/** VAT rates offered on the form. Amounts are entered with VAT; the server works out the VAT and net amounts. */
export const VAT_RATES = ['25.5', '14', '13.5', '10', '0'] as const;

export interface ExpenseReceipt { id: string; extension: string; fileName: string }
export interface ExpenseChange { atUtc: string; byName: string; what: string }
/** One expense. paidOn is the day the payment was made; the ledger counts the expense in that month. */
export interface Expense {
  id: string; employeeId: string | null; employeeName: string | null; paidOn: string; amountGross: number; vatRatePercent: number;
  vatAmount: number; netAmount: number; category: string; description: string; kind: ExpenseKind; paidBy: ExpensePaidBy;
  companyId: string | null; branchId: string | null; receipts: ExpenseReceipt[]; status: ExpenseStatus; reimbursable: boolean;
  createdByName: string; decisionNote: string | null; decidedByName: string | null; decidedUtc: string | null; reimbursedOn: string | null;
  history: ExpenseChange[]; createdUtc: string; version: string;
}

/** What the add and change forms send. For an expense of the company itself, employeeId is empty. */
export interface ExpenseFields {
  paidOn: string; amountGross: string; vatRatePercent: string; category: string; description: string; kind: ExpenseKind; paidBy: ExpensePaidBy;
}

export function expenseForm(fields: ExpenseFields, receipts: File[], extra: Record<string, string> = {}): FormData {
  const form = new FormData();
  form.set('PaidOn', fields.paidOn);
  // The server reads amounts with a dot; a comma typed the Finnish way is accepted here.
  form.set('AmountGross', fields.amountGross.trim().replace(',', '.'));
  form.set('VatRatePercent', fields.vatRatePercent);
  form.set('Category', fields.category);
  form.set('Description', fields.description);
  form.set('Kind', fields.kind);
  form.set('PaidBy', fields.paidBy);
  for (const [key, value] of Object.entries(extra)) form.set(key, value);
  for (const file of receipts) form.append('Receipts', file, file.name);
  return form;
}

async function sendForm(path: string, method: 'POST' | 'PUT', form: FormData): Promise<AdminJsonResult<Expense>> {
  let response: Response;
  try { response = await authorizedFetch(path, { method, body: form }); } catch {
    return { ok: false, message: 'Could not reach the server. Check your connection, then save again.', status: 0 };
  }
  if (!response.ok) {
    const problem = await response.json().catch(() => null);
    return { ok: false, message: failureMessage(response.status, problem, `The expense was not saved (error ${response.status}). Check the fields, then save again.`), status: response.status };
  }
  invalidateAdminCache();
  return { ok: true, value: (await response.json()) as Expense };
}

/** Downloads one receipt file through the authorized API, so it is never opened from a public link. */
async function downloadReceipt(path: string, fileName: string): Promise<boolean> {
  let response: Response;
  try { response = await authorizedFetch(path, { cache: 'no-store' }); } catch { return false; }
  if (!response.ok) return false;
  const url = URL.createObjectURL(await response.blob());
  const a = document.createElement('a');
  a.href = url; a.download = fileName;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  return true;
}

export const adminExpenses = {
  /** Expenses paid in one month (YYYY-MM), newest payment first. Null when they could not be read. */
  list: (month: string, status?: ExpenseStatus | null) => {
    const query = new URLSearchParams({ month });
    if (status) query.set('status', status);
    return adminGetList<Expense>(`/api/v1/admin/expenses?${query}`, false);
  },
  create: (fields: ExpenseFields, employeeId: string | null, receipts: File[]) =>
    sendForm('/api/v1/admin/expenses', 'POST', expenseForm(fields, receipts, employeeId ? { EmployeeId: employeeId } : {})),
  update: (expense: Expense, fields: ExpenseFields, receipts: File[]) =>
    sendForm(`/api/v1/admin/expenses/${expense.id}`, 'PUT', expenseForm(fields, receipts, { Version: expense.version })),
  approve: (expense: Expense, kind: ExpenseKind, paidBy: ExpensePaidBy, note: string) =>
    adminSendJsonResult<Expense>(`/api/v1/admin/expenses/${expense.id}/approve`, 'POST', { version: expense.version, kind, paidBy, note: note || null }),
  reject: (expense: Expense, reason: string) =>
    adminSendJsonResult<Expense>(`/api/v1/admin/expenses/${expense.id}/reject`, 'POST', { version: expense.version, reason }),
  reimbursed: (expense: Expense, reimbursedOn: string) =>
    adminSendJsonResult<Expense>(`/api/v1/admin/expenses/${expense.id}/reimbursed`, 'POST', { version: expense.version, reimbursedOn }),
  reopen: (expense: Expense, reason: string) =>
    adminSendJsonResult<Expense>(`/api/v1/admin/expenses/${expense.id}/reopen`, 'POST', { version: expense.version, reason }),
  downloadReceipt: (expense: Expense, receipt: ExpenseReceipt) =>
    downloadReceipt(`/api/v1/admin/expenses/${expense.id}/receipts/${receipt.id}`, receipt.fileName),
};

/** How an expense reads in one phrase: whose cost it is and who paid. */
export function expenseTypeLabel(expense: Pick<Expense, 'kind' | 'paidBy' | 'employeeId'>): string {
  if (expense.kind === 'Personal') return 'Personal';
  if (!expense.employeeId) return 'Company';
  return expense.paidBy === 'Employee' ? 'Company · paid by employee' : 'Company · company paid';
}

export const STATUS_LABELS: Record<ExpenseStatus, string> = {
  Submitted: 'Waiting', Approved: 'Approved', Rejected: 'Rejected', Reimbursed: 'Reimbursed',
};
export const STATUS_COLORS: Record<ExpenseStatus, string> = {
  Submitted: 'yellow', Approved: 'green', Rejected: 'red', Reimbursed: 'blue',
};

async function readJson<T>(response: Response, fallback: string): Promise<T> {
  if (!response.ok) {
    const problem = await response.json().catch(() => null);
    throw new Error(failureMessage(response.status, problem, fallback));
  }
  return response.json() as Promise<T>;
}

/** An employee's own expenses. Only their own are ever listed or changed. */
export const myExpenses = {
  list: async (): Promise<Expense[]> =>
    readJson<Expense[]>(await authorizedFetch('/api/v1/me/expenses', { cache: 'no-store' }), 'Your expenses could not be loaded.'),
  submit: async (fields: ExpenseFields, receipts: File[]): Promise<Expense> =>
    readJson<Expense>(await authorizedFetch('/api/v1/me/expenses', { method: 'POST', body: expenseForm(fields, receipts) }),
      'The expense was not sent. Check the details and try again.'),
  withdraw: async (expense: Expense): Promise<void> => {
    const response = await authorizedFetch(`/api/v1/me/expenses/${expense.id}?version=${encodeURIComponent(expense.version)}`, { method: 'DELETE' });
    if (!response.ok && response.status !== 204) {
      const problem = await response.json().catch(() => null);
      throw new Error(failureMessage(response.status, problem, 'The expense could not be withdrawn. Refresh and try again.'));
    }
  },
  downloadReceipt: (expense: Expense, receipt: ExpenseReceipt) =>
    downloadReceipt(`/api/v1/me/expenses/${expense.id}/receipts/${receipt.id}`, receipt.fileName),
};
