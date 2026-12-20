import { test, expect, type Page } from '@playwright/test';
import { setupAdminMocks, isShiftsRoute, shiftsResponse } from './admin-helpers';
import { shiftAction, visitActionAt } from './shift-actions';

const headers = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Methods': 'GET,PUT,DELETE,OPTIONS', 'Access-Control-Allow-Headers': 'Authorization,Content-Type' };

async function setup(page: Page) {
  await setupAdminMocks(page);
  const original = '2026-11-02T06:00:00.000Z';
  let occurrences: any[] = [{ startUtc: original, endUtc: '2026-11-02T08:00:00.000Z', assigneeIds: [], rosterVersion: 'v1' }];
  const writes: any[] = [];
  const occurrenceQueries: URLSearchParams[] = [];
  let deletes = 0;
  await page.route(/\/api\/v1\/admin\//, async route => {
    const request = route.request(); const path = new URL(request.url()).pathname;
    if (request.method() === 'OPTIONS') return route.fulfill({ status: 200, headers });
    if (path.includes('/occurrence-exceptions')) {
      if (request.method() === 'DELETE') { deletes += 1; occurrences = [{ startUtc: original, endUtc: '2026-11-02T08:00:00.000Z' }]; return route.fulfill({ status: 204, headers }); }
      const body = request.postDataJSON(); writes.push(body);
      const saved = { ...body, exceptionId: 'exception', originalStartUtc: body.originalStartUtc ?? null };
      occurrences = [saved]; return route.fulfill({ status: 200, headers, json: saved });
    }
    if (path.endsWith('/occurrences')) {
      occurrenceQueries.push(new URL(request.url()).searchParams);
      return route.fulfill({ status: 200, headers, json: occurrences });
    }
    const json = isShiftsRoute(path) ? shiftsResponse([{ id: 'shift', name: 'Morning clean', companyId: 'company', branchId: 'branch', isActive: true, schedule: { type: 0, dailyStart: '08:00', dailyEnd: '10:00' } }], route.request().url())
      : path.endsWith('/employees') ? [{ id: 'employee', firstName: 'Test', lastName: 'Employee', role: 'employee', isActive: true }, { id: 'second', firstName: 'Second', lastName: 'Employee', role: 'employee', isActive: true }, { id: 'partner-owner', firstName: 'Active', lastName: 'Partner', role: 'partner', isActive: true }]
      : path.endsWith('/companies') ? { items: [], total: 0 }
      : path.endsWith('/tenant') ? { timeZoneId: 'Europe/Helsinki' } : [];
    return route.fulfill({ status: 200, headers, json });
  });
  await page.goto('/admin/shifts/');
  return { writes, occurrenceQueries, get deletes() { return deletes; } };
}

test('admin moves one occurrence in tenant local time and can restore it', async ({ page }) => {
  const state = await setup(page);
  await shiftAction(page, 'Morning clean', 'Visits');
  const list = page.getByRole('dialog', { name: /^Visits of/ });
  await expect(list.getByRole('row')).toHaveCount(2);
  await visitActionAt(page, 'Change time');
  const editor = page.getByRole('dialog', { name: 'Change visit' });
  await editor.getByLabel(/Start/).fill('2026-11-02T09:00');
  await editor.getByLabel(/End/).fill('2026-11-02T11:00');
  await editor.getByLabel('Reason').fill('Customer requested a later visit');
  await editor.getByRole('button', { name: 'Save visit' }).click();
  await expect(editor).toHaveCount(0);
  expect(state.writes[0]).toMatchObject({ originalStartUtc: '2026-11-02T06:00:00.000Z', startUtc: '2026-11-02T07:00:00.000Z', endUtc: '2026-11-02T09:00:00.000Z', status: 1 });
  await visitActionAt(page, 'Restore original time');
  // U18: restoring discards the new time and its reason, so it is confirmed first.
  const restore = page.getByRole('dialog', { name: 'Restore original time' });
  await expect(restore.getByText('The visit goes back to its original time. The new time and its reason are discarded.')).toBeVisible();
  expect(state.deletes).toBe(0);
  await restore.getByRole('button', { name: 'Restore original time' }).click();
  await expect.poll(() => state.deletes).toBe(1);
  await expect(restore).toHaveCount(0);
});

test('visit override choices exclude active partners and save only selected working staff', async ({ page }) => {
  await setup(page); const writes: { employeeIds: string[]; preview: boolean; mode: number }[] = []; let saved = false;
  await page.route(/\/visit-assignees$/, route => {
    if (route.request().method() === 'OPTIONS') return route.fulfill({ headers });
    const body = route.request().postDataJSON() as { employeeIds: string[]; preview: boolean; mode: number }; writes.push(body);
    if (!body.preview) saved = true;
    return route.fulfill({ headers, json: { employeeIds: body.employeeIds, preview: body.preview, message: 'Only this visit changes.' } });
  });
  await page.route(/\/occurrences(?:\?.*)?$/, route => route.fulfill({ headers, json: [{ startUtc: '2026-11-02T06:00:00.000Z', endUtc: '2026-11-02T08:00:00.000Z', assigneeIds: saved ? ['employee'] : [], rosterVersion: saved ? 'v2' : 'v1' }] }));
  await shiftAction(page, 'Morning clean', 'Visits'); const list = page.getByRole('dialog', { name: /^Visits of/ });
  await visitActionAt(page, 'Assign employees'); const editor = page.getByRole('dialog', { name: 'Assign visit', exact: true });
  await editor.getByRole('textbox', { name: /^Employees/ }).click(); await expect(page.getByRole('option', { name: 'Test Employee', exact: true })).toBeVisible(); await expect(page.getByRole('option', { name: 'Active Partner', exact: true })).toHaveCount(0);
  await page.getByRole('option', { name: 'Test Employee', exact: true }).click(); await page.keyboard.press('Escape'); await editor.getByLabel('Assignment reason').fill('Staff coverage for this visit');
  await editor.getByRole('button', { name: 'Preview assignment', exact: true }).click(); await expect(editor.getByText('Selected visit: Test Employee', { exact: true })).toBeVisible();
  await editor.getByRole('button', { name: 'Save assignment', exact: true }).click(); await expect(editor).toHaveCount(0); await expect(list.getByRole('cell').filter({ hasText: 'Test Employee' })).toBeVisible();
  expect(writes.map(({ employeeIds, preview, mode }) => ({ employeeIds, preview, mode }))).toEqual([{ employeeIds: ['employee'], preview: true, mode: 1 }, { employeeIds: ['employee'], preview: false, mode: 1 }]);
});

test('admin cancellation requires a reason', async ({ page }) => {
  const state = await setup(page); await shiftAction(page, 'Morning clean', 'Visits');
  // A scheduled visit is cancelled in the Cancel visit dialog, which needs a reason.
  await visitActionAt(page, 'Cancel visit');
  const dialog = page.getByRole('dialog', { name: 'Cancel visit', exact: true });
  await dialog.getByRole('button', { name: 'Cancel visit', exact: true }).click();
  await expect(dialog.getByRole('alert')).toHaveText('Enter a reason.');
  expect(state.writes).toHaveLength(0);
});

test('admin records a company-cancelled scheduled occurrence', async ({ page }) => {
  const state = await setup(page);
  await shiftAction(page, 'Morning clean', 'Visits');
  await visitActionAt(page, 'Cancel visit');
  const dialog = page.getByRole('dialog', { name: 'Cancel visit', exact: true });
  // Cancelling a scheduled visit asks only who cancelled and why; it defaults to the company.
  await expect(dialog.getByLabel('Cancelled by')).toHaveValue('Company cancelled');
  await expect(dialog.getByLabel(/^Start/)).toHaveCount(0);
  await dialog.getByLabel('Reason').fill('Employee unavailable');
  await dialog.getByRole('button', { name: 'Cancel visit', exact: true }).click();
  await expect(dialog).toHaveCount(0);
  expect(state.writes[0]).toMatchObject({
    originalStartUtc: '2026-11-02T06:00:00.000Z', startUtc: '2026-11-02T06:00:00.000Z', endUtc: '2026-11-02T08:00:00.000Z',
    status: 3, reason: 'Employee unavailable',
  });
});

test('a scheduled visit cancelled by the customer is saved as a customer cancellation', async ({ page }) => {
  const state = await setup(page);
  await shiftAction(page, 'Morning clean', 'Visits');
  await visitActionAt(page, 'Cancel visit');
  const dialog = page.getByRole('dialog', { name: 'Cancel visit', exact: true });
  // Picking the option that is already chosen keeps it chosen.
  for (const pick of ['Customer cancelled', 'Customer cancelled']) {
    await dialog.getByLabel('Cancelled by').click();
    await page.getByRole('option', { name: pick, exact: true }).click();
  }
  await expect(dialog.getByLabel('Cancelled by')).toHaveValue('Customer cancelled');
  await dialog.getByLabel('Reason').fill('Office closed');
  await dialog.getByRole('button', { name: 'Cancel visit', exact: true }).click();
  await expect(dialog).toHaveCount(0);
  expect(state.writes[0]).toMatchObject({ originalStartUtc: '2026-11-02T06:00:00.000Z', status: 2, reason: 'Office closed' });
});

test('choosing the same action again in Change visit keeps it, instead of falling back to a time change', async ({ page }) => {
  const state = await setup(page);
  await shiftAction(page, 'Morning clean', 'Visits');
  await visitActionAt(page, 'Change time');
  const editor = page.getByRole('dialog', { name: 'Change visit' });
  for (const pick of ['Customer cancelled', 'Customer cancelled']) {
    await editor.getByLabel('Action').click();
    await page.getByRole('option', { name: pick, exact: true }).click();
  }
  await expect(editor.getByLabel('Action')).toHaveValue('Customer cancelled');
  await editor.getByLabel('Reason').fill('Office closed');
  await editor.getByRole('button', { name: 'Save visit' }).click();
  await expect(editor).toHaveCount(0);
  expect(state.writes[0]).toMatchObject({ status: 2 });
});

test('admin adds an extra visit with a replacement employee and deletes it', async ({ page }) => {
  const state = await setup(page);
  await shiftAction(page, 'Morning clean', 'Visits');
  await page.getByRole('dialog', { name: /^Visits of/ }).getByRole('button', { name: 'Add visit', exact: true }).click();
  const editor = page.getByRole('dialog', { name: 'Add visit' });
  await editor.getByLabel(/Start/).fill('2026-11-03T09:00');
  await editor.getByLabel(/End/).fill('2026-11-03T11:00');
  await editor.getByLabel('Replacement employee (optional)').click();
  await expect(page.getByRole('option', { name: 'Active Partner', exact: true })).toHaveCount(0);
  await page.getByRole('option', { name: 'Test Employee' }).click();
  await editor.getByLabel('Reason').fill('Requested deep clean');
  await editor.getByRole('button', { name: 'Save visit' }).click();
  expect(state.writes[0]).toMatchObject({
    originalStartUtc: null,
    startUtc: '2026-11-03T07:00:00.000Z',
    endUtc: '2026-11-03T09:00:00.000Z',
    status: 4,
    employeeId: 'employee',
  });
  await visitActionAt(page, 'Delete visit');
  const removal = page.getByRole('dialog', { name: 'Delete visit' });
  await expect(removal.getByText('The extra visit is removed from the schedule and is not invoiced.')).toBeVisible();
  expect(state.deletes).toBe(0);
  await removal.getByRole('button', { name: 'Delete visit' }).click();
  await expect.poll(() => state.deletes).toBe(1);
});

test('changing the month reloads the visits of that month', async ({ page }) => {
  // The dialog opens on the current month; pin November so choosing December is a real change.
  await page.clock.setFixedTime(new Date('2026-11-15T10:00:00Z'));
  const state = await setup(page);
  await shiftAction(page, 'Morning clean', 'Visits');
  const list = page.getByRole('dialog', { name: /^Visits of/ });
  const month = list.getByRole('combobox', { name: 'Month', exact: true });
  // The list also loads each row's visit progress; count only the request the month change makes.
  const before = state.occurrenceQueries.length;
  await month.selectOption('2026-12');
  await expect.poll(() => state.occurrenceQueries.length).toBe(before + 1);
  expect(state.occurrenceQueries.at(-1)?.get('from')).toBe('2026-11-30T22:00:00.000Z');
  expect(state.occurrenceQueries.at(-1)?.get('to')).toBe('2026-12-31T21:59:59.999Z');
  await expect(list.getByRole('combobox', { name: 'Month', exact: true })).toHaveValue('2026-12');
});

test('admin cancels occurrence editing without saving', async ({ page }) => {
  const state = await setup(page);
  await shiftAction(page, 'Morning clean', 'Visits');
  await visitActionAt(page, 'Change time');
  const editor = page.getByRole('dialog', { name: 'Change visit' });
  await editor.getByLabel('Reason').fill('Do not save this');
  await editor.getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(editor).toBeHidden();
  expect(state.writes).toHaveLength(0);
});

for (const mode of ['Replace regular assignees', 'Add extra employees', 'Restore recurring assignment']) {
  test(`visit assignee preview and save: ${mode}`, async ({ page }) => {
    await setup(page); const calls: any[] = []; let fail = true;
    await page.route(/\/visit-assignees$/, route => {
      const body = route.request().postDataJSON(); calls.push(body);
      if (fail) { fail = false; return route.fulfill({ status: 409, headers, json: { detail: 'Overlapping visit. Retry after reviewing assignments.' } }); }
      return route.fulfill({ status: 200, headers, json: { employeeIds: body.employeeIds, preview: body.preview, message: 'Other visits unchanged.' } });
    });
    await shiftAction(page, 'Morning clean', 'Visits');
    const list = page.getByRole('dialog', { name: /^Visits of/ });
    await expect(list.getByRole('columnheader', { name: 'Employee' })).toBeVisible();
    await visitActionAt(page, 'Assign employees');
    const dialog = page.getByRole('dialog', { name: 'Assign visit', exact: true });
    await dialog.getByLabel('Assignment action').click(); await page.getByRole('option', { name: mode, exact: true }).click();
    if (!mode.startsWith('Restore')) {
      await dialog.getByLabel('Employees').click(); await page.getByRole('option', { name: 'Test Employee', exact: true }).click(); await page.keyboard.press('Escape');
    }
    await dialog.getByLabel('Assignment reason').fill('Planned coverage');
    await expect(dialog.getByRole('button', { name: 'Save assignment' })).toBeDisabled();
    await dialog.getByRole('button', { name: 'Preview assignment' }).click();
    await expect(dialog.getByRole('alert')).toHaveText('Overlapping visit. Retry after reviewing assignments.');
    await expect(dialog.getByLabel('Assignment reason')).toHaveValue('Planned coverage');
    await dialog.getByRole('button', { name: 'Preview assignment' }).click();
    await expect(dialog.getByText('Assignment preview')).toBeVisible();
    await dialog.getByRole('button', { name: 'Save assignment' }).click();
    await expect(dialog).toHaveCount(0);
    expect(calls.at(-1)).toMatchObject({ mode: mode.startsWith('Replace') ? 1 : mode.startsWith('Add') ? 2 : 0,
      preview: false, fromThisDate: false, rosterVersion: 'v1', originalStartUtc: '2026-11-02T06:00:00.000Z' });
  });
}

test('handover previews and saves from the chosen date', async ({ page }) => {
  await setup(page); const calls: any[] = [];
  await page.route(/\/visit-assignees$/, route => { const body = route.request().postDataJSON(); calls.push(body); return route.fulfill({ headers, json: { employeeIds: body.employeeIds, preview: body.preview, message: 'One-off overrides remain.' } }); });
  await shiftAction(page, 'Morning clean', 'Visits');
  await visitActionAt(page, 'Assign employees');
  const dialog = page.getByRole('dialog', { name: 'Assign visit', exact: true });
  await dialog.getByLabel('Apply to').click(); await page.getByRole('option', { name: 'From this date onward' }).click();
  await dialog.getByLabel('Employees').click(); await page.getByRole('option', { name: 'Test Employee', exact: true }).click(); await page.keyboard.press('Escape');
  await dialog.getByLabel('Assignment reason').fill('Permanent handover');
  await dialog.getByRole('button', { name: 'Preview assignment' }).click();
  await expect(dialog.getByText(/Replace also removes later recurring handovers/)).toBeVisible();
  await dialog.getByRole('button', { name: 'Save assignment' }).click();
  expect(calls.at(-1)).toMatchObject({ fromThisDate: true, preview: false, originalStartUtc: '2026-11-02T06:00:00.000Z' });
});

test('team assignment includes both selected employees in preview and request', async ({ page }) => {
  await setup(page); const calls: any[] = [];
  await page.route(/\/visit-assignees$/, route => { const body = route.request().postDataJSON(); calls.push(body); return route.fulfill({ headers, json: { employeeIds: body.employeeIds, preview: body.preview, message: 'Team cover.' } }); });
  await shiftAction(page, 'Morning clean', 'Visits');
  await visitActionAt(page, 'Assign employees');
  const dialog = page.getByRole('dialog', { name: 'Assign visit', exact: true });
  await dialog.getByLabel('Employees').click(); await page.getByRole('option', { name: 'Test Employee', exact: true }).click();
  await dialog.getByLabel('Employees').click(); await page.getByRole('option', { name: 'Second Employee', exact: true }).click(); await page.keyboard.press('Escape');
  await dialog.getByLabel('Assignment reason').fill('Two employee team'); await dialog.getByRole('button', { name: 'Preview assignment' }).click();
  await expect(dialog.getByText(/Selected visit:.*Test Employee.*Second Employee/)).toBeVisible();
  await dialog.getByRole('button', { name: 'Save assignment' }).click();
  expect(calls.at(-1).employeeIds).toEqual(['employee', 'second']);
});

test('assignee cells explain named, unassigned and locked work; Cancel sends no assignment', async ({ page }) => {
  await setup(page); let writes = 0;
  await page.route(/\/visit-assignees$/, route => { writes++; return route.fulfill({ status: 500, headers }); });
  await page.route(/\/occurrences\?/, route => route.fulfill({ headers, json: [
    { startUtc: '2026-11-02T06:00:00Z', endUtc: '2026-11-02T08:00:00Z', assigneeIds: ['employee'], assignmentSource: 'Replacement', canAssign: true },
    { startUtc: '2026-11-03T06:00:00Z', endUtc: '2026-11-03T08:00:00Z', assigneeIds: [], assignmentSource: 'Cancelled', status: 2, canAssign: false },
    { startUtc: '2026-11-04T06:00:00Z', endUtc: '2026-11-04T08:00:00Z', assigneeIds: ['employee'], assignmentSource: 'Recurring', canAssign: false, assignmentLockReason: 'Started work cannot be reassigned.' },
  ] }));
  await shiftAction(page, 'Morning clean', 'Visits');
  const list = page.getByRole('dialog', { name: /^Visits of/ }); const rows = list.getByRole('row');
  await expect(rows.nth(1).getByRole('cell').filter({ hasText: 'Test Employee' })).toBeVisible();
  await expect(rows.nth(2).getByRole('cell').filter({ hasText: 'Not assigned' })).toBeVisible();
  // Locked work has no Assign employees action; a cancelled visit cannot be assigned either.
  const locked = page.getByRole('dialog', { name: /^Visits of/ }).getByRole('button', { name: /^Actions for visit/ }).nth(2);
  await locked.click();
  await expect(page.locator(`[id="${await locked.getAttribute('aria-controls')}"]`).getByRole('menuitem', { name: 'Assign employees', exact: true })).toBeDisabled();
  await page.keyboard.press('Escape');
  await visitActionAt(page, 'Assign employees', 0);
  const dialog = page.getByRole('dialog', { name: 'Assign visit', exact: true }); await dialog.getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(dialog).toHaveCount(0); expect(writes).toBe(0);
});

test('phone occurrence exceptions scroll internally and keep restore actions reachable', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 1000 });
  const state = await setup(page);
  await page.route(/\/api\/v1\/admin\/shifts\/shift\/occurrences(?:\?.*)?$/, route => route.fulfill({ headers, json: [
    { exceptionId: 'moved-visit', originalStartUtc: '2026-11-02T06:00:00.000Z', startUtc: '2026-11-02T07:00:00.000Z', endUtc: '2026-11-02T09:00:00.000Z', status: 1, reason: 'Customer requested a later visit', assigneeIds: ['employee'], rosterVersion: 'v1' },
    { exceptionId: 'extra-visit', originalStartUtc: null, startUtc: '2026-11-03T07:00:00.000Z', endUtc: '2026-11-03T09:00:00.000Z', status: 4, reason: 'Requested deep clean', assigneeIds: ['employee'], rosterVersion: 'v1' },
  ] }));
  await shiftAction(page, 'Morning clean', 'Visits');
  const dialog = page.getByRole('dialog', { name: /^Visits of/ });
  await expect(dialog.getByRole('row')).toHaveCount(3);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  // The moved visit restores its original time; the extra visit can be deleted. Both menus stay reachable on a phone.
  const moved = dialog.getByRole('button', { name: /^Actions for visit/ }).nth(0);
  await moved.scrollIntoViewIfNeeded(); await expect(moved).toBeInViewport();
  await moved.click();
  await expect(page.getByRole('menuitem', { name: 'Restore original time', exact: true })).toBeVisible();
  await page.keyboard.press('Escape');
  const extra = dialog.getByRole('button', { name: /^Actions for visit/ }).nth(1);
  await extra.scrollIntoViewIfNeeded(); await expect(extra).toBeInViewport();
  await extra.click();
  await expect(page.getByRole('menuitem', { name: 'Delete visit', exact: true })).toBeVisible();
  await page.keyboard.press('Escape');
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  expect(state.writes).toHaveLength(0); expect(state.deletes).toBe(0);
});

test('occurrences open on the tenant-local current month, not the browser UTC date', async ({ page }) => {
  // 23:30 UTC on 4 Nov is already 5 Nov in Helsinki (UTC+2), so the panel opens on November 2026 (tenant time).
  await page.clock.setFixedTime(new Date('2026-11-04T23:30:00Z'));
  const state = await setup(page);
  await shiftAction(page, 'Morning clean', 'Visits');
  const list = page.getByRole('dialog', { name: /^Visits of/ });
  await expect(list.getByRole('combobox', { name: 'Month', exact: true })).toHaveValue('2026-11');
  await expect.poll(() => state.occurrenceQueries.some(q => q.get('from') === '2026-10-31T22:00:00.000Z')).toBe(true);
  const first = state.occurrenceQueries.find(q => q.get('from') === '2026-10-31T22:00:00.000Z')!;
  expect(first.get('to')).toBe('2026-11-30T21:59:59.999Z');
});

test('reopening occurrences for the same shift keeps the month the admin chose', async ({ page }) => {
  await setup(page);
  await shiftAction(page, 'Morning clean', 'Visits');
  const list = page.getByRole('dialog', { name: /^Visits of/ });
  await list.getByRole('combobox', { name: 'Month', exact: true }).selectOption('2026-12');
  await list.getByRole('button', { name: 'Close visits', exact: true }).click();
  await expect(list).toHaveCount(0);
  // Reopening the same shift keeps the chosen month; a different shift starts on the current month.
  await shiftAction(page, 'Morning clean', 'Visits');
  const reopened = page.getByRole('dialog', { name: /^Visits of/ });
  await expect(reopened).toBeVisible();
  await expect(reopened.getByRole('combobox', { name: 'Month', exact: true })).toHaveValue('2026-12');
});

test('a different shift starts on the current month', async ({ page }) => {
  await page.clock.setFixedTime(new Date('2026-11-04T23:30:00Z'));
  await setup(page);
  // Add a second shift to the list so the month can be compared across shifts.
  await page.route(/\/api\/v1\/admin\/shifts(?:\/page)?(?:\?|$)/, route => {
    if (route.request().method() !== 'GET') return route.fallback();
    const second = { id: 'evening', name: 'Evening clean', companyId: 'company', branchId: 'branch', isActive: true, schedule: { type: 0, dailyStart: '16:00', dailyEnd: '18:00' } };
    const first = { id: 'shift', name: 'Morning clean', companyId: 'company', branchId: 'branch', isActive: true, schedule: { type: 0, dailyStart: '08:00', dailyEnd: '10:00' } };
    const path = new URL(route.request().url()).pathname;
    return route.fulfill({ status: 200, headers, json: path.endsWith('/page') ? { items: [first, second], total: 2, counts: { active: 2, completed: 0, inactive: 0 } } : [first, second] });
  });
  await page.goto('/admin/shifts/');
  await shiftAction(page, 'Morning clean', 'Visits');
  const list = page.getByRole('dialog', { name: /^Visits of/ });
  await list.getByRole('combobox', { name: 'Month', exact: true }).selectOption('2026-12');
  await list.getByRole('button', { name: 'Close visits', exact: true }).click();
  await expect(list).toHaveCount(0);
  await shiftAction(page, 'Evening clean', 'Visits');
  const other = page.getByRole('dialog', { name: /^Visits of/ });
  await expect(other.getByRole('combobox', { name: 'Month', exact: true })).toHaveValue('2026-11');
});

// U18 and U21: an unassigned extra visit is labelled as one, and restoring a cancelled visit is confirmed before the
// cancellation is discarded; keeping it changes nothing.
test('an extra visit is labelled as one, and restoring a cancelled visit asks first', async ({ page }) => {
  const state = await setup(page);
  await page.route(/\/occurrences\?/, route => route.fulfill({ headers, json: [
    { startUtc: '2026-11-03T06:00:00Z', endUtc: '2026-11-03T08:00:00Z', exceptionId: 'cancel-1', originalStartUtc: '2026-11-03T06:00:00Z', status: 3, assigneeIds: [], assignmentSource: 'Cancelled', canAssign: false },
    { startUtc: '2026-11-05T06:00:00Z', endUtc: '2026-11-05T08:00:00Z', exceptionId: 'extra-1', status: 4, assigneeIds: [], assignmentSource: 'Recurring', canAssign: true },
  ] }));
  await shiftAction(page, 'Morning clean', 'Visits');
  const list = page.getByRole('dialog', { name: /^Visits of/ });
  await expect(list.getByRole('row').nth(2).getByText('Extra visit', { exact: true })).toBeVisible();
  await expect(list.getByText('Recurring', { exact: true })).toHaveCount(0);

  await visitActionAt(page, 'Restore visit', 0);
  const restore = page.getByRole('dialog', { name: 'Restore visit' });
  await expect(restore.getByText('The cancellation and its reason are discarded. The visit is scheduled and invoiced again.')).toBeVisible();
  await restore.getByRole('button', { name: 'Keep cancelled' }).click();
  await expect(restore).toHaveCount(0);
  expect(state.deletes).toBe(0);

  await visitActionAt(page, 'Restore visit', 0);
  await page.getByRole('dialog', { name: 'Restore visit' }).getByRole('button', { name: 'Restore visit' }).click();
  await expect.poll(() => state.deletes).toBe(1);
});
