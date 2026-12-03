// Today's date as YYYY-MM-DD in the browser's time zone.
export function todayLocal(): string {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
}

// Keys are collected or handed over on the requested day, so a request cannot be marked completed before it.
export function keyRequestNotYetDue(date: string): boolean { return date > todayLocal(); }
export function keyRequestDueText(date: string): string { return `Can be marked completed from ${date}.`; }
