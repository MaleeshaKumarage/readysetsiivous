import { test } from 'node:test';
import assert from 'node:assert/strict';
import { currentPlan, leg, suggestOrder, type OrderStop } from './visitOrder.ts';

const H = 3_600_000, M = 60_000;
const DAY = Date.UTC(2030, 0, 14, 6, 0); // 08:00 in Helsinki
const at = (h: number, m = 0) => DAY + (h - 8) * H + m * M;
const stop = (key: string, x: number, startH: number, endH: number, fixedReason: string | null = null): OrderStop =>
  ({ key, point: { x, y: 0 }, startMs: at(startH), endMs: at(endH), fixedReason });
const home = { x: 0, y: 0 };
const keys = (s: ReturnType<typeof suggestOrder>) => s.suggested?.stops.map(p => p.stop.key);

test('a leg is the estimated drive between two places, and nothing for an unknown place', () => {
  assert.deepEqual(leg(null, home, { x: 10, y: 0 }), { minutes: 23, km: 10 });
  assert.deepEqual(leg(null, null, { x: 10, y: 0 }), { minutes: 0, km: 0 });
});

test('the planned day drives the visits in time order from the start place', () => {
  const plan = currentPlan(home, [stop('C', 11, 12, 13), stop('A', 10, 8, 9), stop('B', -10, 10, 11)], null);
  assert.deepEqual(plan.stops.map(p => p.stop.key), ['A', 'B', 'C']);
  assert.equal(plan.driveMinutes, 23 + 42 + 43);
});

test('a zig-zag day is reordered to drive less, with new start times that leave room for each drive', () => {
  const result = suggestOrder(home, [stop('A', 10, 8, 9), stop('B', -10, 10, 11), stop('C', 11, 12, 13)], null);
  assert.deepEqual(keys(result), ['B', 'A', 'C']);
  assert.equal(result.savedMinutes, 108 - 71);
  const times = result.suggested!.stops.map(p => [p.startMs, p.endMs]);
  // Leaves at 07:37 as today; B at 08:00, A after 42 min driving rounded up to 09:45, C after 6 min at 10:55.
  assert.deepEqual(times, [[at(8), at(9)], [at(9, 45), at(10, 45)], [at(10, 55), at(11, 55)]]);
});

test('a visit that cannot move keeps its time, and the others fit around it', () => {
  const result = suggestOrder(home, [stop('A', 10, 8, 9), stop('B', -10, 10, 11), stop('C', 11, 12, 13, 'Partner visit')], null);
  const fixed = result.suggested!.stops.find(p => p.stop.key === 'C')!;
  assert.equal(fixed.startMs, at(12));
  assert.ok(result.suggested!.stops.every(p => p.stop.key === 'C' || p.endMs <= at(12)));
});

test('a visit with no known place keeps its time', () => {
  const lost = { ...stop('X', 0, 9, 10), point: null };
  const result = suggestOrder(home, [stop('A', 10, 8, 9), lost, stop('B', -10, 10, 11), stop('C', 11, 12, 13)], null);
  assert.equal(result.suggested!.stops.find(p => p.stop.key === 'X')!.startMs, at(9));
});

test('no suggestion when the planned order is already the shortest', () => {
  const result = suggestOrder(home, [stop('A', 5, 8, 9), stop('B', 10, 10, 11), stop('C', 15, 12, 13)], null);
  assert.equal(result.suggested, null);
  assert.equal(result.savedMinutes, 0);
});

test('a new order never runs past the planned end of the day', () => {
  // A packed day: the reorder that saves driving would need more time than the day has.
  const result = suggestOrder(home, [stop('A', 10, 8, 10), stop('B', -10, 10, 12), stop('C', 11, 12, 14)], null);
  for (const p of result.suggested?.stops ?? []) assert.ok(p.endMs <= at(14));
});

test('a long day uses the quick search and still finds a shorter order', () => {
  const xs = [10, -10, 12, -12, 14, -14, 16, -16, 18];
  const stops = xs.map((x, i) => stop(`V${i}`, x, 7 + i, 7.5 + i));
  const result = suggestOrder(home, stops, null);
  assert.ok(result.savedMinutes > 0);
  assert.ok(result.suggested!.endMs <= stops.at(-1)!.endMs);
});
