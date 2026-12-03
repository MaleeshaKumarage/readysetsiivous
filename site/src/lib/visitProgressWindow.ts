// The API returns at most one year of visits per request. A work order up to a year long is counted whole; a longer or
// open-ended one is counted over the year around today (about six months either side), kept inside its own dates.
const DAY_MS = 86_400_000;
const iso = (ms: number) => new Date(ms).toISOString().slice(0, 10);
const parse = (date: string) => Date.parse(date.slice(0, 10) + 'T00:00:00Z');

export interface VisitProgressWindow { from: string; to: string; partial: boolean }

export function visitProgressWindow(validFrom: string | null | undefined, validUntil: string | null | undefined, today: string): VisitProgressWindow {
  const start = parse(validFrom ?? today);
  const end = validUntil ? parse(validUntil) : Number.POSITIVE_INFINITY;
  if (end - start <= 364 * DAY_MS) return { from: iso(start), to: iso(end), partial: false };
  let from = Math.max(start, parse(today) - 182 * DAY_MS);
  let to = from + 364 * DAY_MS;
  if (to > end) { to = end; from = Math.max(start, to - 364 * DAY_MS); }
  return { from: iso(from), to: iso(to), partial: true };
}
