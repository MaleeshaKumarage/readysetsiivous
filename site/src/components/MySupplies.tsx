'use client';

import './my-supplies.css';
import { useCallback, useEffect, useState } from 'react';
import { checkedText, mySupplies, SUPPLY_LEVELS, type EmployeeSupplies, type SupplyLevel } from '@/lib/employeeSupplyApi';

/** The signed-in employee's weekly supply check: Enough, Low or Out for each item. Low and Out are asked for from the office. */
export function MySupplies() {
  const [supplies, setSupplies] = useState<EmployeeSupplies | null>(null);
  const [failed, setFailed] = useState(false);
  const [levels, setLevels] = useState<Record<string, SupplyLevel>>({});
  const [quantities, setQuantities] = useState<Record<string, string>>({});
  const [error, setError] = useState(''), [notice, setNotice] = useState(''), [busy, setBusy] = useState(false);

  const show = useCallback((next: EmployeeSupplies) => {
    setSupplies(next); setQuantities({});
    setLevels(Object.fromEntries(next.items.map(item => [item.itemId, item.level])));
  }, []);
  const load = useCallback(async () => { try { show(await mySupplies.get()); setFailed(false); } catch { setFailed(true); } }, [show]);
  useEffect(() => { void load(); }, [load]);

  // Needed now and not already on an open request.
  const toAsk = (supplies?.items ?? []).filter(item => levels[item.itemId] !== 'Enough' && !item.request);
  const quantity = (itemId: string) => Number(quantities[itemId] ?? '1');
  const invalid = toAsk.some(item => !Number.isInteger(quantity(item.itemId)) || quantity(item.itemId) < 1 || quantity(item.itemId) > 1000);

  async function send() {
    if (!supplies || busy) return;
    setBusy(true); setError(''); setNotice('');
    const asked = toAsk.length;
    try {
      show(await mySupplies.check(supplies.version, supplies.items.map(item => ({
        itemId: item.itemId, level: levels[item.itemId], quantity: toAsk.includes(item) ? quantity(item.itemId) : null }))));
      setNotice(asked ? `Sent. The office got a supply request for ${asked} ${asked === 1 ? 'item' : 'items'}.` : 'Sent. Nothing new is needed.');
    } catch (e) { setError(e instanceof Error ? e.message : 'Your check was not sent. Try again.'); }
    finally { setBusy(false); }
  }

  return <section aria-labelledby="my-supplies" className="space-y-4">
    <div>
      <h2 id="my-supplies" className="text-lg font-semibold">My supplies</h2>
      <p className="text-sm text-gray-600 dark:text-gray-300">Once a week, tap how much you have left.{supplies?.checkedUtc ? ` Last checked ${checkedText(supplies.checkedUtc)}.` : ''}</p>
    </div>
    {failed && <p role="alert">Your supplies could not be loaded. <button type="button" className="underline" onClick={() => void load()}>Try again</button></p>}
    {!supplies && !failed && <p className="text-sm text-gray-600 dark:text-gray-300">Loading…</p>}
    {supplies && <form className="space-y-4" onSubmit={event => { event.preventDefault(); void send(); }}>
      {supplies.items.map(item => <fieldset key={item.itemId} className="space-y-3 rounded-2xl border border-gray-200 bg-white p-4 shadow-sm dark:border-gray-700 dark:bg-gray-900">
        <legend className="float-left mb-3 w-full font-semibold">{item.itemName}</legend>
        <div className="supply-answers clear-both">
          {SUPPLY_LEVELS.map(level => <label key={level} data-level={level}>
            <input type="radio" name={`supply-${item.itemId}`} checked={levels[item.itemId] === level} disabled={busy} onChange={() => { setLevels(current => ({ ...current, [item.itemId]: level })); setNotice(''); }} />
            {level}
          </label>)}
        </div>
        {item.request && <p className="text-sm text-gray-600 dark:text-gray-300">{item.request === 'Approved' ? 'Approved. It is on its way to you.' : 'Already asked for. The office has your request.'}</p>}
        {toAsk.includes(item) && <label className="flex items-center justify-between gap-3 text-sm font-medium">
          How many do you need? ({item.unit})
          <input type="number" inputMode="numeric" min={1} max={1000} required value={quantities[item.itemId] ?? '1'} aria-label={`How many ${item.itemName} do you need?`}
            onChange={event => { const value = event.currentTarget.value; setQuantities(current => ({ ...current, [item.itemId]: value })); }}
            className="min-h-11 w-24 rounded-lg border border-gray-400 px-3 text-base dark:border-gray-500 dark:bg-gray-800" />
        </label>}
      </fieldset>)}
      {supplies.items.length === 0 && <p>The office has not chosen your items yet.</p>}
      {error && <p role="alert" className="text-red-700 dark:text-red-300">{error} <button type="button" className="underline" onClick={() => { setError(''); void load(); }}>Refresh</button></p>}
      <p aria-live="polite" className="text-emerald-800 dark:text-emerald-300">{notice}</p>
      {supplies.items.length > 0 && <button type="submit" disabled={busy || invalid}
        className="min-h-12 w-full rounded-full bg-gray-900 px-4 py-2 font-semibold text-white disabled:opacity-50 dark:bg-gray-100 dark:text-gray-900">
        {busy ? 'Sending…' : toAsk.length ? 'Send and ask for supplies' : 'Send check'}
      </button>}
    </form>}
  </section>;
}

/** Above the schedule once a week, when the office tracks this employee's supplies. */
export function SupplyCheckReminder({ onOpen }: { onOpen: () => void }) {
  const [due, setDue] = useState(false);
  useEffect(() => {
    let live = true;
    // A reminder that cannot be read stays away; the check itself reports problems.
    void mySupplies.get().then(supplies => { if (live) setDue(supplies.tracked && supplies.checkDue && supplies.items.length > 0); }).catch(() => undefined);
    return () => { live = false; };
  }, []);
  if (!due) return null;
  return <div role="status" className="mt-3 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-gray-200 bg-white p-4 shadow-sm dark:border-gray-700 dark:bg-gray-900">
    <p><b>Time for your weekly supply check.</b> It takes half a minute.</p>
    <button type="button" className="min-h-11 rounded-full border border-gray-900 px-4 py-2 font-semibold dark:border-gray-100" onClick={onOpen}>Check my supplies</button>
  </div>;
}
