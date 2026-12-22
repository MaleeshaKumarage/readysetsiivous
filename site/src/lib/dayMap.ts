// The admin Day map's model: where each visit is, how each employee's day runs by planned or recorded times,
// and what an employee is doing at any moment. Pure functions, so the page and the unit tests share them.

export type Mode = 'plan' | 'actual';
export type LatLon = [number, number];
/** Kilometres east (x) and north (y) of 64.5 N, 25.5 E. */
export type Point = { x: number; y: number };

export interface PostalTable { codes: Record<string, LatLon>; towns: Record<string, LatLon> }

export interface DayVisit {
  key: string; shiftId: string; employeeId: string;
  companyName: string; branchName: string; address: string;
  startMs: number; endMs: number;
  /** Recorded work times from the work order calendar; null when nothing is recorded. */
  actualStartMs: number | null; actualEndMs: number | null;
  point: Point | null;
}

/** How a visit counts in the chosen mode. plan: by its planned times. The rest are by recorded times:
 *  done (start and finish recorded), open (started, still before its planned end), nofinish (started, planned end passed),
 *  none (no start recorded, planned start passed), future (not started, planned start still ahead). */
export type Recorded = 'plan' | 'done' | 'open' | 'nofinish' | 'none' | 'future';
export interface VisitTiming { rec: Recorded; workStart: number; workEnd: number; lateMinutes: number }
export interface Leg { pts: Point[]; len: number; depart: number; arrive: number; to: DayVisit }
export interface PersonDay { visits: DayVisit[]; timing: Map<string, VisitTiming>; legs: Leg[]; stops: DayVisit[] }

export type StateKind = 'before' | 'drive' | 'clean' | 'wait' | 'done' | 'none';
export interface PersonState {
  kind: StateKind; pos: Point | null; dir: Point | null; leg: Leg | null; visit: DayVisit | null; late: number;
}

/** A start recorded this many minutes after the planned start counts as late. */
export const LATE_MINUTES = 10;

const LON0 = 25.5, LAT0 = 64.5, KM = 111.32, COS0 = Math.cos(LAT0 * Math.PI / 180);
export const project = ([lat, lon]: LatLon): Point => ({ x: (lon - LON0) * KM * COS0, y: (lat - LAT0) * KM });

/** The five-digit postal code in an address such as "Mill Street 4, 00100 Helsinki". */
export function postalCodeOf(address: string | null | undefined): string | null {
  return address?.match(/\b(\d{5})\b/)?.[1] ?? null;
}

/** Where an address is: its postal code area, else its town. Null when neither is known. */
export function locate(address: string | null | undefined, table: PostalTable): LatLon | null {
  if (!address) return null;
  const code = postalCodeOf(address);
  if (code && table.codes[code]) return table.codes[code];
  const last = address.split(',').pop()!.replace(/\b\d{5}\b/, '').trim().toLowerCase();
  return (last && table.towns[last]) || null;
}

const distance = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y);
export const pathLength = (pts: Point[]) => pts.reduce((sum, p, i) => i ? sum + distance(pts[i - 1], p) : 0, 0);
/** Estimated driving time, only to animate the trip: about 32 km/h in town and 80 km/h between towns, plus parking. */
export const driveMs = (km: number) => (km / (km > 25 ? 80 : 32) * 60 + 4) * 60_000;

// ---------- Road routing over the map's main roads ----------
type RoadNode = Point & { adj: [RoadNode, number][] };
export interface RoadGraph { nodes: RoadNode[] }

export function buildRoadGraph(roads: { p: [number, number][] }[]): RoadGraph {
  const byKey = new Map<string, RoadNode>();
  const node = ([x, y]: [number, number]) => {
    const key = `${Math.round(x / 1.2)}_${Math.round(y / 1.2)}`;
    let found = byKey.get(key);
    if (!found) { found = { x, y, adj: [] }; byKey.set(key, found); }
    return found;
  };
  for (const road of roads) for (let i = 1; i < road.p.length; i++) {
    const a = node(road.p[i - 1]), b = node(road.p[i]);
    if (a === b) continue;
    const d = distance(a, b);
    a.adj.push([b, d]); b.adj.push([a, d]);
  }
  return { nodes: [...byKey.values()] };
}

function nearest(graph: RoadGraph, p: Point): [RoadNode | null, number] {
  let best: RoadNode | null = null, bestDistance = Infinity;
  for (const n of graph.nodes) { const d = distance(n, p); if (d < bestDistance) { bestDistance = d; best = n; } }
  return [best, bestDistance];
}

function shortestPath(from: RoadNode, to: RoadNode): RoadNode[] | null {
  const dist = new Map<RoadNode, number>([[from, 0]]), prev = new Map<RoadNode, RoadNode>(), done = new Set<RoadNode>();
  const heap: [number, RoadNode][] = [[0, from]];
  const push = (entry: [number, RoadNode]) => {
    heap.push(entry);
    for (let i = heap.length - 1; i > 0;) { const p = (i - 1) >> 1; if (heap[p][0] <= heap[i][0]) break; [heap[p], heap[i]] = [heap[i], heap[p]]; i = p; }
  };
  const pop = () => {
    const top = heap[0], last = heap.pop()!;
    if (heap.length) {
      heap[0] = last;
      for (let i = 0; ;) {
        const l = 2 * i + 1, r = l + 1; let m = i;
        if (l < heap.length && heap[l][0] < heap[m][0]) m = l;
        if (r < heap.length && heap[r][0] < heap[m][0]) m = r;
        if (m === i) break;
        [heap[m], heap[i]] = [heap[i], heap[m]]; i = m;
      }
    }
    return top;
  };
  while (heap.length) {
    const [d, u] = pop();
    if (done.has(u)) continue;
    done.add(u);
    if (u === to) break;
    for (const [v, w] of u.adj) { const nd = d + w; if (nd < (dist.get(v) ?? Infinity)) { dist.set(v, nd); prev.set(v, u); push([nd, v]); } }
  }
  if (!done.has(to)) return null;
  const path: RoadNode[] = [];
  for (let u: RoadNode | undefined = to; u; u = prev.get(u)) path.unshift(u);
  return path;
}

/** The trip from a to b along the main roads, or a straight line for short trips and places far from a main road. */
export function route(graph: RoadGraph | null, a: Point, b: Point): Point[] {
  const direct = distance(a, b);
  if (!graph || direct < 14) return [a, b];
  const [na, da] = nearest(graph, a), [nb, db] = nearest(graph, b);
  if (!na || !nb || da > direct * 0.35 || db > direct * 0.35) return [a, b];
  const path = shortestPath(na, nb);
  if (!path) return [a, b];
  const pts = [a, ...path.map(({ x, y }) => ({ x, y })), b];
  return pathLength(pts) > direct * 2.2 ? [a, b] : pts;
}

// ---------- One employee's day ----------
export function timingOf(visit: DayVisit, mode: Mode, now: number): VisitTiming {
  if (mode === 'plan') return { rec: 'plan', workStart: visit.startMs, workEnd: visit.endMs, lateMinutes: 0 };
  const { actualStartMs: start, actualEndMs: end } = visit;
  if (start === null) return { rec: visit.startMs > now ? 'future' : 'none', workStart: visit.startMs, workEnd: visit.endMs, lateMinutes: 0 };
  const lateMinutes = Math.round((start - visit.startMs) / 60_000);
  if (end !== null) return { rec: 'done', workStart: start, workEnd: Math.max(end, start), lateMinutes };
  if (now < visit.endMs) return { rec: 'open', workStart: start, workEnd: Math.max(now, start + 60_000), lateMinutes };
  return { rec: 'nofinish', workStart: start, workEnd: visit.endMs, lateMinutes };
}

const counted = (rec: Recorded) => rec === 'plan' || rec === 'done' || rec === 'open' || rec === 'nofinish';

/** Builds the trips between an employee's visits. Without a home address the day starts at the first visit. */
export function buildDay(visits: DayVisit[], mode: Mode, now: number, graph: RoadGraph | null): PersonDay {
  const ordered = [...visits].sort((a, b) => a.startMs - b.startMs);
  const timing = new Map(ordered.map(v => [v.key, timingOf(v, mode, now)]));
  const stops = ordered.filter(v => v.point && counted(timing.get(v.key)!.rec))
    .sort((a, b) => timing.get(a.key)!.workStart - timing.get(b.key)!.workStart);
  const legs: Leg[] = [];
  for (let i = 1; i < stops.length; i++) {
    const from = stops[i - 1], to = stops[i], prevEnd = timing.get(from.key)!.workEnd, t = timing.get(to.key)!;
    const pts = route(graph, from.point!, to.point!), len = pathLength(pts), drive = driveMs(len);
    let depart: number, arrive: number;
    if (mode === 'plan') { depart = Math.max(to.startMs - drive, prevEnd); arrive = depart + drive; }
    else { arrive = t.workStart; depart = Math.min(arrive, Math.max(arrive - drive, prevEnd)); }
    if (pts.length < 2 || len === 0) continue;
    legs.push({ pts, len, depart, arrive, to });
  }
  return { visits: ordered, timing, legs, stops };
}

function along(pts: Point[], len: number, fraction: number): { pos: Point; dir: Point } {
  const target = fraction * len;
  let acc = 0;
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1], b = pts[i], s = distance(a, b);
    if (acc + s >= target || i === pts.length - 1) {
      const u = s ? Math.min(1, Math.max(0, (target - acc) / s)) : 0;
      return { pos: { x: a.x + (b.x - a.x) * u, y: a.y + (b.y - a.y) * u }, dir: { x: b.x - a.x, y: b.y - a.y } };
    }
    acc += s;
  }
  return { pos: pts[pts.length - 1], dir: { x: 0, y: 1 } };
}

/** What the employee is doing at time t. */
export function stateAt(day: PersonDay, t: number, mode: Mode): PersonState {
  const base = { dir: null, leg: null, late: 0 };
  if (!day.stops.length) return { ...base, kind: 'none', pos: null, visit: null };
  const first = day.stops[0], ft = day.timing.get(first.key)!;
  const late = (v: DayVisit) => { const m = day.timing.get(v.key)!.lateMinutes; return mode === 'actual' && m >= LATE_MINUTES ? m : 0; };
  // Before the first trip the employee is still on the way to work: nothing to show yet.
  if (t < ft.workStart) return { ...base, kind: 'before', pos: first.point, visit: first };
  for (let i = 0; i < day.stops.length; i++) {
    const v = day.stops[i], vt = day.timing.get(v.key)!, next = day.stops[i + 1];
    const leg = next ? day.legs.find(l => l.to === next) ?? null : null;
    const lastOpen = !next && vt.rec === 'open';
    if (t >= vt.workStart && (t < vt.workEnd || lastOpen)) return { ...base, kind: 'clean', pos: v.point, visit: v, late: late(v) };
    if (next && t >= vt.workEnd) {
      if (leg && t >= leg.depart && t < leg.arrive) {
        const { pos, dir } = along(leg.pts, leg.len, (t - leg.depart) / (leg.arrive - leg.depart));
        return { kind: 'drive', pos, dir, leg, visit: next, late: 0 };
      }
      const nextStart = day.timing.get(next.key)!.workStart;
      if (t < (leg ? leg.depart : nextStart)) return { ...base, kind: 'wait', pos: v.point, visit: v };
    }
  }
  const last = day.stops[day.stops.length - 1];
  return { ...base, kind: 'done', pos: last.point, visit: last };
}

/** The local hours the timeline covers: 06:00–20:00, widened to the day's first and last visit. */
export function timelineRange(dayStartMs: number, visits: { startMs: number; endMs: number; actualStartMs?: number | null; actualEndMs?: number | null }[]) {
  const hour = 3_600_000;
  let from = dayStartMs + 6 * hour, to = dayStartMs + 20 * hour;
  for (const v of visits) {
    from = Math.min(from, Math.floor((Math.min(v.startMs, v.actualStartMs ?? Infinity) - dayStartMs) / hour) * hour + dayStartMs);
    to = Math.max(to, Math.ceil((Math.max(v.endMs, v.actualEndMs ?? -Infinity) - dayStartMs) / hour) * hour + dayStartMs);
  }
  return { from: Math.max(dayStartMs, from), to: Math.min(dayStartMs + 24 * hour, to) };
}

/** UTC milliseconds of local midnight of `day` (YYYY-MM-DD) in the given IANA time zone. */
export function zonedMidnight(day: string, timeZone: string): number {
  const [y, m, d] = day.split('-').map(Number);
  const guess = Date.UTC(y, m - 1, d);
  const offsetAt = (ms: number) => {
    const parts = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' })
      .formatToParts(ms).map(p => [p.type, p.value]));
    return Date.UTC(+parts.year, +parts.month - 1, +parts.day, +parts.hour, +parts.minute, +parts.second) - ms;
  };
  const first = guess - offsetAt(guess);
  return guess - offsetAt(first);
}

/** Today's date (YYYY-MM-DD) in the given time zone. */
export function zonedToday(timeZone: string, now = Date.now()): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
}

// ---------- Wording shared by the map labels and the employee list ----------
type TimeFormat = (ms: number) => string;
export interface StatusText { badge: string; tone: 'muted' | 'drive' | 'clean' | 'late' | 'warn'; line: string }

/** The list badge and the one-line status for an employee at a moment. */
export function statusText(day: PersonDay, state: PersonState, mode: Mode, hm: TimeFormat): StatusText {
  const v = state.visit, t = v ? day.timing.get(v.key)! : null, customer = v?.companyName || v?.branchName || 'the visit';
  switch (state.kind) {
    case 'none': return mode === 'actual'
      ? { badge: 'No times', tone: 'warn', line: 'No work time recorded' }
      : { badge: 'Not on map', tone: 'muted', line: 'No visit address on the map' };
    case 'before': return { badge: 'Not started', tone: 'muted', line: `First visit ${hm(t!.workStart)} · ${customer}` };
    case 'drive': return { badge: 'Driving', tone: 'drive', line: mode === 'plan' ? `Driving to ${customer} · due ${hm(v!.startMs)}` : `Driving to ${customer} · started work ${hm(t!.workStart)}` };
    case 'clean': {
      const late = state.late ? ` · ${state.late} min late` : '';
      const line = mode === 'plan' ? `Cleaning at ${customer} · ${hm(v!.startMs)}–${hm(v!.endMs)}`
        : t!.rec === 'open' ? `Cleaning at ${customer} · started ${hm(t!.workStart)}, not finished`
        : t!.rec === 'nofinish' ? `Cleaning at ${customer} · started ${hm(t!.workStart)}, no finish recorded`
        : `Cleaning at ${customer} · ${hm(t!.workStart)}–${hm(t!.workEnd)}`;
      return { badge: state.late ? 'Started late' : 'Cleaning', tone: state.late ? 'late' : 'clean', line: line + late };
    }
    case 'wait': return { badge: 'Between visits', tone: 'muted', line: `Finished at ${customer} · ${hm(t!.workEnd)}` };
    default: return { badge: 'Done', tone: 'muted', line: `Day done · last visit ${customer}` };
  }
}

/** The text on a visit's building label: who, and the planned or recorded times. warn marks a missing recording. */
export function visitLine(v: DayVisit, timing: VisitTiming, mode: Mode, hm: TimeFormat): { line: string; warn: boolean } {
  const planned = `${hm(v.startMs)}–${hm(v.endMs)}`;
  if (mode === 'plan') return { line: planned, warn: false };
  switch (timing.rec) {
    case 'none': return { line: `Planned ${planned} · No work time recorded`, warn: true };
    case 'future': return { line: `Planned ${planned} · Not started yet`, warn: false };
    case 'open': return { line: `Planned ${planned} · Started ${hm(timing.workStart)}`, warn: false };
    case 'nofinish': return { line: `Planned ${planned} · Started ${hm(timing.workStart)}, no finish recorded`, warn: true };
    default: {
      const late = timing.lateMinutes >= LATE_MINUTES ? ` · ${timing.lateMinutes} min late` : '';
      return { line: `Planned ${planned} · Actual ${hm(timing.workStart)}–${hm(timing.workEnd)}${late}`, warn: false };
    }
  }
}

export interface DaySummary { visits: number; employees: number; driving: number; cleaning: number; done: number; onTime: number; late: number; unrecorded: number; hours: number }

/** The numbers on the summary cards at time t. Hours count recorded work up to now. */
export function summarize(days: PersonDay[], t: number, mode: Mode, now: number): DaySummary {
  const s: DaySummary = { visits: 0, employees: days.length, driving: 0, cleaning: 0, done: 0, onTime: 0, late: 0, unrecorded: 0, hours: 0 };
  for (const day of days) {
    const state = stateAt(day, t, mode);
    if (state.kind === 'drive') s.driving++;
    if (state.kind === 'clean') s.cleaning++;
    for (const v of day.visits) {
      const timing = day.timing.get(v.key)!;
      s.visits++;
      if (timing.rec !== 'none' && timing.rec !== 'future' && timing.rec !== 'open' && t >= timing.workEnd) s.done++;
      if (mode !== 'actual') continue;
      if (timing.rec === 'none') s.unrecorded++;
      else if (timing.rec !== 'future') {
        if (timing.lateMinutes >= LATE_MINUTES) s.late++; else s.onTime++;
        s.hours += Math.max(0, Math.min(timing.workEnd, now) - timing.workStart) / 3_600_000;
      }
    }
  }
  return s;
}
