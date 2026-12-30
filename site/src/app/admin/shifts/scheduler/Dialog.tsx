'use client';

import { useEffect, useRef, type ReactNode } from 'react';

/** A design dialog: focus moves in when it opens, Escape closes it, and focus returns to what opened it. */
export function Dialog({ label, onClose, busy, children }: { label: string; onClose: () => void; busy: boolean; children: ReactNode }) {
  const box = useRef<HTMLElement>(null);
  // What had focus when the dialog first rendered: the button that opened it.
  const opener = useRef(typeof document === 'undefined' ? null : document.activeElement as HTMLElement | null);
  const close = useRef(onClose); close.current = onClose;
  const blocked = useRef(busy); blocked.current = busy;
  useEffect(() => {
    const back = opener.current;
    box.current?.querySelector<HTMLElement>('select, input:not([hidden]), textarea, button:not([aria-label^="Close"])')?.focus();
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape' && !blocked.current) { event.preventDefault(); close.current(); } };
    document.addEventListener('keydown', onKey);
    // Focus goes back only once the dialog is really gone (a development remount runs this cleanup too).
    const section = box.current;
    return () => { document.removeEventListener('keydown', onKey); setTimeout(() => { if (!section?.isConnected && back?.isConnected) back.focus(); }, 0); };
  }, []);
  return <div role="dialog" aria-modal="true" aria-label={label} className="dlg"><section ref={box}>{children}</section></div>;
}
