// Better visit order: the same visits of one employee on one day, in the order that drives the least.
// Pure functions, so the page and the unit tests share them. Driving is estimated from the Day map's road model.

import { driveMs, pathLength, route, type Point, type RoadGraph } from './dayMap.ts';

const MINUTE = 60_000;
/** New start times are rounded up to this step. */
export const STEP_MINUTES = 5;
/** A new order must save at least this much driving to be worth suggesting. */
export const MIN_SAVING_MINUTES = 5;
/** Above this many movable visits the exact search is replaced by a quick improve-by-swaps search. */
const EXACT_LIMIT = 7;

export interface OrderStop {
  key: string;
  point: Point | null;
  startMs: number;
  endMs: number;
  /** Why this visit keeps its time; null when it may move. */
  fixedReason: string | null;
}

export interface PlannedStop { stop: OrderStop; startMs: number; endMs: number; driveMinutes: number; km: number }
export interface DayPlan { stops: PlannedStop[]; driveMinutes: number; km: number; endMs: number }

export interface Suggestion { current: DayPlan; suggested: DayPlan | null; savedMinutes: number }

type Leg = { minutes: number; km: number };

/** A leg between two places. Unknown places add nothing, since the map cannot route them. */
export function leg(graph: RoadGraph | null, a: Point | null, b: Point | null): Leg {
  if (!a || !b) return { minutes: 0, km: 0 };
  const km = pathLength(route(graph, a, b));
  return { minutes: Math.round(driveMs(km) / MINUTE), km };
}

const roundUp = (ms: number) => Math.ceil(ms / (STEP_MINUTES * MINUTE)) * STEP_MINUTES * MINUTE;

/** The day as planned: visits in time order, driven from the start place. */
export function currentPlan(start: Point | null, stops: OrderStop[], graph: RoadGraph | null): DayPlan {
  const ordered = [...stops].sort((a, b) => a.startMs - b.startMs);
  let at: Point | null = start, driveMinutes = 0, km = 0;
  const planned = ordered.map(stop => {
    const step = leg(graph, at, stop.point);
    driveMinutes += step.minutes; km += step.km; at = stop.point ?? at;
    return { stop, startMs: stop.startMs, endMs: stop.endMs, driveMinutes: step.minutes, km: step.km };
  });
  return { stops: planned, driveMinutes, km, endMs: Math.max(...ordered.map(s => s.endMs)) };
}

/**
 * Times a visit order: each movable visit starts when the employee can get there, never before the day's first planned
 * start, and fixed visits keep their times. Null when a fixed visit cannot be reached in time or the day runs past its
 * planned end.
 */
function schedule(order: OrderStop[], legs: (a: OrderStop | null, b: OrderStop) => Leg, dayStart: number, dayEnd: number, leave: number): DayPlan | null {
  let t = leave, prev: OrderStop | null = null, driveMinutes = 0, km = 0;
  const planned: PlannedStop[] = [];
  for (const stop of order) {
    const step = legs(prev, stop);
    const arrive = t + step.minutes * MINUTE;
    let begin: number;
    if (stop.fixedReason !== null) {
      if (arrive > stop.startMs) return null;
      begin = stop.startMs;
    } else begin = Math.max(dayStart, roundUp(arrive));
    const end = begin + (stop.endMs - stop.startMs);
    if (end > dayEnd) return null;
    planned.push({ stop, startMs: begin, endMs: end, driveMinutes: step.minutes, km: step.km });
    driveMinutes += step.minutes; km += step.km; t = end; prev = stop;
  }
  return { stops: planned, driveMinutes, km, endMs: t };
}

const better = (a: DayPlan, b: DayPlan | null) => !b || a.driveMinutes < b.driveMinutes || (a.driveMinutes === b.driveMinutes && a.endMs < b.endMs);

function* permutations<T>(items: T[]): Generator<T[]> {
  if (items.length <= 1) { yield items; return; }
  for (let i = 0; i < items.length; i++) {
    const rest = [...items.slice(0, i), ...items.slice(i + 1)];
    for (const tail of permutations(rest)) yield [items[i], ...tail];
  }
}

/** Places movable visits between the fixed ones, which stay in their own time order. */
function merge(movable: OrderStop[], fixed: OrderStop[], slots: number[]): OrderStop[] {
  // slots[i] = how many fixed visits come before movable[i]; slots never decrease along movable's order.
  const out: OrderStop[] = []; let f = 0;
  movable.forEach((stop, i) => { while (f < slots[i]) out.push(fixed[f++]); out.push(stop); });
  while (f < fixed.length) out.push(fixed[f++]);
  return out;
}

function* slotChoices(count: number, fixedCount: number, from = 0): Generator<number[]> {
  if (count === 0) { yield []; return; }
  for (let s = from; s <= fixedCount; s++) for (const rest of slotChoices(count - 1, fixedCount, s)) yield [s, ...rest];
}

/**
 * The order of one employee's visits that drives the least, from the place they start the day. Visits that cannot move
 * (fixed reason) or have no known place keep their times. The suggestion is null when no order saves at least
 * MIN_SAVING_MINUTES.
 */
export function suggestOrder(start: Point | null, stops: OrderStop[], graph: RoadGraph | null): Suggestion {
  const current = currentPlan(start, stops, graph);
  const none = { current, suggested: null, savedMinutes: 0 };
  if (stops.length < 2) return none;
  const anchored = stops.map(s => s.point ? s : { ...s, fixedReason: s.fixedReason ?? 'Its address has no known place on the map' });
  const movable = anchored.filter(s => s.fixedReason === null);
  const fixed = anchored.filter(s => s.fixedReason !== null).sort((a, b) => a.startMs - b.startMs);
  if (movable.length < 2 && fixed.length === 0) return none;

  const cache = new Map<string, Leg>();
  const legs = (a: OrderStop | null, b: OrderStop) => {
    const id = `${a?.key ?? '^'}>${b.key}`;
    let found = cache.get(id);
    if (!found) { found = leg(graph, a ? a.point : start, b.point); cache.set(id, found); }
    return found;
  };
  const first = current.stops[0];
  const dayStart = first.startMs, dayEnd = current.endMs;
  // The employee leaves at the same time as today, so a shorter first drive never means an earlier start.
  const leave = dayStart - first.driveMinutes * MINUTE;

  let best: DayPlan | null = null;
  const consider = (order: OrderStop[]) => {
    const plan = schedule(order, legs, dayStart, dayEnd, leave);
    if (plan && better(plan, best)) best = plan;
  };
  if (movable.length <= EXACT_LIMIT && fixed.length <= 3) {
    for (const order of permutations(movable)) for (const slots of slotChoices(order.length, fixed.length)) consider(merge(order, fixed, slots));
  } else {
    // Many visits: start from the planned order and keep any swap of two movable visits that drives less.
    let order = current.stops.map(p => anchored.find(s => s.key === p.stop.key)!);
    consider(order);
    for (let improved = true; improved;) {
      improved = false;
      for (let i = 0; i < order.length; i++) for (let j = i + 1; j < order.length; j++) {
        if (order[i].fixedReason !== null || order[j].fixedReason !== null) continue;
        const next = [...order]; [next[i], next[j]] = [next[j], next[i]];
        const before: DayPlan | null = best;
        consider(next);
        if (best !== before) { order = next; improved = true; }
      }
    }
  }
  const found = best as DayPlan | null;
  if (!found) return none;
  const saved = current.driveMinutes - found.driveMinutes;
  const changed = found.stops.some(p => p.startMs !== p.stop.startMs);
  return saved >= MIN_SAVING_MINUTES && changed ? { current, suggested: found, savedMinutes: saved } : none;
}
