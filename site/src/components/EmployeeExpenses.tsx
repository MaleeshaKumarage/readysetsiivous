'use client';

import { useEffect, useState } from 'react';
import {
  CATEGORY_LABELS, EXPENSE_CATEGORIES, myExpenses, STATUS_LABELS, VAT_RATES,
  type Expense, type ExpenseFields, type ExpenseKind, type ExpensePaidBy,
} from '@/lib/expensesApi';

// An employee's expenses: add one with a photo or PDF of the receipt and say whose cost it is, then follow its status.
// The payment date is the day it was paid, often in an earlier month; the office counts it in that month.

const localToday = () => new Intl.DateTimeFormat('en-CA', { year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
const money = (value: number) => new Intl.NumberFormat('en-IE', { style: 'currency', currency: 'EUR' }).format(value);
const dayText = (date: string) => new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${date}T00:00:00Z`));
const empty = (): ExpenseFields => ({ paidOn: localToday(), amountGross: '', vatRatePercent: '25.5', category: 'Supplies', description: '', kind: 'Company', paidBy: 'Employee' });
const input = 'min-h-11 w-full min-w-0 max-w-full rounded-lg border border-gray-300 px-3 dark:border-gray-600 dark:bg-gray-800';
const statusTone: Record<string, string> = {
  Submitted: 'border-amber-300 text-amber-800 dark:text-amber-200', Approved: 'border-emerald-300 text-emerald-800 dark:text-emerald-200',
  Rejected: 'border-red-300 text-red-800 dark:text-red-200', Reimbursed: 'border-sky-300 text-sky-800 dark:text-sky-200',
};

function typeText(e: Expense) {
  if (e.kind === 'Personal') return 'Personal expense';
  return e.paidBy === 'Employee' ? 'Company expense · I paid' : 'Company expense · company paid';
}

export function ExpensesSection() {
  const [fields, setFields] = useState<ExpenseFields>(empty);
  const [files, setFiles] = useState<File[]>([]);
  const [fileKey, setFileKey] = useState(0);
  const [list, setList] = useState<Expense[] | null>(null);
  const [loadError, setLoadError] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const set = (patch: Partial<ExpenseFields>) => setFields(f => ({ ...f, ...patch }));

  async function load() {
    setLoadError('');
    try { setList(await myExpenses.list()); } catch (e) { setLoadError(e instanceof Error ? e.message : 'Your expenses could not be loaded.'); }
  }
  useEffect(() => { void load(); }, []);

  async function send() {
    if (busy) return;
    if (files.length === 0) { setError('Attach a photo or PDF of the receipt.'); return; }
    setBusy(true); setError(''); setNotice('');
    try {
      await myExpenses.submit(fields, files);
      setNotice('Expense sent. The office will review it.');
      setFields(empty()); setFiles([]); setFileKey(k => k + 1);
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'The expense was not sent.');
    } finally { setBusy(false); }
  }

  async function withdraw(expense: Expense) {
    setError(''); setNotice('');
    try { await myExpenses.withdraw(expense); setNotice('Expense withdrawn.'); await load(); }
    catch (e) { setError(e instanceof Error ? e.message : 'The expense could not be withdrawn.'); }
  }

  return (
    <div id="employee-panel-expenses" role="tabpanel" aria-labelledby="employee-tab-expenses" className="space-y-6">
      <section aria-labelledby="expense-form-heading" className="space-y-4 rounded-2xl border border-l-4 border-l-brand-400 border-gray-200 bg-white p-4 shadow-sm dark:border-gray-700 dark:bg-gray-900">
        <h2 id="expense-form-heading" className="text-lg font-semibold">Add an expense</h2>
        <form className="grid grid-cols-1 gap-4 sm:grid-cols-2" onSubmit={event => { event.preventDefault(); void send(); }}>
          <label className="flex min-w-0 flex-col gap-1 text-sm font-medium">
            Paid on
            <input type="date" required className={input} value={fields.paidOn} max={localToday()} onChange={e => set({ paidOn: e.target.value })} />
            <span className="text-xs font-normal text-gray-600 dark:text-gray-300">The day you paid. It can be in an earlier month.</span>
          </label>
          <label className="flex min-w-0 flex-col gap-1 text-sm font-medium">
            Amount incl. VAT (EUR)
            <input inputMode="decimal" required className={input} value={fields.amountGross} onChange={e => set({ amountGross: e.target.value })} />
          </label>
          <label className="flex min-w-0 flex-col gap-1 text-sm font-medium">
            VAT rate
            <select className={input} value={fields.vatRatePercent} onChange={e => set({ vatRatePercent: e.target.value })}>
              {VAT_RATES.map(r => <option key={r} value={r}>{r} %</option>)}
            </select>
          </label>
          <label className="flex min-w-0 flex-col gap-1 text-sm font-medium">
            Category
            <select className={input} value={fields.category} onChange={e => set({ category: e.target.value })}>
              {EXPENSE_CATEGORIES.map(c => <option key={c} value={c}>{CATEGORY_LABELS[c]}</option>)}
            </select>
          </label>
          <label className="flex min-w-0 flex-col gap-1 text-sm font-medium sm:col-span-2">
            What was it for?
            <textarea required maxLength={500} rows={2} className="rounded-lg border border-gray-300 p-2 dark:border-gray-600 dark:bg-gray-800"
              value={fields.description} onChange={e => set({ description: e.target.value })} />
          </label>
          <fieldset className="min-w-0 space-y-2 text-sm">
            <legend className="font-medium">Whose cost is it?</legend>
            {([['Company', 'Company expense'], ['Personal', 'Personal expense']] as [ExpenseKind, string][]).map(([value, label]) => (
              <label key={value} className="flex min-h-11 items-center gap-2">
                <input type="radio" name="expense-kind" value={value} checked={fields.kind === value} onChange={() => set({ kind: value })} className="h-5 w-5" />{label}
              </label>
            ))}
          </fieldset>
          {fields.kind === 'Company' && (
            <fieldset className="min-w-0 space-y-2 text-sm">
              <legend className="font-medium">Who paid?</legend>
              {([['Employee', 'I paid it myself (pay me back)'], ['Company', 'Company card or account']] as [ExpensePaidBy, string][]).map(([value, label]) => (
                <label key={value} className="flex min-h-11 items-center gap-2">
                  <input type="radio" name="expense-paid-by" value={value} checked={fields.paidBy === value} onChange={() => set({ paidBy: value })} className="h-5 w-5" />{label}
                </label>
              ))}
            </fieldset>
          )}
          <label className="flex min-w-0 flex-col gap-1 text-sm font-medium sm:col-span-2">
            Receipt
            <input key={fileKey} type="file" multiple accept="image/jpeg,image/png,image/webp,application/pdf" className="text-sm"
              onChange={e => setFiles(Array.from(e.target.files ?? []))} />
            <span className="text-xs font-normal text-gray-600 dark:text-gray-300">A photo or PDF of the receipt, up to 5 files of 10 MB.</span>
          </label>
          {error && <p role="alert" className="text-sm text-red-700 dark:text-red-300 sm:col-span-2">{error}</p>}
          {notice && <p role="status" className="text-sm text-emerald-700 dark:text-emerald-300 sm:col-span-2">{notice}</p>}
          <button type="submit" disabled={busy}
            className="min-h-11 w-full rounded-full bg-gray-900 px-4 py-2 font-semibold text-white disabled:opacity-50 dark:bg-gray-100 dark:text-gray-900 sm:col-span-2">
            {busy ? 'Sending…' : 'Send expense'}
          </button>
        </form>
      </section>

      <section aria-labelledby="expense-list-heading" className="space-y-3">
        <h2 id="expense-list-heading" className="text-lg font-semibold">My expenses</h2>
        {loadError && <p role="alert" className="text-red-700 dark:text-red-300">{loadError} <button type="button" className="underline" onClick={() => void load()}>Try again</button></p>}
        {list === null && !loadError && <p className="text-sm text-gray-500">Loading…</p>}
        {list !== null && list.length === 0 && <p className="text-sm text-gray-500">No expenses yet.</p>}
        {list !== null && list.length > 0 && <ul className="space-y-3" aria-label="My expenses">
          {list.map(e => (
            <li key={e.id} className="rounded-2xl border border-l-4 border-l-brand-400 border-gray-200 bg-white p-4 shadow-sm dark:border-gray-700 dark:bg-gray-900">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-medium">{e.description}</span>
                <span className={`rounded-full border px-2.5 py-1 text-xs font-semibold ${statusTone[e.status] ?? ''}`}>{STATUS_LABELS[e.status]}</span>
              </div>
              <p className="mt-1 text-sm text-gray-700 dark:text-gray-200">{money(e.amountGross)} · paid {dayText(e.paidOn)} · {typeText(e)}</p>
              {e.decisionNote && <p className="mt-1 text-sm">Note from the office: {e.decisionNote}</p>}
              {e.reimbursedOn && <p className="mt-1 text-sm">Paid back on {dayText(e.reimbursedOn)}.</p>}
              {e.history.some(h => h.what.startsWith('Changed from')) && (
                <p className="mt-1 text-sm">{e.history.filter(h => h.what.startsWith('Changed from')).at(-1)!.what} by the office.</p>
              )}
              {e.status === 'Submitted' && (
                <button type="button" className="mt-2 min-h-11 rounded-lg border border-gray-900 px-4 text-sm dark:border-gray-100"
                  aria-label={`Withdraw ${e.description}`} onClick={() => void withdraw(e)}>Withdraw</button>
              )}
            </li>
          ))}
        </ul>}
      </section>
    </div>
  );
}
