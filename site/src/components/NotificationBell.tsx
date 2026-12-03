'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { Bell, ChevronRight, X } from 'lucide-react';
import { staffInboxApi, type StaffInboxEntry } from '@/lib/staffInboxApi';
import '@/app/account/account.css';

const POLL_MS = 60_000;
const ANNOUNCED_KEY = 'notify-announced';

function readAnnounced(): Set<string> {
  try { return new Set(JSON.parse(sessionStorage.getItem(ANNOUNCED_KEY) ?? '[]') as string[]); } catch { return new Set(); }
}
function saveAnnounced(ids: Set<string>) {
  try { sessionStorage.setItem(ANNOUNCED_KEY, JSON.stringify([...ids].slice(-200))); } catch { /* storage unavailable: alerts may repeat */ }
}

/**
 * Bell with an unread count. Opens a side drawer listing every staff notification, unread first and read after.
 * Unread notifications not yet seen in this browser session raise an alert next to the bell; the list is
 * refreshed periodically and when the tab regains focus so new ones are noticed without a reload.
 */
export function NotificationBell({ settingsHref }: { settingsHref: string }) {
  const [open, setOpen] = useState(false);
  const [items, setItems] = useState<StaffInboxEntry[] | null>(null);
  const [unread, setUnread] = useState(0);
  const [error, setError] = useState('');
  const [alert, setAlert] = useState<{ count: number; title: string } | null>(null);
  const bellRef = useRef<HTMLButtonElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const openRef = useRef(open);
  openRef.current = open;

  const load = useCallback(() => staffInboxApi.list()
    .then(page => {
      setItems(page.items); setUnread(page.unread); setError('');
      const announced = readAnnounced();
      const fresh = page.items.filter(item => !item.read && !announced.has(item.id));
      if (fresh.length === 0) return;
      fresh.forEach(item => announced.add(item.id));
      saveAnnounced(announced);
      // The drawer already shows them when it is open.
      if (!openRef.current) setAlert({ count: fresh.length, title: fresh[0].title });
    })
    .catch(failure => setError(failure instanceof Error ? failure.message : 'Could not load notifications.')), []);

  useEffect(() => {
    void load();
    const timer = window.setInterval(() => { if (document.visibilityState === 'visible') void load(); }, POLL_MS);
    const onVisible = () => { if (document.visibilityState === 'visible') void load(); };
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('focus', onVisible);
    return () => { window.clearInterval(timer); document.removeEventListener('visibilitychange', onVisible); window.removeEventListener('focus', onVisible); };
  }, [load]);

  useEffect(() => {
    if (!alert) return;
    const timer = window.setTimeout(() => setAlert(null), 10_000);
    return () => window.clearTimeout(timer);
  }, [alert]);

  useEffect(() => {
    if (!open) return;
    closeRef.current?.focus();
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') { setOpen(false); bellRef.current?.focus(); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open]);

  const show = () => { setAlert(null); setOpen(true); void load(); };
  const close = () => { setOpen(false); bellRef.current?.focus(); };

  // Opening a notification marks it read here; the link itself takes the person to the relevant page.
  const openEntry = (entry: StaffInboxEntry) => {
    if (entry.read) return;
    setItems(current => current?.map(item => item.id === entry.id ? { ...item, read: true } : item) ?? null);
    setUnread(count => Math.max(0, count - 1));
    staffInboxApi.markRead(entry.id).catch(() => { /* stays unread on the server; it is shown again next time */ });
  };

  const unreadItems = items?.filter(item => !item.read) ?? [];
  const readItems = items?.filter(item => item.read) ?? [];
  const entryList = (list: StaffInboxEntry[], labelledBy: string) => <ul className="notify-list" aria-labelledby={labelledBy}>
    {list.map(entry => <li key={entry.id}>
      <Link href={entry.link} className={`notify-item${entry.read ? '' : ' notify-unread'}`} onClick={() => openEntry(entry)}>
        <span className="notify-title">{entry.title}</span>
        <span className="notify-body">{entry.body}</span>
        <span className="notify-time">{new Date(entry.createdUtc).toLocaleString()}{entry.read ? ' · read' : ' · unread'}</span>
        <ChevronRight size={18} aria-hidden="true" className="notify-open" />
      </Link>
    </li>)}
  </ul>;

  return <span className="notify-anchor">
    <button ref={bellRef} type="button" className={`notify-bell${unread > 0 ? ' notify-bell-unread' : ''}`} aria-controls="notify-drawer" aria-expanded={open}
      aria-label={unread > 0 ? `Notifications, ${unread} unread` : 'Notifications'}
      onClick={show}>
      <Bell size={22} aria-hidden="true" />
      {unread > 0 && <span className="notify-badge" aria-hidden="true">{unread > 99 ? '99+' : unread}</span>}
    </button>

    {alert && !open && <div className="notify-alert" role="alert">
      <div className="notify-alert-text">
        <strong>{alert.count === 1 ? 'New notification' : `${alert.count} new notifications`}</strong>
        <span>{alert.title}</span>
      </div>
      <button type="button" className="notify-alert-view" onClick={show}>View</button>
      <button type="button" className="notify-close" aria-label="Dismiss notification alert" onClick={() => setAlert(null)}><X size={18} aria-hidden="true" /></button>
    </div>}

    {open && <>
      <div className="notify-overlay" onClick={close} aria-hidden="true" />
      <aside id="notify-drawer" role="dialog" aria-modal="true" aria-labelledby="notify-title" className="notify-drawer">
        <div className="notify-drawer-head">
          <div>
            <h2 id="notify-title">Notifications</h2>
            <p className="notify-count" role="status">{unread > 0 ? `${unread} unread` : 'All caught up'}</p>
          </div>
          <button ref={closeRef} type="button" className="notify-close" aria-label="Close notifications" onClick={close}><X size={22} aria-hidden="true" /></button>
        </div>

        <div className="notify-scroll">
          {error && <p role="alert" className="notify-empty">{error}</p>}
          {items && items.length === 0 && <p className="notify-empty">Nothing needs your attention right now.</p>}
          {items && items.length > 0 && <>
            <h3 id="notify-unread-heading" className="notify-section">Unread ({unreadItems.length})</h3>
            {unreadItems.length > 0 ? entryList(unreadItems, 'notify-unread-heading') : <p className="notify-empty">No unread notifications.</p>}
            {readItems.length > 0 && <>
              <h3 id="notify-read-heading" className="notify-section">Read ({readItems.length})</h3>
              {entryList(readItems, 'notify-read-heading')}
            </>}
          </>}
        </div>

        <div className="notify-foot">
          <Link className="account-link" href={settingsHref} onClick={() => setOpen(false)}>Notification settings</Link>
        </div>
      </aside>
    </>}
  </span>;
}
