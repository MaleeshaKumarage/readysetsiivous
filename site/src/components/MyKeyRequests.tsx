'use client';

import { useCallback, useEffect, useState } from 'react';
import { KeyRequestComplete, KeyRequestResult } from '@/components/KeyRequestKeys';
import { MyKeys } from '@/components/MyKeys';
import { KeyRequestPhotos } from '@/components/KeyRequestPhotos';
import { myKeyRequestApi, type KeyRequest } from '@/lib/partnerApi';
import { confirmKeyRequestCompletion, keyRequestDueText, keyRequestNotYetDue } from '@/lib/keyRequestDates';

// Key pickups and handovers assigned to the signed-in employee. Photos can be added while the request is open
// and after completion. Load failures and action failures are shown separately, so a successful reload never hides
// the reason an upload or completion was refused.
export function KeyRequestsSection() {
  const [items, setItems] = useState<KeyRequest[] | null>(null);
  const [fromDate, setFromDate] = useState(''), [toDate, setToDate] = useState('');
  const visible = (items ?? []).filter(item => (!fromDate || item.date >= fromDate) && (!toDate || item.date <= toDate));
  const [loadError, setLoadError] = useState(''), [error, setError] = useState(''), [notice, setNotice] = useState(''), [busy, setBusy] = useState(false), [changes, setChanges] = useState(0);

  const refresh = useCallback(async () => {
    try { setItems(await myKeyRequestApi.assigned()); setLoadError(''); }
    catch (e) { setLoadError(e instanceof Error ? e.message : 'Key requests could not be loaded.'); }
  }, []);
  useEffect(() => { void refresh(); }, [refresh]);

  async function run(work: () => Promise<unknown>, success: string) {
    if (busy) return;
    setBusy(true); setError(''); setNotice('');
    try { await work(); setNotice(success); }
    catch (e) { setError(e instanceof Error ? e.message : 'The change could not be saved. Refresh before retrying.'); }
    finally { setBusy(false); setChanges(n => n + 1); await refresh(); }
  }

  return <div id="employee-panel-keys" role="tabpanel" aria-labelledby="employee-tab-keys" className="space-y-6">
    <MyKeys reloadKey={changes} />
    <section className="space-y-1">
      <h2 className="text-xl font-semibold">Key requests</h2>
      <p className="text-sm text-gray-600 dark:text-gray-300">Keys you collect or hand over. Add photos during the visit, tick the keys that changed hands, then mark the request completed.</p>
    </section>
    {loadError && <p role="alert" className="text-red-600">{loadError}</p>}
    {error && <p role="alert" className="text-red-600">{error}</p>}
    {notice && <p role="status">{notice}</p>}
    {items && items.length === 0 && <p>No key requests are assigned to you.</p>}
    <div role="group" aria-label="Request dates" className="flex flex-wrap items-end gap-3 text-sm font-semibold">
      <label className="flex flex-col gap-1">From<input type="date" aria-label="From date" value={fromDate} onChange={e => setFromDate(e.target.value)} className="min-h-11 rounded-lg border border-gray-300 px-2 dark:border-gray-600 dark:bg-gray-800" /></label>
      <label className="flex flex-col gap-1">To<input type="date" aria-label="To date" value={toDate} onChange={e => setToDate(e.target.value)} className="min-h-11 rounded-lg border border-gray-300 px-2 dark:border-gray-600 dark:bg-gray-800" /></label>
    </div>
    <ul className="grid grid-cols-1 gap-4 lg:grid-cols-2">
      {visible.map(item => <li key={item.id} className="h-full space-y-3 rounded-2xl border border-l-4 border-l-brand-400 bg-white p-5 shadow-sm dark:bg-gray-900">
        <p className="font-medium">{item.branchName} · {item.kind === 'Handover' ? 'Key handover' : 'Key pickup'} · {item.date}</p>
        <p className={`inline-flex w-fit rounded-full px-2.5 py-1 text-xs font-semibold ${item.status === 'Completed' ? 'bg-emerald-50 text-emerald-800' : 'bg-gray-100 text-gray-800'}`}>{item.status === 'Completed' ? 'Completed' : 'To do'}</p>
        {item.notes && <p className="text-sm">{item.notes}</p>}
        <KeyRequestResult request={item} />
        {item.status === 'Requested' && <KeyRequestComplete request={item} busy={busy} buttonClass="min-h-11 w-full rounded-full border border-gray-900 px-4 py-2 font-semibold sm:w-auto sm:justify-self-start dark:border-gray-100"
          onComplete={keys => { if (confirmKeyRequestCompletion(item.date)) void run(() => myKeyRequestApi.complete(item, keys), 'Key request marked completed.'); }} />}
        {item.status === 'Requested' && keyRequestNotYetDue(item.date) && <p className="text-sm text-gray-600 dark:text-gray-300">{keyRequestDueText(item.date)}</p>}
        <KeyRequestPhotos heading="Photos" alt="Key request photo" photos={item.photos ?? []} busy={busy}
          uploadLabel={`Add photo for ${item.branchName} ${item.date}`} loadUrl={photoId => myKeyRequestApi.photoUrl(item.id, photoId)}
          onUpload={file => void run(() => myKeyRequestApi.addPhoto(item, file), 'Photo added.')} />
      </li>)}
    </ul>
  </div>;
}
