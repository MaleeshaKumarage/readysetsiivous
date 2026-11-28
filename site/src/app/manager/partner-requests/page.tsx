'use client';

import { useEffect } from 'react';

/**
 * Partner operations moved into the Work queue. Notification links and bookmarks still point here, so they open the
 * manager's Work queue on partner work, and the old quotes tab opens the quotes.
 */
export default function PartnerRequestsPage() {
  useEffect(() => {
    const tab = new URLSearchParams(window.location.search).get('tab');
    window.location.replace(`/manager/work-queue/${tab === 'quotes' ? '?type=quote' : '?source=partner'}`);
  }, []);
  return <p role="status">Opening the Work queue…</p>;
}
