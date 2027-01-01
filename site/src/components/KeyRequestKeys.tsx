'use client';

import './key-request-keys.css';
import { useState } from 'react';
import { keyOpens } from '@/lib/keyApi';
import type { KeyRequest, KeysChanged } from '@/lib/partnerApi';

const placeText = (choice: { place: string; employeeName?: string | null }) => choice.place === 'Employee' ? `with ${choice.employeeName ?? 'an employee'}` : choice.place === 'Office' ? 'in the office' : '';

/**
 * Completing a key pickup or handover by saying exactly which keys changed hands. Used by the employee, the Work queue and
 * the Scheduler. Keys start unticked, so a key is only recorded when someone has looked at it.
 */
export function KeyRequestComplete({ request, busy, buttonClass, onComplete }: {
  request: KeyRequest; busy: boolean; buttonClass: string; onComplete: (keys: KeysChanged) => void;
}) {
  const [ticked, setTicked] = useState<string[]>([]);
  const [typed, setTyped] = useState('');
  const [error, setError] = useState('');
  const handover = request.kind === 'Handover', choices = request.keyChoices ?? [];

  function complete() {
    const keyIds = ticked.filter(id => choices.some(choice => choice.id === id));
    const newNumbers = typed.split(',').map(number => number.trim()).filter(Boolean);
    if (keyIds.length + newNumbers.length === 0 && (!handover || choices.length > 0)) {
      setError(handover ? 'Tick the keys that were given back.' : choices.length ? 'Tick the keys that were received, or type a number.' : 'Type the number of each key that was received.');
      return;
    }
    setError('');
    onComplete({ keyIds, newNumbers });
  }

  return (
    <div className="key-pick">
      {choices.length > 0 && <fieldset>
        <legend>{handover ? 'Which keys were given back?' : 'Which keys were received?'}</legend>
        {choices.map(choice => <label key={choice.id} className="key-pick-row">
          <input type="checkbox" checked={ticked.includes(choice.id)} disabled={busy}
            onChange={event => { const on = event.currentTarget.checked; setError(''); setTicked(list => on ? [...list, choice.id] : list.filter(id => id !== choice.id)); }} />
          <span><b>{choice.number}</b><small>{[keyOpens(choice), `tag ${choice.tag}`, placeText(choice)].filter(Boolean).join(', ')}</small></span>
        </label>)}
      </fieldset>}
      <label className="key-pick-more">{choices.length ? 'A key that is not in the list? Type its number' : handover ? 'No keys are registered for this apartment. Type the number, if the key has one' : 'Number on the key'}
        <input type="text" value={typed} disabled={busy} maxLength={400} autoComplete="off" onChange={event => { setTyped(event.currentTarget.value); setError(''); }} />
        <small>Separate several numbers with commas.</small>
      </label>
      {error && <p role="alert" className="key-pick-error">{error}</p>}
      <button type="button" className={buttonClass} disabled={busy} onClick={complete}>Mark completed</button>
    </div>
  );
}

/** What a completed request was about: the keys that changed hands, and any that were expected but did not. */
export function KeyRequestResult({ request }: { request: KeyRequest }) {
  const keys = request.keys ?? [];
  if (request.status !== 'Completed' || keys.length === 0) return null;
  const numbers = (changed: boolean) => keys.filter(key => key.changedHands === changed).map(key => key.number).join(', ');
  const handover = request.kind === 'Handover';
  return <div className="key-pick-result">
    {numbers(true) && <p>{handover ? 'Given back' : 'Received'}: <b>{numbers(true)}</b></p>}
    {numbers(false) && <p>{handover ? 'Not given back' : 'Not received'}: <b>{numbers(false)}</b></p>}
  </div>;
}
