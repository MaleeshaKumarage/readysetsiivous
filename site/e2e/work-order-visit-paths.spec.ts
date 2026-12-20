import { test, expect, type Page } from '@playwright/test';
import { setupAdminMocks, isShiftsRoute, shiftsResponse } from './admin-helpers';
import { shiftAction } from './shift-actions';

// Visit lifecycle paths in a work order's Visits window that had no test: what ongoing, completed and cancelled visits
// may still do, a failed or empty list, changing a time to an end before its start or to a clock time that does not
// exist, a refused change, a failed restore, and undoing a moved visit. Scenario catalogue:
// docs/testing/work-order-scenarios.md (IDs WO-xx). Runs on chromium-desktop and mobile-touch.

const headers = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Methods': 'GET,POST,PUT,DELETE,OPTIONS', 'Access-Control-Allow-Headers': 'Authorization,Content-Type' };
const shifts = [{ id: 'per-visit', name: 'Per visit clean', companyId: 'company', branchId: 'branch', isActive: true, pricingMode: 1, rateNet: 40,
  schedule: { type: 0, dailyStart: '08:00', dailyEnd: '10:00' } }];
const at = (day: number, hour = 6) => new Date(Date.UTC(2026, 11, day, hour)).toISOString();
const scheduled = { startUtc: at(14), endUtc: at(14, 8), assigneeIds: ['employee'], rosterVersion: 'v1' };
const ongoing = { startUtc: at(9), endUtc: at(9, 8), assigneeIds: ['employee'], workStatus: 'in-progress', rosterVersion: 'v1' };
const completed = { startUtc: at(2), endUtc: at(2, 8), assigneeIds: ['employee'], workStatus: 'completed', rosterVersion: 'v1' };
const cancelled = { exceptionId: 'manual-c', status: 4, startUtc: at(4), endUtc: at(4, 8), assigneeIds: [], isCancelledManualVisit: true, canAssign: false, reason: 'Office closed' };
const moved = { exceptionId: 'moved-1', status: 1, originalStartUtc: at(16), startUtc: at(17), endUtc: at(17, 8), assigneeIds: ['employee'], reason: 'Customer asked' };

type Options = { visits?: object[]; listFails?: boolean | { on: boolean }; saveRefusal?: string; restoreRefusal?: boolean };

async function setup(page: Page, options: Options = {}) {
  await page.clock.setFixedTime(new Date('2026-12-08T10:00:00Z'));
  await setupAdminMocks(page);
  const writes: { method: string; path: string; body: unknown }[] = [];
  // `listFails: { on }` fails visit list reads while `on` is true, so a test can let a retry succeed.
  const listFails = () => options.listFails === true || (typeof options.listFails === 'object' && options.listFails.on);
  await page.route(/\/api\/v1\/admin\//, async route => {
    const request = route.request(); const path = new URL(request.url()).pathname;
    if (request.method() === 'OPTIONS') return route.fulfill({ status: 200, headers });
    if (request.method() !== 'GET') {
      writes.push({ method: request.method(), path, body: request.postData() ? request.postDataJSON() : null });
      if (path.includes('/occurrence-exceptions') && options.saveRefusal) return route.fulfill({ status: 409, headers, json: { title: 'Conflict', detail: options.saveRefusal } });
      if (path.endsWith('/restore') && options.restoreRefusal) return route.fulfill({ status: 503, headers, json: {} });
      return route.fulfill({ status: request.method() === 'DELETE' ? 204 : 200, headers, json: {} });
    }
    if (path.endsWith('/occurrences')) return listFails() ? route.fulfill({ status: 503, headers, json: {} }) : route.fulfill({ headers, json: options.visits ?? [scheduled] });
    const json = isShiftsRoute(path) ? shiftsResponse(shifts, request.url())
      : path.endsWith('/employees') ? [{ id: 'employee', firstName: 'Aino', lastName: 'Korhonen', role: 'employee', isActive: true }]
      : path.endsWith('/companies') ? { items: [], total: 0 }
      : path.endsWith('/tenant') ? { timeZoneId: 'Europe/Helsinki' } : [];
    return route.fulfill({ headers, json });
  });
  await page.goto('/admin/shifts/');
  await shiftAction(page, 'Per visit clean', 'Visits');
  return { writes };
}

const panel = (page: Page) => page.getByRole('dialog', { name: 'Visits of Per visit clean', exact: true });
const row = (page: Page, text: string) => panel(page).getByRole('row').filter({ hasText: text });

/** Opens a visit's Actions menu and returns that menu. */
async function menuOf(page: Page, text: string) {
  const target = row(page, text).getByRole('button', { name: /^Actions for visit/ });
  await target.click();
  return page.locator(`[id="${await target.getAttribute('aria-controls')}"]`);
}

test('WO-01 ongoing, completed and cancelled visits offer only what each state allows, and say why', async ({ page }) => {
  await setup(page, { visits: [ongoing, completed, cancelled] });

  let menu = await menuOf(page, 'Dec 9');
  await expect(menu.getByRole('menuitem', { name: 'Change time' })).toBeDisabled();
  await expect(menu.getByRole('menuitem', { name: 'Cancel visit' })).toBeDisabled();
  await expect(menu.getByRole('menuitem', { name: 'Change cleaning type' })).toBeEnabled();
  await expect(menu).toContainText('Ongoing: the time can’t change and it can’t be cancelled.');
  await page.keyboard.press('Escape');

  menu = await menuOf(page, 'Dec 2');
  for (const item of ['Assign employees', 'Change time', 'Cancel visit']) await expect(menu.getByRole('menuitem', { name: item })).toBeDisabled();
  await expect(menu.getByRole('menuitem', { name: 'Visit price' })).toBeEnabled();
  await expect(menu).toContainText('Completed: only the cleaning type and price can change.');
  await page.keyboard.press('Escape');

  menu = await menuOf(page, 'Dec 4');
  await expect(menu.getByRole('menuitem', { name: 'Restore visit' })).toBeEnabled();
  for (const item of ['Cancel visit', 'Employee pay', 'Delete visit']) await expect(menu.getByRole('menuitem', { name: item })).toHaveCount(0);
  await expect(menu).toContainText('Cancelled: restore it to change employees or time.');
});

test('WO-02 a visit list that fails to load says so in the list with Retry, instead of showing no visits', async ({ page }) => {
  const failing = { on: true };
  await setup(page, { listFails: failing });
  const alert = panel(page).getByRole('alert');
  await expect(alert).toContainText('The visits could not be loaded. Check your connection, then retry.');
  await expect(panel(page).getByText('No visits match.', { exact: false })).toHaveCount(0);
  // Said once, in place: no toast as well.
  await expect(page.locator('.mantine-Notification-root')).toHaveCount(0);
  failing.on = false;
  await alert.getByRole('button', { name: 'Retry', exact: true }).click();
  await expect(row(page, 'Dec')).toHaveCount(1);
  await expect(panel(page).getByRole('alert')).toHaveCount(0);
});

test('WO-03 a filter that matches nothing says so, and All shows the visits again', async ({ page }) => {
  await setup(page, { visits: [scheduled, completed] });
  await panel(page).getByLabel('Show visits').selectOption('ongoing');
  await expect(panel(page).getByText('No visits match. Pick another month or status, or add a visit.')).toBeVisible();
  await expect(panel(page).getByRole('row')).toHaveCount(0);
  await panel(page).getByLabel('Show visits').selectOption('completed');
  await expect(row(page, 'Dec 2')).toBeVisible();
  await expect(row(page, 'Dec 14')).toHaveCount(0);
  await panel(page).getByLabel('Show visits').selectOption('all');
  await expect(panel(page).getByRole('row')).toHaveCount(3);
});

async function changeTime(page: Page, start: string, end: string, reason = 'Customer asked') {
  await (await menuOf(page, 'Dec 14')).getByRole('menuitem', { name: 'Change time' }).click();
  const dialog = page.getByRole('dialog', { name: 'Change visit' });
  await dialog.getByLabel('Start (Europe/Helsinki)').fill(start);
  await dialog.getByLabel('End (Europe/Helsinki)').fill(end);
  await dialog.getByLabel('Reason').fill(reason);
  await dialog.getByRole('button', { name: 'Save visit' }).click();
  return dialog;
}

test('WO-04 a new time that ends before it starts is stopped before anything is sent', async ({ page }) => {
  const { writes } = await setup(page);
  const dialog = await changeTime(page, '2026-12-14T10:00', '2026-12-14T09:00');
  await expect(dialog.getByRole('alert')).toHaveText('End time must be after start time.');
  await expect(dialog).toBeVisible();
  expect(writes).toEqual([]);
});

test('WO-05 a clock time that does not exist in Helsinki (spring daylight-saving gap) is refused before sending', async ({ page }) => {
  const { writes } = await setup(page);
  const dialog = await changeTime(page, '2027-03-28T03:30', '2027-03-28T05:00');
  await expect(dialog.getByRole('alert')).toHaveText('That local time does not exist in the tenant time zone. Choose another time.');
  expect(writes).toEqual([]);
});

test('WO-06 a time change the server refuses shows its reason and keeps what was typed', async ({ page }) => {
  const { writes } = await setup(page, { saveRefusal: 'Aino already has a visit at that time.' });
  const dialog = await changeTime(page, '2026-12-14T12:00', '2026-12-14T14:00');
  await expect(dialog.getByRole('alert')).toHaveText('Aino already has a visit at that time.');
  await expect(dialog.getByLabel('Start (Europe/Helsinki)')).toHaveValue('2026-12-14T12:00');
  await expect(dialog.getByLabel('Reason')).toHaveValue('Customer asked');
  expect(writes).toHaveLength(1);
  expect(writes[0].body).toMatchObject({ status: 1, reason: 'Customer asked', originalStartUtc: scheduled.startUtc, startUtc: '2026-12-14T10:00:00.000Z', endUtc: '2026-12-14T12:00:00.000Z' });
});

test('WO-07 a restore that fails says so and leaves the visit cancelled', async ({ page }) => {
  const { writes } = await setup(page, { visits: [cancelled], restoreRefusal: true });
  await (await menuOf(page, 'Dec 4')).getByRole('menuitem', { name: 'Restore visit' }).click();
  await expect(page.getByText('Could not update this visit. Please retry.')).toBeVisible();
  await expect(row(page, 'Dec 4')).toContainText('Extra visit');
  await expect(page.getByRole('status').filter({ hasText: 'Visit restored.' })).toHaveCount(0);
  expect(writes.map(w => w.path)).toEqual(['/api/v1/admin/shifts/per-visit/visits/manual-c/restore']);
});

test('WO-08 undoing a moved visit asks first: Keep new time sends nothing, Restore original time removes the change', async ({ page }) => {
  const { writes } = await setup(page, { visits: [moved] });
  await (await menuOf(page, 'Dec 17')).getByRole('menuitem', { name: 'Restore original time' }).click();
  const dialog = page.getByRole('dialog', { name: 'Restore original time' });
  await expect(dialog).toContainText('The visit goes back to its original time. The new time and its reason are discarded.');
  await dialog.getByRole('button', { name: 'Keep new time' }).click();
  await expect(dialog).toBeHidden();
  expect(writes).toEqual([]);

  await (await menuOf(page, 'Dec 17')).getByRole('menuitem', { name: 'Restore original time' }).click();
  await page.getByRole('dialog', { name: 'Restore original time' }).getByRole('button', { name: 'Restore original time' }).click();
  await expect(page.getByRole('dialog', { name: 'Restore original time' })).toBeHidden();
  expect(writes).toEqual([{ method: 'DELETE', path: '/api/v1/admin/shifts/per-visit/occurrence-exceptions/moved-1', body: null }]);
});
