'use client';

import './keys.css';
import { keyWhere, type ApartmentKey } from '@/lib/keyApi';

/** An apartment's keys hanging on a rail. Each shows its number and where it is; an outline is a key we do not have. */
export function KeyRail({ keys, onOpen }: { keys: ApartmentKey[]; onOpen: (key: ApartmentKey) => void }) {
  return (
    <div className="key-rail">
      {keys.map(key => (
        <button key={key.id} type="button" className="key-hook" data-place={key.place} onClick={() => onOpen(key)} aria-label={`Key ${key.number}: ${keyWhere(key)}`}>
          <svg width="30" height="66" viewBox="0 0 34 74" aria-hidden="true">
            <path className="key-ring" d="M17 0v9" />
            <path className="key-shape" fillRule="evenodd" d="M17 6a13 13 0 0 1 4 25.4V68l-4 5-4-5v-5H8v-5h5v-5H9v-5h4V31.4A13 13 0 0 1 17 6Zm0 4a4 4 0 1 0 0 8 4 4 0 0 0 0-8Z" />
          </svg>
          <b>{key.number}</b>
          <span>{keyWhere(key)}</span>
        </button>
      ))}
    </div>
  );
}
