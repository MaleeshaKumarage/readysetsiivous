import { test } from 'node:test';
import assert from 'node:assert/strict';
import { addCalendarDays, defaultPriceVersion, localInputValue, tenantLocalToUtc, undoVisitCopy, visitMatchesFilter, visitStatusOf } from './workOrderPage.ts';

const ZONE = 'Europe/Helsinki';
type Visit = Parameters<typeof visitStatusOf>[0];
const visit = (fields: Partial<Visit>) => fields as Visit;

test('a Helsinki time is saved as UTC in winter and summer, and shown as the same local time again', () => {
  assert.equal(tenantLocalToUtc('2030-01-14T08:00', ZONE), '2030-01-14T06:00:00.000Z');
  assert.equal(tenantLocalToUtc('2030-07-14T08:00', ZONE), '2030-07-14T05:00:00.000Z');
  for (const local of ['2030-01-14T08:00', '2030-07-14T08:00', '2030-01-01T00:00', '2030-12-31T23:59'])
    assert.equal(localInputValue(tenantLocalToUtc(local, ZONE), ZONE), local);
});

test('a time skipped when the clocks go forward is refused, and the times around it are not', () => {
  // Finland moves from 03:00 to 04:00 on 31 March 2030.
  assert.throws(() => tenantLocalToUtc('2030-03-31T03:30', ZONE), /does not exist in the tenant time zone/);
  assert.equal(tenantLocalToUtc('2030-03-31T02:59', ZONE), '2030-03-31T00:59:00.000Z');
  assert.equal(tenantLocalToUtc('2030-03-31T04:00', ZONE), '2030-03-31T01:00:00.000Z');
});

test('adding days crosses months, leap days and clock changes', () => {
  assert.equal(addCalendarDays('2030-01-31', 1), '2030-02-01');
  assert.equal(addCalendarDays('2028-02-28', 1), '2028-02-29');
  assert.equal(addCalendarDays('2030-03-30', 2), '2030-04-01');
  assert.equal(addCalendarDays('2030-01-01', -1), '2029-12-31');
});

test('the default price is the newest one already in force, or the first when all start later', () => {
  const from = (...dates: string[]) => dates.map(effectiveFrom => ({ effectiveFrom }));
  assert.equal(defaultPriceVersion(from('2021-01-01', '9999-01-01', '2020-01-01')), '2021-01-01');
  assert.equal(defaultPriceVersion(from('9999-06-01', '9999-01-01')), '9999-01-01');
  assert.equal(defaultPriceVersion([]), null);
  assert.equal(defaultPriceVersion(null), null);
});

test('visits are sorted into the filters by the status words the API sends', () => {
  assert.equal(visitStatusOf(visit({ workStatus: 'completed' })), 'completed');
  assert.equal(visitStatusOf(visit({ workStatus: 'in-progress' })), 'ongoing');
  assert.equal(visitStatusOf(visit({ workStatus: 'needs-action' })), 'scheduled');
  assert.equal(visitStatusOf(visit({ workStatus: 'completed', isCancelledManualVisit: true })), 'cancelled');
  const unassigned = visit({ workStatus: 'scheduled', assigneeIds: [] });
  assert.equal(visitMatchesFilter(unassigned, 'noclean'), true);
  assert.equal(visitMatchesFilter(visit({ workStatus: 'scheduled', assigneeIds: ['a'] }), 'noclean'), false);
  assert.equal(visitMatchesFilter(visit({ workStatus: 'completed', assigneeIds: [] }), 'noclean'), false);
  assert.equal(visitMatchesFilter(unassigned, 'all'), true);
});

test('undoing names the action for an extra, a cancelled and a moved visit', () => {
  assert.equal(undoVisitCopy({ status: 4 }).action, 'Delete visit');
  assert.equal(undoVisitCopy({ status: 2 }).action, 'Restore visit');
  assert.equal(undoVisitCopy({ status: 3 }).action, 'Restore visit');
  assert.equal(undoVisitCopy({ status: 1 }).action, 'Restore original time');
});
