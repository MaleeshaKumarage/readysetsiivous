import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildDay, buildRoadGraph, locate, postalCodeOf, project, route, stateAt, statusText, summarize, timelineRange, timingOf, visitLine, zonedMidnight, zonedToday, type DayVisit } from './dayMap.ts';

const H = 3_600_000, M = 60_000;
const DAY = Date.UTC(2030, 0, 14, 0, 0) - 2 * H; // local midnight in Helsinki (UTC+2)
const visit = (key: string, startH: number, endH: number, point: { x: number; y: number } | null, actual: [number | null, number | null] = [null, null]): DayVisit => ({
  key, shiftId: key, employeeId: 'e', companyName: key, branchName: key, address: '',
  startMs: DAY + startH * H, endMs: DAY + endH * H,
  actualStartMs: actual[0] === null ? null : DAY + actual[0] * H, actualEndMs: actual[1] === null ? null : DAY + actual[1] * H, point,
});

test('the postal code in an address places the visit, and the town is the fallback', () => {
  const table = { codes: { '00100': [60.17, 24.93] as [number, number] }, towns: { espoo: [60.2, 24.66] as [number, number] } };
  assert.equal(postalCodeOf('Mill Street 4, 00100 Helsinki'), '00100');
  assert.deepEqual(locate('Mill Street 4, 00100 Helsinki', table), [60.17, 24.93]);
  assert.deepEqual(locate('Tie 1, 99999 Espoo', table), [60.2, 24.66]);
  assert.equal(locate('Somewhere 1', table), null);
  assert.equal(locate(null, table), null);
});

test('the projection puts Helsinki south and west of the centre', () => {
  const p = project([60.17, 24.93]);
  assert.ok(p.y < -450 && p.y > -500);
  assert.ok(p.x < 0);
});

test('planned mode uses planned times and drives between visits so the employee arrives on time', () => {
  const a = visit('a', 8, 10, { x: 0, y: 0 }), b = visit('b', 11, 12, { x: 10, y: 0 });
  const day = buildDay([b, a], 'plan', DAY, null);
  assert.deepEqual(day.stops.map(v => v.key), ['a', 'b']);
  assert.equal(day.legs.length, 1);
  assert.equal(day.legs[0].arrive, b.startMs);
  assert.equal(stateAt(day, DAY + 7 * H, 'plan').kind, 'before');
  assert.equal(stateAt(day, DAY + 9 * H, 'plan').kind, 'clean');
  assert.equal(stateAt(day, DAY + 10 * H + 5 * M, 'plan').kind, 'wait');
  const driving = stateAt(day, day.legs[0].depart + 1000, 'plan');
  assert.equal(driving.kind, 'drive');
  assert.equal(driving.visit?.key, 'b');
  assert.equal(stateAt(day, DAY + 13 * H, 'plan').kind, 'done');
});

test('actual mode follows recorded times, skips visits with nothing recorded and flags late starts', () => {
  const now = DAY + 15 * H;
  const a = visit('a', 8, 10, { x: 0, y: 0 }, [8.25, 10.5]);   // 15 min late
  const missed = visit('m', 11, 12, { x: 5, y: 5 });             // nothing recorded
  const open = visit('o', 14, 17, { x: 10, y: 0 }, [14, null]);  // started, not finished yet
  const future = visit('f', 18, 19, { x: 20, y: 0 });
  const day = buildDay([a, missed, open, future], 'actual', now, null);
  assert.deepEqual(day.stops.map(v => v.key), ['a', 'o']);
  assert.equal(day.timing.get('m')!.rec, 'none');
  assert.equal(day.timing.get('f')!.rec, 'future');
  assert.equal(day.timing.get('o')!.rec, 'open');
  const cleaning = stateAt(day, DAY + 9 * H, 'actual');
  assert.equal(cleaning.kind, 'clean');
  assert.equal(cleaning.late, 15);
  assert.equal(day.legs[0].arrive, open.actualStartMs);
  // An open visit keeps the employee there after "now".
  assert.equal(stateAt(day, DAY + 16.5 * H, 'actual').kind, 'clean');
});

test('a start with no finish after the planned end counts as no finish recorded', () => {
  const v = visit('v', 8, 10, { x: 0, y: 0 }, [8, null]);
  assert.equal(timingOf(v, 'actual', DAY + 12 * H).rec, 'nofinish');
  assert.equal(timingOf(v, 'actual', DAY + 9 * H).rec, 'open');
});

test('visits without a place are kept in the day but get no trip', () => {
  const day = buildDay([visit('a', 8, 9, null), visit('b', 10, 11, { x: 1, y: 1 })], 'plan', DAY, null);
  assert.equal(day.visits.length, 2);
  assert.deepEqual(day.stops.map(v => v.key), ['b']);
  assert.equal(day.legs.length, 0);
  assert.equal(stateAt(buildDay([], 'plan', DAY, null), DAY, 'plan').kind, 'none');
});

test('long trips follow the road network and short ones go straight', () => {
  const graph = buildRoadGraph([{ p: [[0, 0], [50, 0], [50, 50]] }]);
  const long = route(graph, { x: 1, y: 1 }, { x: 49, y: 49 });
  assert.ok(long.length > 2);
  assert.deepEqual(long[long.length - 1], { x: 49, y: 49 });
  assert.equal(route(graph, { x: 0, y: 0 }, { x: 5, y: 0 }).length, 2);
  assert.equal(route(null, { x: 0, y: 0 }, { x: 100, y: 0 }).length, 2);
});

test('the timeline covers 06–20 and widens to early or late visits', () => {
  assert.deepEqual(timelineRange(DAY, []), { from: DAY + 6 * H, to: DAY + 20 * H });
  const range = timelineRange(DAY, [{ startMs: DAY + 4.5 * H, endMs: DAY + 21.25 * H }]);
  assert.deepEqual(range, { from: DAY + 4 * H, to: DAY + 22 * H });
});

test('local midnight and today follow the tenant time zone', () => {
  assert.equal(zonedMidnight('2030-01-14', 'Europe/Helsinki'), Date.UTC(2030, 0, 13, 22));
  assert.equal(zonedMidnight('2030-07-14', 'Europe/Helsinki'), Date.UTC(2030, 6, 13, 21));
  assert.equal(zonedToday('Europe/Helsinki', Date.UTC(2030, 0, 13, 23)), '2030-01-14');
});

test('status lines and summary numbers describe the day in plain words', () => {
  const hm = (ms: number) => new Date(ms).toISOString().slice(11, 16);
  const now = DAY + 15 * H;
  const day = buildDay([visit('a', 8, 10, { x: 0, y: 0 }, [8.5, 10]), visit('m', 11, 12, { x: 5, y: 5 })], 'actual', now, null);
  const s = statusText(day, stateAt(day, DAY + 9 * H, 'actual'), 'actual', hm);
  assert.equal(s.badge, 'Started late');
  assert.match(s.line, /Cleaning at a · 06:30–08:00 · 30 min late/);
  assert.equal(visitLine(day.visits[1], day.timing.get('m')!, 'actual', hm).warn, true);
  const sum = summarize([day], DAY + 9 * H, 'actual', now);
  assert.deepEqual([sum.visits, sum.late, sum.onTime, sum.unrecorded, sum.cleaning], [2, 1, 0, 1, 1]);
  assert.equal(sum.hours, 1.5);
});
