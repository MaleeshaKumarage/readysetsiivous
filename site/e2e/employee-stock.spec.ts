import { test, expect, type Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { setupAdminMocks } from './admin-helpers';
import { chooseEmployeeSection } from './employee-section';

// Counted items each employee has now, such as bed linen: the office list and the employee's My stock.
// Runs on chromium-desktop and mobile-touch.

const headers = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Methods': 'GET,POST,PUT,OPTIONS', 'Access-Control-Allow-Headers': 'Content-Type,Authorization' };
const LINEN = (quantity: number, waiting = 0) => ({ itemId: 'linen', itemName: 'Bed linen', unit: 'sets', quantity, waiting });
const TOWELS = (quantity: number, waiting = 0) => ({ itemId: 'towels', itemName: 'Towels', unit: 'pcs', quantity, waiting });
const move = (id: string, kind: string, quantity: number, extra: object = {}) => ({ id, version: `${id}-1`, kind, status: 'Done', itemName: 'Bed linen', unit: 'sets', quantity, before: null as number | null,
  employeeId: 'aino', employeeName: 'Aino Test', toEmployeeId: null, toEmployeeName: null, locationName: null, note: '', atUtc: '2026-12-01T08:00:00Z', answeredByName: null, answeredUtc: null, ...extra });
const axe = async (page: Page, include: string) => (await new AxeBuilder({ page }).include(include).withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa']).analyze()).violations
  .flatMap(v => v.nodes.map(n => `${v.id}: ${n.target.join(' ')}`));
const fits = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);

// ---- Office ----

async function office(page: Page, options: { nothingCounted?: boolean } = {}) {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await setupAdminMocks(page, { authenticated: true });
  const state = { fail: false, refuse: false, calls: [] as { path: string; body: any }[], items: [
    { id: 'linen', name: 'Bed linen', unit: 'sets', isVerified: true, isActive: true, isCounted: false, version: 'v1' }],
    overview: options.nothingCounted ? { items: [], people: [], waiting: [] } : { items: [{ id: 'linen', name: 'Bed linen', unit: 'sets' }, { id: 'towels', name: 'Towels', unit: 'pcs' }],
      people: [
        { employeeId: 'aino', employeeName: 'Aino Test', isActive: true, version: 'aino-1', items: [LINEN(10, 6), TOWELS(24)] },
        { employeeId: 'ben', employeeName: 'Ben Test', isActive: true, version: '', items: [] as object[] },
        { employeeId: 'old', employeeName: 'Old Leaver', isActive: false, version: 'old-1', items: [LINEN(2)] }],
      waiting: [move('h1', 'Handover', 6, { status: 'Waiting', toEmployeeId: 'ben', toEmployeeName: 'Ben Test', note: 'For Friday' })] as object[] } };
  await page.route(/\/api\/v1\/admin\/inventory\/(locations|usage)(\?.*)?$/, route => route.fulfill({ headers, json: [] }));
  await page.route(/\/api\/v1\/admin\/inventory\/items(\/[^?]*)?(\?.*)?$/, route => {
    if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 200, headers });
    if (route.request().method() === 'PUT') { const body = route.request().postDataJSON(); state.calls.push({ path: 'item', body }); state.items[0] = { ...state.items[0], ...body }; return route.fulfill({ headers, json: state.items[0] }); }
    return route.fulfill({ headers, json: state.items });
  });
  await page.route(/\/api\/v1\/admin\/employee-stock(\/[^?]*)?$/, route => {
    const method = route.request().method(), path = new URL(route.request().url()).pathname.split('/employee-stock')[1];
    if (method === 'OPTIONS') return route.fulfill({ status: 200, headers });
    if (state.fail) return route.fulfill({ status: 503, headers, json: { title: 'Unavailable' } });
    if (path.endsWith('/history')) return route.fulfill({ headers, json: path.includes('aino') ? [
      move('m2', 'Corrected', 10, { before: 8, note: 'Counted again', answeredByName: 'Mika' }), move('m1', 'Taken', 8, { locationName: 'Main store' })] : [] });
    if (method === 'GET') return route.fulfill({ headers, json: state.overview });
    const body = route.request().postDataJSON(); state.calls.push({ path, body });
    if (state.refuse) return route.fulfill({ status: 409, headers, json: { detail: 'This count was changed by someone else. Refresh and try again.' } });
    if (method === 'PUT') { const ben = state.overview.people[1]; ben.items = [LINEN(body.items[0].quantity)]; return route.fulfill({ headers, json: ben }); }
    state.overview = { ...state.overview, waiting: [] }; state.overview.people[0].items = [LINEN(4), TOWELS(24)]; state.overview.people[1].items = [LINEN(6)];
    return route.fulfill({ headers, json: state.overview });
  });
  return state;
}
const open = async (page: Page) => { await page.goto('/admin/inventory/?tab=stock'); await expect(page.getByRole('tab', { name: 'Stock with employees' })).toHaveAttribute('aria-selected', 'true'); };
const names = (page: Page) => page.getByRole('list', { name: 'Employees and their stock' }).getByRole('heading');

test('the office sees what each employee has, and who has one item', async ({ page }) => {
  await office(page); await open(page);
  await expect(names(page)).toHaveText(['Aino Test', 'Old Leaver', 'Ben Test']);
  await expect(page.getByRole('list', { name: 'Stock of Aino Test' }).getByRole('listitem')).toHaveText(['Bed linen: 10 sets, 6 being handed over', 'Towels: 24 pcs']);
  await expect(page.getByText('Left, still has items')).toBeVisible();
  await page.getByRole('button', { name: '2 Have items' }).click();
  await expect(names(page)).toHaveText(['Aino Test', 'Old Leaver']);
  expect(await axe(page, 'main')).toEqual([]);
  expect(await fits(page)).toBe(true);
  await page.getByRole('textbox', { name: 'Who has' }).click();
  await page.getByRole('option', { name: 'Towels' }).click();
  await expect(page.getByText('24 pcs with 1 person')).toBeVisible();
  await expect(names(page)).toHaveText(['Aino Test']);
});

test('the office gives items to someone, with a reason, and a refused save keeps the numbers', async ({ page }) => {
  const state = await office(page); await open(page);
  await page.getByRole('button', { name: 'Open stock of Ben Test' }).click();
  const dialog = page.getByRole('dialog', { name: 'Stock of Ben Test' });
  await expect(dialog.getByText('Nothing has happened yet.')).toBeVisible();
  await dialog.getByLabel('Bed linen (sets)').fill('12');
  await expect(dialog.getByRole('button', { name: 'Save count' })).toBeDisabled();
  await dialog.getByLabel('Why does the count change?').fill('Given from the office');
  state.refuse = true;
  await dialog.getByRole('button', { name: 'Save count' }).click();
  await expect(page.getByText('This count was changed by someone else.').first()).toBeVisible();
  await expect(dialog.getByLabel('Bed linen (sets)')).toHaveValue('12');
  state.refuse = false;
  await dialog.getByRole('button', { name: 'Save count' }).click();
  await expect(dialog).toBeHidden();
  expect(state.calls[1]).toEqual({ path: '/ben', body: { version: '', items: [{ itemId: 'linen', quantity: 12 }], reason: 'Given from the office' } });
  await expect(page.getByRole('list', { name: 'Stock of Ben Test' })).toContainText('Bed linen: 12 sets');
});

test('the office reads the history and confirms a handover for someone', async ({ page }) => {
  const state = await office(page); await open(page);
  await page.getByRole('button', { name: 'Open stock of Aino Test' }).click();
  const dialog = page.getByRole('dialog', { name: 'Stock of Aino Test' });
  await expect(dialog.getByText('Aino Test took 8 sets of Bed linen from Main store')).toBeVisible();
  await expect(dialog.getByText('Office changed Bed linen from 8 to 10 sets')).toBeVisible();
  await expect(dialog.getByText('1 Dec, 10:00 by Mika. Counted again')).toBeVisible();
  expect(await axe(page, '[role="dialog"]')).toEqual([]);
  await dialog.getByRole('button', { name: 'Close', exact: true }).click();
  await expect(page.getByText('Aino Test to Ben Test: 6 sets of Bed linen')).toBeVisible();
  await page.getByRole('button', { name: 'Confirm 6 sets of Bed linen for Ben Test' }).click();
  await expect(page.getByText('Waiting to be confirmed')).toHaveCount(0);
  await expect(page.getByRole('list', { name: 'Stock of Ben Test' })).toContainText('Bed linen: 6 sets');
  expect(state.calls).toEqual([{ path: '/handovers/h1/answer', body: { version: 'h1-1', received: true } }]);
});

test('an item is switched to counted on the Items tab, and a list that cannot be read offers Retry', async ({ page }) => {
  const state = await office(page, { nothingCounted: true }); state.fail = true; await open(page);
  await expect(page.getByText('Stock could not be loaded.')).toBeVisible();
  state.fail = false;
  await page.getByRole('button', { name: /retry|try again/i }).click();
  await expect(page.getByText('No item is counted yet.')).toBeVisible();
  await page.getByRole('tab', { name: 'Items', exact: true }).click();
  await page.getByRole('button', { name: /Bed linen/ }).click();
  await page.getByRole('menuitem', { name: 'Edit' }).click();
  await page.getByRole('dialog').getByText('Count per employee', { exact: true }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Save' }).click();
  await expect(page.getByText('Counted', { exact: true })).toBeVisible();
  expect(state.calls[0].body).toEqual({ name: 'Bed linen', unit: 'sets', isActive: true, isCounted: true, version: 'v1' });
});

// ---- Employee ----

async function employee(page: Page, start: object = {}) {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await setupAdminMocks(page);
  await page.addInitScript(() => { (window as any).__MOCK_ROLES__ = ['employee']; });
  await page.route(/\/api\/v1\/me$/, route => route.fulfill({ headers, json: { realm: 'readysetsiivous', roles: [JSON.stringify({ roles: ['employee'] })],
    employee: { id: 'aino', firstName: 'Aino', lastName: 'Test', role: 'employee', isActive: true } } }));
  await page.route(/\/api\/v1\/me\/shifts\/calendar(\?.*)?$/, route => route.fulfill({ headers, json: { occurrences: [], timeZoneId: 'Europe/Helsinki', fromLocalDate: '2026-11-01', toLocalDate: '2026-12-31' } }));
  await page.route(/\/api\/v1\/me\/(shifts|partner-offers|supply-requests|inventory\/items|inventory\/usage)(\?.*)?$/, route => route.fulfill({ headers, json: [] }));
  await page.route(/\/api\/v1\/me\/inventory\/locations$/, route => route.fulfill({ headers, json: [{ id: 'store', name: 'Main store', isActive: true, version: 'v1' }] }));
  await page.route(/\/api\/v1\/me\/work-preferences$/, route => route.fulfill({ headers, json: { autoAcceptWork: false } }));
  const state = { refuse: false, calls: [] as { path: string; body: any }[], next: {} as object,
    stock: { enabled: true, version: 's1', items: [LINEN(10), TOWELS(5)], incoming: [] as object[], outgoing: [] as object[], history: [] as object[], ...start } };
  await page.route(/\/api\/v1\/me\/stock(\/[^?]*)?$/, route => {
    const method = route.request().method(), path = new URL(route.request().url()).pathname.split('/me/stock')[1];
    if (method === 'OPTIONS') return route.fulfill({ status: 200, headers });
    if (path === '/colleagues') return route.fulfill({ headers, json: [{ id: 'ben', name: 'Ben Test' }, { id: 'lea', name: 'Lea Test' }] });
    if (method === 'POST') {
      state.calls.push({ path, body: route.request().postDataJSON() });
      if (state.refuse) return route.fulfill({ status: 409, headers, json: { detail: 'This count was changed by someone else. Refresh and try again.' } });
      state.stock = { ...state.stock, version: 's2', ...state.next };
    }
    return route.fulfill({ headers, json: state.stock });
  });
  return state;
}
const openStock = async (page: Page) => { await page.goto('/me/shifts/'); await chooseEmployeeSection(page, 'Inventory'); await page.getByRole('tab', { name: 'My stock' }).click(); };

test('a handover waits above the schedule, and confirming it adds the items', async ({ page }) => {
  const state = await employee(page, { incoming: [move('h1', 'Handover', 6, { status: 'Waiting', employeeId: 'ben', employeeName: 'Ben Test', toEmployeeId: 'aino', toEmployeeName: 'Aino Test', note: 'For Friday' })] });
  await page.goto('/me/shifts/');
  await expect(page.getByText('Ben Test gave you 6 sets of Bed linen. Please confirm.')).toBeVisible();
  await page.getByRole('button', { name: 'Open my stock' }).click();
  await expect(page.getByRole('tab', { name: 'My stock' })).toHaveAttribute('aria-selected', 'true');
  const waiting = page.getByRole('list', { name: 'Waiting for your answer' });
  await expect(waiting).toContainText('For Friday');
  state.next = { incoming: [], items: [LINEN(16), TOWELS(5)] };
  await waiting.getByRole('button', { name: 'Yes, I got them' }).click();
  await expect(page.getByText('Added 6 sets of Bed linen to your stock.')).toBeVisible();
  await expect(page.getByRole('list', { name: 'Items I have' }).getByRole('listitem').first()).toContainText('16 sets');
  expect(state.calls).toEqual([{ path: '/handovers/h1/answer', body: { version: 'h1-1', received: true } }]);
  await chooseEmployeeSection(page, 'Schedules');
  await expect(page.getByText('Please confirm.')).toHaveCount(0);
});

test('the employee saves what they used and returned, never more than they have', async ({ page }) => {
  const state = await employee(page); await openStock(page);
  await page.getByRole('button', { name: 'Used: Bed linen' }).click();
  await page.getByLabel(/How many\? You have 10 sets/).fill('11');
  await expect(page.getByRole('button', { name: 'Save as used' })).toBeDisabled();
  await page.getByLabel(/How many\? You have 10 sets/).fill('3');
  state.refuse = true;
  await page.getByRole('button', { name: 'Save as used' }).click();
  await expect(page.getByRole('alert').filter({ hasText: 'changed by someone else' })).toBeVisible();
  await expect(page.getByLabel(/How many/)).toHaveValue('3');
  state.refuse = false; state.next = { items: [LINEN(7), TOWELS(5)] };
  await page.getByRole('button', { name: 'Save as used' }).click();
  await expect(page.getByText('Saved.')).toBeVisible();
  await expect(page.getByLabel(/How many/)).toHaveCount(0);
  await page.getByRole('button', { name: 'Returned: Bed linen' }).click();
  await expect(page.getByRole('button', { name: 'Save as returned' })).toBeDisabled();
  await page.getByLabel('Where did you return it?').selectOption({ label: 'Main store' });
  await page.getByRole('button', { name: 'Save as returned' }).click();
  await expect.poll(() => state.calls.slice(1)).toEqual([{ path: '/use', body: { version: 's1', itemId: 'linen', quantity: 3, note: '' } },
    { path: '/return', body: { version: 's2', itemId: 'linen', quantity: 1, note: '', locationId: 'store' } }]);
});

test('the employee hands items to a colleague and can cancel while it waits', async ({ page }) => {
  const state = await employee(page); await openStock(page);
  await page.getByRole('button', { name: 'Hand over: Bed linen' }).click();
  await page.getByLabel('Who gets it?').selectOption({ label: 'Ben Test' });
  await page.getByLabel(/How many/).fill('6');
  await page.getByLabel('Note (optional)').fill('For Friday');
  state.next = { items: [LINEN(10, 6), TOWELS(5)], outgoing: [move('h2', 'Handover', 6, { status: 'Waiting', toEmployeeId: 'ben', toEmployeeName: 'Ben Test' })] };
  await page.getByRole('button', { name: 'Send to colleague' }).click();
  await expect(page.getByText('Sent. Your count changes when they confirm.')).toBeVisible();
  await expect(page.getByText('6 of these are waiting for a colleague to confirm.')).toBeVisible();
  state.next = { items: [LINEN(10), TOWELS(5)], outgoing: [] };
  await page.getByRole('button', { name: 'Cancel handover of 6 sets of Bed linen to Ben Test' }).click();
  await expect(page.getByText('Cancelled. You still have them.')).toBeVisible();
  await expect(page.getByText('Waiting for a colleague')).toHaveCount(0);
  expect(state.calls).toEqual([{ path: '/handovers', body: { version: 's1', itemId: 'linen', quantity: 6, note: 'For Friday', employeeId: 'ben' } }, { path: '/handovers/h2/cancel', body: { version: 'h2-1' } }]);
});

test('there is no stock tab while the office counts nothing', async ({ page }) => {
  await employee(page, { enabled: false, items: [] });
  await page.goto('/me/shifts/');
  const read = page.waitForResponse(/\/me\/stock$/);
  await chooseEmployeeSection(page, 'Inventory'); await read;
  await expect(page.getByRole('tab', { name: 'Log items taken' })).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByRole('tab', { name: 'My stock' })).toHaveCount(0);
});

for (const dark of [false, true]) test(`my stock is readable and large enough to tap in ${dark ? 'dark' : 'light'}`, async ({ page }) => {
  await employee(page, { items: [LINEN(10, 2), TOWELS(5)], outgoing: [move('h2', 'Handover', 2, { status: 'Waiting', toEmployeeId: 'ben', toEmployeeName: 'Ben Test' })],
    incoming: [move('h1', 'Handover', 6, { status: 'Waiting', employeeName: 'Ben Test' })], history: [move('m1', 'Taken', 10, { locationName: 'Main store' })] });
  await openStock(page);
  await page.getByRole('button', { name: 'Hand over: Bed linen' }).click();
  await page.getByText('What happened before').click();
  await expect(page.getByText('Aino Test took 10 sets of Bed linen from Main store')).toBeVisible();
  await page.evaluate(on => document.documentElement.classList.toggle('dark', on), dark);
  expect(await axe(page, '#employee-panel-inventory')).toEqual([]);
  for (const height of await page.locator('#employee-panel-inventory button').evaluateAll(all => all.map(el => el.getBoundingClientRect().height))) expect(height).toBeGreaterThanOrEqual(44);
  expect(await fits(page)).toBe(true);
});
