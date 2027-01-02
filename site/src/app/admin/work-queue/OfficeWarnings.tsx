'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { KeyRound, Package, type LucideIcon } from 'lucide-react';
import { authorizedFetch } from '@/lib/adminApi';

type Kind = 'visit-without-key' | 'missing-key' | 'leaver-with-keys' | 'supply-out';
interface Warning { id: string; kind: Kind; title: string; detail: string; href: string }

const SHOWN = 5;
const ICON: Record<Kind, LucideIcon> = { 'visit-without-key': KeyRound, 'missing-key': KeyRound, 'leaver-with-keys': KeyRound, 'supply-out': Package };

/** Keys and supplies that need the office: a visit without a key, missing keys, someone who left with keys, and supplies that are Out. */
export function OfficeWarnings() {
  const [warnings, setWarnings] = useState<Warning[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [all, setAll] = useState(false);
  const load = useCallback(async () => {
    try {
      const response = await authorizedFetch('/api/v1/admin/office-warnings', { cache: 'no-store' });
      const data: unknown = response.ok ? await response.json() : null;
      if (!Array.isArray(data)) throw new Error();
      setWarnings(data as Warning[]); setFailed(false);
    } catch { setFailed(true); }
  }, []);
  useEffect(() => {
    void load();
    // Warnings are worked out fresh each time, so coming back from fixing one shows it gone.
    const onFocus = () => { if (document.visibilityState === 'visible') void load(); };
    document.addEventListener('visibilitychange', onFocus);
    return () => document.removeEventListener('visibilitychange', onFocus);
  }, [load]);

  if (failed) return <div className="row"><p className="note" role="alert">Key and supply warnings could not be loaded.</p><button type="button" className="btn btn-ghost" onClick={() => void load()}>Load warnings again</button></div>;
  if (!warnings?.length) return null;
  const shown = all ? warnings : warnings.slice(0, SHOWN);
  return <section className="warnings" aria-labelledby="office-warnings">
    <h2 id="office-warnings">Keys and supplies ({warnings.length})</h2>
    <ul aria-label="Key and supply warnings">
      {shown.map(warning => {
        const Icon = ICON[warning.kind] ?? KeyRound;
        return <li key={warning.id} data-kind={warning.kind}>
          <Icon size={20} aria-hidden="true" />
          <div><strong>{warning.title}</strong><span>{warning.detail}</span></div>
          <Link className="btn btn-ghost" href={warning.href} aria-label={`Open ${warning.kind === 'supply-out' ? 'supplies' : 'keys'}: ${warning.title}`}>{warning.kind === 'supply-out' ? 'Open supplies' : 'Open keys'}</Link>
        </li>;
      })}
    </ul>
    {warnings.length > SHOWN && <button type="button" className="btn btn-ghost" aria-expanded={all} onClick={() => setAll(value => !value)}>{all ? 'Show fewer' : `Show all ${warnings.length}`}</button>}
  </section>;
}
