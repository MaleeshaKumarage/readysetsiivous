// Today's date as YYYY-MM-DD in the browser's time zone.
export function todayLocal(): string {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
}

// Keys are normally collected or handed over on the requested day. Completing earlier is allowed after a confirmation.
export function keyRequestNotYetDue(date: string): boolean { return date > todayLocal(); }
export function keyRequestDueText(date: string): string { return `This request is for ${date}. Marking it completed now asks you to confirm first.`; }

/** Asks before a key request is marked completed ahead of its day. True when it may go ahead. */
export function confirmKeyRequestCompletion(date: string): boolean {
  if (!keyRequestNotYetDue(date)) return true;
  return window.confirm(`This key request is for ${date}, which is later than today. Mark it completed now?`);
}
