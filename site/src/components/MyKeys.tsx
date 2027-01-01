'use client';

import { useCallback, useEffect, useState } from 'react';
import { keyOpens, myKeyApi, type MyKey } from '@/lib/keyApi';

const button = 'min-h-11 rounded-full border px-4 py-2 font-semibold disabled:opacity-50';

/** The keys the signed-in employee has, to hand in at the office or report missing. `reloadKey` refreshes it after a pickup or handover. */
export function MyKeys({ reloadKey }: { reloadKey: number }) {
  const [keys, setKeys] = useState<MyKey[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [missing, setMissing] = useState<{ id: string; reason: string } | null>(null);
  const [error, setError] = useState(''), [notice, setNotice] = useState(''), [busy, setBusy] = useState(false);

  const load = useCallback(async () => { try { setKeys(await myKeyApi.mine()); setFailed(false); } catch { setFailed(true); } }, []);
  useEffect(() => { void load(); }, [load, reloadKey]);

  async function move(key: MyKey, place: 'Office' | 'Missing', reason?: string) {
    setBusy(true); setError(''); setNotice('');
    try {
      setKeys(await myKeyApi.move(key, place, reason));
      setMissing(null); setNotice(place === 'Office' ? `Key ${key.number} is back at the office.` : `Key ${key.number} is reported missing. The office can see what you wrote.`);
    } catch (e) { setError(e instanceof Error ? e.message : 'The change was not saved. Try again.'); await load(); }
    finally { setBusy(false); }
  }

  return <section aria-labelledby="my-keys" className="space-y-3">
    <h2 id="my-keys" className="text-xl font-semibold">Keys I have{keys ? ` (${keys.length})` : ''}</h2>
    {failed && <p role="alert">Your keys could not be loaded. <button type="button" className="underline" onClick={() => void load()}>Try again</button></p>}
    {error && <p role="alert" className="text-red-600 dark:text-red-300">{error}</p>}
    {notice && <p aria-live="polite">{notice}</p>}
    {keys?.length === 0 && <p className="text-sm text-gray-600 dark:text-gray-300">You have no keys right now.</p>}
    {!!keys?.length && <ul className="grid grid-cols-1 gap-4 lg:grid-cols-2">
      {keys.map(key => <li key={key.id} className="space-y-3 rounded-2xl border bg-white p-5 shadow-sm dark:bg-gray-900">
        <div><p className="font-semibold">{key.number}</p><p className="text-sm text-gray-600 dark:text-gray-300">{key.branchName} · {keyOpens(key)}, tag {key.tag}</p></div>
        {missing?.id === key.id ? <form className="space-y-3" onSubmit={event => { event.preventDefault(); void move(key, 'Missing', missing.reason); }}>
          <label className="flex flex-col gap-1 text-sm font-semibold">What happened?
            <textarea required maxLength={500} rows={2} value={missing.reason} onChange={event => setMissing({ id: key.id, reason: event.currentTarget.value })} className="rounded-lg border border-gray-300 p-2 text-base font-normal dark:border-gray-600 dark:bg-gray-800" />
          </label>
          <div className="flex flex-wrap gap-2">
            <button type="submit" disabled={busy || !missing.reason.trim()} className={`${button} border-red-700 text-red-700 dark:border-red-300 dark:text-red-300`}>Report missing</button>
            <button type="button" disabled={busy} className={`${button} border-gray-400`} onClick={() => setMissing(null)}>Cancel</button>
          </div>
        </form> : <div className="flex flex-wrap gap-2">
          <button type="button" disabled={busy} aria-label={`Key ${key.number}: left at the office`} className={`${button} border-gray-900 dark:border-gray-100`} onClick={() => void move(key, 'Office')}>Left at the office</button>
          <button type="button" disabled={busy} aria-label={`Key ${key.number}: I can't find it`} className={`${button} border-gray-400`} onClick={() => { setError(''); setMissing({ id: key.id, reason: '' }); }}>I can’t find it</button>
        </div>}
      </li>)}
    </ul>}
  </section>;
}
