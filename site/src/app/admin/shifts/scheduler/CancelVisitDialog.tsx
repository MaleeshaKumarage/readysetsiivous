'use client';

import { useState } from 'react';
import { adminShifts, type ScheduleVisit } from '@/lib/adminApi';
import { Dialog } from './Dialog';

const CUSTOMER_CANCELLED = 2;
const COMPANY_CANCELLED = 3;
const EXTRA = 4;

/**
 * Whether the Scheduler can cancel a visit: null when it can, a reason to show when it cannot, or 'none' for no button.
 * Scheduled and needs-action visits can be cancelled, and a visit waiting for acceptance when it was added by hand.
 * Partner bookings are cancelled through Partner requests, and started, done or invoiced work stays.
 */
export function cancelLock(kind: string, visit: ScheduleVisit | null): string | null {
  if (!visit) return 'none';
  if (visit.isPartnerBooking) return 'Partner visit: cancel it through Partner requests.';
  if (kind === 'offered') return visit.status === EXTRA && visit.extraExceptionId ? null : 'none';
  if (kind !== 'sched' && kind !== 'needs') return 'none';
  return visit.moveLockReason ?? null;
}

type Props = {
  visit: ScheduleVisit; title: string; when: string; busy: boolean; setBusy: (busy: boolean) => void; onClose: () => void;
  /** Puts a moved visit back at its time with its own change record, for Undo. */
  moveBack: (visit: ScheduleVisit) => Promise<unknown>;
  onCancelled: (undo: () => Promise<void>) => void;
};

/** Cancels one visit with who cancelled it and a reason. Undo restores it. */
export function CancelVisitDialog({ visit, title, when, busy, setBusy, onClose, moveBack, onCancelled }: Props) {
  const [by, setBy] = useState(COMPANY_CANCELLED);
  const [reason, setReason] = useState('');
  const [error, setError] = useState('');
  const save = async () => {
    if (busy) return;
    const text = reason.trim();
    if (!text) { setError('Enter a reason.'); return; }
    setBusy(true); setError('');
    try {
      let undo: () => Promise<void>;
      if (visit.status === EXTRA) {
        // A visit added by hand is cancelled by its id and restored with its number and details.
        const id = (visit.extraExceptionId ?? visit.exceptionId)!;
        await adminShifts.cancelVisit(visit.shiftId, id, { status: by, reason: text });
        undo = async () => { await adminShifts.restoreVisit(visit.shiftId, id); };
      } else {
        // A scheduled visit is cancelled as a change to that one date; a moved visit keeps its change record.
        const saved = await adminShifts.saveOccurrenceException(visit.shiftId, {
          id: visit.exceptionId ?? null, originalStartUtc: visit.originalStartUtc ?? visit.startUtc,
          startUtc: visit.startUtc, endUtc: visit.endUtc, status: by, reason: text, employeeId: visit.visitEmployeeId ?? null,
        });
        undo = visit.exceptionId
          ? async () => { await moveBack(visit); }
          : async () => { if (saved?.exceptionId) await adminShifts.deleteOccurrenceException(visit.shiftId, saved.exceptionId); };
      }
      onCancelled(undo);
    } catch (failure) {
      setError(failure instanceof Error && failure.message ? failure.message : 'Could not cancel this visit.');
    } finally { setBusy(false); }
  };
  return <Dialog label="Cancel visit" busy={busy} onClose={onClose}>
    <div className="dlg-head"><strong>Cancel visit</strong><button type="button" className="btn btn-ghost x" aria-label="Close cancel visit" disabled={busy} onClick={onClose}>×</button></div>
    <strong>{title}</strong>
    <span style={{ fontSize: 14, fontVariantNumeric: 'tabular-nums' }}>{when}</span>
    <p className="note">The visit leaves the employee's schedule and is not invoiced. You can undo it here, or restore it later from the work order's visit list.</p>
    <label className="field">Cancelled by<select className="input" value={by} onChange={event => setBy(Number(event.currentTarget.value))}>
      <option value={COMPANY_CANCELLED}>Company cancelled</option>
      <option value={CUSTOMER_CANCELLED}>Customer cancelled</option>
    </select></label>
    <label className="field">Reason<input className="input" type="text" maxLength={500} value={reason} onChange={event => setReason(event.currentTarget.value)} /></label>
    {error && <p role="alert" className="alert">{error}</p>}
    <div className="dlg-foot"><button type="button" className="btn btn-ghost" disabled={busy} onClick={onClose}>Keep visit</button><button type="button" className="btn btn-primary" disabled={busy} onClick={() => { void save(); }}>Cancel visit</button></div>
  </Dialog>;
}
