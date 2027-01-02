'use client';

import { useCallback, useEffect, useState } from 'react';
import { meInventory } from '@/lib/inventoryApi';
import { amount, moveText, moveTime, myStock, type MyStock as Stock, type StockLine, type StockMove } from '@/lib/stockApi';

type Action = 'use' | 'return' | 'hand';
const ACTIONS: { value: Action; label: string }[] = [{ value: 'use', label: 'Used' }, { value: 'return', label: 'Returned' }, { value: 'hand', label: 'Hand over' }];
const CARD = 'rounded-2xl border border-gray-200 bg-white p-4 shadow-sm dark:border-gray-700 dark:bg-gray-900';
const PLAIN = 'min-h-11 rounded-full border border-gray-900 px-4 py-2 font-semibold disabled:opacity-50 dark:border-gray-100';
const MAIN = 'min-h-11 rounded-full bg-gray-900 px-4 py-2 font-semibold text-white disabled:opacity-50 dark:bg-gray-100 dark:text-gray-900';
const FIELD = 'mt-1 block min-h-11 w-full rounded-lg border border-gray-400 bg-white px-3 text-base dark:border-gray-500 dark:bg-gray-800';
const MUTED = 'text-sm text-gray-600 dark:text-gray-300';

/** The signed-in employee's counted items: what they have, what a colleague gave them, and what they used, returned or handed on. */
export function MyStock() {
  const [stock, setStock] = useState<Stock | null>(null);
  const [failed, setFailed] = useState(false);
  const [open, setOpen] = useState<{ itemId: string; action: Action } | null>(null);
  const [error, setError] = useState(''), [notice, setNotice] = useState(''), [busy, setBusy] = useState(false);
  const load = useCallback(async () => { setError(''); try { setStock(await myStock.get()); setFailed(false); } catch { setFailed(true); } }, []);
  useEffect(() => { void load(); }, [load]);

  async function run(change: () => Promise<Stock>, done: string) {
    if (busy) return;
    setBusy(true); setError(''); setNotice('');
    try { setStock(await change()); setOpen(null); setNotice(done); }
    catch (e) { setError(e instanceof Error ? e.message : 'The change was not saved. Try again.'); }
    finally { setBusy(false); }
  }

  return <section aria-labelledby="my-stock" className="space-y-4">
    <div>
      <h2 id="my-stock" className="text-lg font-semibold">My stock</h2>
      <p className={MUTED}>What you have now. Items you log as taken are added for you.</p>
    </div>
    {failed && <p role="alert">Your stock could not be loaded. <button type="button" className="min-h-11 underline" onClick={() => void load()}>Try again</button></p>}
    {!stock && !failed && <p className={MUTED}>Loading…</p>}
    {error && <p role="alert" className="text-red-700 dark:text-red-300">{error} <button type="button" className="min-h-11 underline" onClick={() => void load()}>Refresh</button></p>}
    <p aria-live="polite" className="text-emerald-800 empty:hidden dark:text-emerald-300">{notice}</p>
    {stock && <>
      {stock.incoming.length > 0 && <ul aria-label="Waiting for your answer" className="space-y-3">
        {stock.incoming.map(move => <li key={move.id} className={`${CARD} border-l-4 border-l-brand-400 space-y-3`}>
          <p><b>{move.employeeName} gave you {amount(move)}.</b> Did you get them?</p>
          {move.note && <p className={MUTED}>{move.note}</p>}
          <div className="flex flex-wrap gap-2">
            <button type="button" className={MAIN} disabled={busy} onClick={() => void run(() => myStock.answer(move, true), `Added ${amount(move)} to your stock.`)}>Yes, I got them</button>
            <button type="button" className={PLAIN} disabled={busy} onClick={() => void run(() => myStock.answer(move, false), `${move.employeeName} keeps them.`)}>No</button>
          </div>
        </li>)}
      </ul>}
      {stock.items.length === 0 && <p className={CARD}>You have no counted items now. Log what you take from a store under Log items taken.</p>}
      {stock.items.length > 0 && <ul aria-label="Items I have" className="space-y-3">
        {stock.items.map(item => <li key={item.itemId} className={`${CARD} space-y-3`}>
          <div className="flex items-baseline justify-between gap-3">
            <h3 className="min-w-0 font-semibold [overflow-wrap:anywhere]">{item.itemName}</h3>
            <p className="shrink-0"><b className="text-2xl">{item.quantity}</b> {item.unit}</p>
          </div>
          {item.waiting > 0 && <p className={MUTED}>{item.waiting} of these are waiting for a colleague to confirm.</p>}
          {item.quantity > item.waiting && <div className="grid grid-cols-3 gap-2">
            {ACTIONS.map(action => { const on = open?.itemId === item.itemId && open.action === action.value;
              return <button key={action.value} type="button" aria-expanded={on} aria-label={`${action.label}: ${item.itemName}`} disabled={busy}
                className={`min-h-11 rounded-xl border px-2 py-2 text-sm font-semibold ${on ? 'border-gray-900 bg-gray-900 text-white dark:border-gray-100 dark:bg-gray-100 dark:text-gray-900' : 'border-gray-400 dark:border-gray-500'}`}
                onClick={() => { setOpen(on ? null : { itemId: item.itemId, action: action.value }); setNotice(''); setError(''); }}>{action.label}</button>; })}
          </div>}
          {open?.itemId === item.itemId && <MoveForm key={open.action} item={item} action={open.action} busy={busy} onSave={(quantity, note, target) => void run(
            () => open.action === 'use' ? myStock.use(stock.version, item.itemId, quantity, note) : open.action === 'return' ? myStock.giveBack(stock.version, item.itemId, quantity, note, target) : myStock.handOver(stock.version, item.itemId, quantity, note, target),
            open.action === 'hand' ? 'Sent. Your count changes when they confirm.' : 'Saved.')} />}
        </li>)}
      </ul>}
      {stock.outgoing.length > 0 && <div className="space-y-2">
        <h3 className="font-semibold">Waiting for a colleague</h3>
        <ul className="space-y-2">{stock.outgoing.map(move => <li key={move.id} className={`${CARD} flex flex-wrap items-center justify-between gap-3`}>
          <p>{amount(move)} to {move.toEmployeeName}</p>
          <button type="button" className={PLAIN} disabled={busy} aria-label={`Cancel handover of ${amount(move)} to ${move.toEmployeeName}`} onClick={() => void run(() => myStock.cancel(move), 'Cancelled. You still have them.')}>Cancel</button>
        </li>)}</ul>
      </div>}
      {stock.history.length > 0 && <details className={CARD}>
        <summary className="min-h-11 cursor-pointer py-2 font-semibold">What happened before</summary>
        <StockHistory moves={stock.history} />
      </details>}
    </>}
  </section>;
}

function StockHistory({ moves }: { moves: StockMove[] }) {
  return <ul className="space-y-3">{moves.map(move => <li key={move.id}><p>{moveText(move)}</p><p className={MUTED}>{moveTime(move.atUtc)}{move.note ? `. ${move.note}` : ''}</p></li>)}</ul>;
}

/** How many, and for a return or a handover also where or to whom. */
function MoveForm({ item, action, busy, onSave }: { item: StockLine; action: Action; busy: boolean; onSave: (quantity: number, note: string, target: string) => void }) {
  const free = item.quantity - item.waiting;
  const [quantity, setQuantity] = useState('1'), [note, setNote] = useState(''), [target, setTarget] = useState('');
  const [targets, setTargets] = useState<{ id: string; name: string }[] | null>(null);
  const [failed, setFailed] = useState(false);
  const load = useCallback(async () => {
    if (action === 'use') return;
    setFailed(false);
    try { setTargets(action === 'return' ? await meInventory.locations() : await myStock.colleagues()); } catch { setFailed(true); }
  }, [action]);
  useEffect(() => { void load(); }, [load]);
  const count = Number(quantity), valid = Number.isInteger(count) && count >= 1 && count <= free && (action === 'use' || target !== '');

  return <form className="space-y-3" onSubmit={event => { event.preventDefault(); if (valid && !busy) onSave(count, note, target); }}>
    {action !== 'use' && (failed ? <p role="alert">The list could not be loaded. <button type="button" className="min-h-11 underline" onClick={() => void load()}>Try again</button></p>
      : <label className="block text-sm font-medium">{action === 'return' ? 'Where did you return it?' : 'Who gets it?'}
        <select required className={FIELD} value={target} onChange={event => setTarget(event.target.value)}>
          <option value="">{targets ? 'Choose' : 'Loading…'}</option>
          {targets?.map(x => <option key={x.id} value={x.id}>{x.name}</option>)}
        </select></label>)}
    <label className="block text-sm font-medium">How many? You have {free} {item.unit}{item.waiting ? ' free' : ''}.
      <input type="number" inputMode="numeric" min={1} max={free} required className={FIELD} value={quantity} onChange={event => setQuantity(event.target.value)} /></label>
    <label className="block text-sm font-medium">Note (optional)
      <input type="text" maxLength={500} className={FIELD} value={note} onChange={event => setNote(event.target.value)} /></label>
    <button type="submit" disabled={!valid || busy} className={`${MAIN} w-full`}>{busy ? 'Saving…' : action === 'use' ? 'Save as used' : action === 'return' ? 'Save as returned' : 'Send to colleague'}</button>
  </form>;
}

/** Above the schedule while a colleague waits for an answer. */
export function HandoverReminder({ onOpen }: { onOpen: () => void }) {
  const [incoming, setIncoming] = useState<StockMove[]>([]);
  useEffect(() => {
    let live = true;
    // A reminder that cannot be read stays away; My stock itself reports problems.
    void myStock.get().then(stock => { if (live) setIncoming(stock.incoming); }).catch(() => undefined);
    return () => { live = false; };
  }, []);
  if (incoming.length === 0) return null;
  return <div role="status" className={`mt-3 flex flex-wrap items-center justify-between gap-3 ${CARD}`}>
    <p><b>{incoming.length === 1 ? `${incoming[0].employeeName} gave you ${amount(incoming[0])}.` : `${incoming.length} handovers wait for your answer.`}</b> Please confirm.</p>
    <button type="button" className={PLAIN} onClick={onOpen}>Open my stock</button>
  </div>;
}
