import { test, expect, type Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { setupAdminMocks } from './admin-helpers';
import { chooseEmployeeSection } from './employee-section';

// Supplies each employee has: the office chooses who is tracked, the employee says Enough, Low or Out once a week on the phone.
// Runs on chromium-desktop and mobile-touch.

const headers = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Methods': 'GET,POST,PUT,OPTIONS', 'Access-Control-Allow-Headers': 'Content-Type,Authorization' };
const item = (itemId: string, itemName: string, unit: string, level = 'Enough', request: string | null = null) => ({ itemId, itemName, unit, level, request });
const CLOTHS = (level?: string, request: string | null = null) => item('cloths', 'Microfibre cloths', 'pcs', level, request);
const SPRAY = (level?: string, request: string | null = null) => item('spray', 'Bathroom spray', 'bottle', level, request);
const person = (employeeId: string, employeeName: string, extra: object = {}) =>
  ({ employeeId, employeeName, version: `${employeeId}-1`, tracked: true, items: [] as ReturnType<typeof item>[], checkedUtc: null as string | null, checkDue: false, checkLate: false, ...extra });
const axe = async (page: Page, include: string) => (await new AxeBuilder({ page }).include(include).withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa']).analyze()).violations
  .flatMap(v => v.nodes.map(n => `${v.id}: ${n.target.join(' ')}`));

// ---- Office ----

async function office(page: Page, options: { saveFails?: boolean } = {}) {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await setupAdminMocks(page, { authenticated: true });
  await page.route(/\/api\/v1\/admin\/inventory\/(locations|usage)(\?.*)?$/, route => route.fulfill({ headers, json: [] }));
  await page.route(/\/api\/v1\/admin\/inventory\/items(\?.*)?$/, route => route.fulfill({ headers, json: [
    { id: 'cloths', name: 'Microfibre cloths', unit: 'pcs', isVerified: true, isActive: true, version: 'v1' },
    { id: 'spray', name: 'Bathroom spray', unit: 'bottle', isVerified: true, isActive: true, version: 'v1' },
    { id: 'old', name: 'Retired polish', unit: 'pcs', isVerified: true, isActive: false, version: 'v1' }] }));
  const state = { puts: [] as { id: string; body: any }[], fail: false, people: [
    person('aino', 'Aino Test', { items: [CLOTHS(), SPRAY()], checkedUtc: '2026-11-30T08:00:00Z' }),
    person('ben', 'Ben Test', { tracked: false }),
    person('lea', 'Lea Test', { items: [CLOTHS('Low'), SPRAY('Out', 'Requested')], checkedUtc: '2026-11-29T08:00:00Z' }),
    person('sara', 'Sara Test', { items: [CLOTHS()], checkedUtc: '2026-11-02T08:00:00Z', checkDue: true, checkLate: true })] };
  await page.route(/\/api\/v1\/admin\/employee-supplies(\/[^?]*)?$/, route => {
    if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 200, headers });
    if (state.fail) return route.fulfill({ status: 503, headers, json: { title: 'Unavailable' } });
    if (route.request().method() !== 'PUT') return route.fulfill({ headers, json: state.people });
    const id = new URL(route.request().url()).pathname.split('/').pop()!, body = route.request().postDataJSON();
    state.puts.push({ id, body });
    if (options.saveFails) return route.fulfill({ status: 409, headers, json: { detail: 'These supplies were changed by someone else. Refresh the page and try again.' } });
    const names: Record<string, ReturnType<typeof item>> = { cloths: CLOTHS(), spray: SPRAY() };
    return route.fulfill({ headers, json: person(id, 'Ben Test', { version: 'ben-2', tracked: body.tracked, items: body.itemIds.map((x: string) => names[x]), checkDue: true }) });
  });
  return state;
}
const open = async (page: Page) => { await page.goto('/admin/inventory/'); await page.getByRole('tab', { name: 'Employee supplies', exact: true }).click(); };
const row = (page: Page, name: string) => page.getByRole('list', { name: 'Employees and their supplies' }).locator('> li').filter({ hasText: name });

test('the office sees who is running out first, who has not checked, and who is not tracked', async ({ page }) => {
  await office(page); await open(page);
  const list = page.getByRole('list', { name: 'Employees and their supplies' });
  await expect(list.getByRole('heading')).toHaveText(['Lea Test', 'Sara Test', 'Aino Test', 'Ben Test']);
  await expect(page.getByRole('list', { name: 'Supplies of Lea Test' }).getByRole('listitem')).toHaveText(['Bathroom spray: Out · requested', 'Microfibre cloths: Low']);
  await expect(row(page, 'Sara Test')).toContainText('Checked Mon 2 Nov, over 2 weeks ago');
  await expect(row(page, 'Ben Test')).toContainText('Gets supplies elsewhere');
  const filters = page.getByRole('group', { name: 'Show employees' });
  await filters.getByRole('button', { name: '1 Need something' }).click();
  await expect(list.getByRole('heading')).toHaveText(['Lea Test']);
  await filters.getByRole('button', { name: '1 No check for 2 weeks' }).click();
  await expect(list.getByRole('heading')).toHaveText(['Sara Test']);
  await filters.getByRole('button', { name: '1 Not tracked' }).click();
  await expect(list.getByRole('heading')).toHaveText(['Ben Test']);
  await filters.getByRole('button', { name: '4 Everyone' }).click();
  expect(await axe(page, 'main')).toEqual([]);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
});

test('the office switches tracking on and chooses the items', async ({ page }) => {
  const state = await office(page); await open(page);
  await page.getByRole('button', { name: 'Change supplies for Ben Test' }).click();
  const dialog = page.getByRole('dialog', { name: 'Supplies for Ben Test' });
  await expect(dialog.getByRole('checkbox')).toHaveCount(0);
  await dialog.getByText('Track supplies', { exact: true }).click();
  await expect(dialog.getByRole('button', { name: 'Save' })).toBeDisabled();
  await expect(dialog.getByText('Retired polish')).toHaveCount(0);
  await dialog.getByRole('checkbox', { name: 'Bathroom spray' }).check();
  await dialog.getByRole('button', { name: 'Save' }).click();
  await expect(dialog).toBeHidden();
  expect(state.puts).toEqual([{ id: 'ben', body: { version: 'ben-1', tracked: true, itemIds: ['spray'] } }]);
  await expect(row(page, 'Ben Test')).toContainText('No check yet');
  await expect(row(page, 'Ben Test')).toContainText('Bathroom spray: Enough');
});

test('a refused save keeps the choices open, and a list that cannot be read offers Retry', async ({ page }) => {
  const state = await office(page, { saveFails: true }); state.fail = true; await open(page);
  await expect(page.getByText('Employee supplies could not be loaded.')).toBeVisible();
  state.fail = false;
  await page.getByRole('button', { name: /retry|try again/i }).click();
  await page.getByRole('button', { name: 'Change supplies for Lea Test' }).click();
  const dialog = page.getByRole('dialog', { name: 'Supplies for Lea Test' });
  await expect(dialog.getByRole('checkbox', { name: 'Microfibre cloths' })).toBeChecked();
  await dialog.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByText('These supplies were changed by someone else.').first()).toBeVisible();
  await expect(dialog).toBeVisible();
});

// ---- Employee ----

async function employee(page: Page, supplies: ReturnType<typeof person>, options: { checkFails?: () => boolean } = {}) {
  await setupAdminMocks(page);
  await page.addInitScript(() => { (window as any).__MOCK_ROLES__ = ['employee']; });
  await page.route(/\/api\/v1\/me$/, route => route.fulfill({ headers, json: { realm: 'readysetsiivous', roles: [JSON.stringify({ roles: ['employee'] })],
    employee: { id: 'aino', firstName: 'Aino', lastName: 'Test', role: 'employee', isActive: true } } }));
  await page.route(/\/api\/v1\/me\/shifts\/calendar(\?.*)?$/, route => route.fulfill({ headers, json: { occurrences: [], timeZoneId: 'Europe/Helsinki', fromLocalDate: '2026-11-01', toLocalDate: '2026-12-31' } }));
  await page.route(/\/api\/v1\/me\/(shifts|partner-offers|supply-requests|inventory\/locations|inventory\/items|inventory\/usage)(\?.*)?$/, route => route.fulfill({ headers, json: [] }));
  await page.route(/\/api\/v1\/me\/work-preferences$/, route => route.fulfill({ headers, json: { autoAcceptWork: false } }));
  const state = { supplies, checks: [] as any[] };
  await page.route(/\/api\/v1\/me\/supplies(\/check)?$/, route => {
    if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 200, headers });
    if (route.request().method() === 'POST') {
      const body = route.request().postDataJSON(); state.checks.push(body);
      if (options.checkFails?.()) return route.fulfill({ status: 409, headers, json: { detail: 'These supplies were changed by someone else. Refresh the page and try again.' } });
      state.supplies = { ...state.supplies, version: 'aino-2', checkDue: false, checkedUtc: '2026-12-01T08:00:00Z',
        items: state.supplies.items.map(x => { const said = body.items.find((y: any) => y.itemId === x.itemId); return { ...x, level: said.level, request: said.level === 'Enough' ? x.request : x.request ?? 'Requested' }; }) };
    }
    return route.fulfill({ headers, json: state.supplies });
  });
  return state;
}

test('the weekly reminder opens the check, and Low or Out asks the office for supplies', async ({ page }) => {
  const state = await employee(page, person('aino', 'Aino Test', { items: [CLOTHS(), SPRAY()], checkDue: true }));
  await page.goto('/me/shifts/');
  await expect(page.getByText('Time for your weekly supply check.')).toBeVisible();
  await page.getByRole('button', { name: 'Check my supplies' }).click();
  await expect(page.getByRole('tab', { name: 'My supplies' })).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByRole('button', { name: 'Send check' })).toBeEnabled();

  const spray = page.getByRole('group', { name: 'Bathroom spray' });
  await spray.getByRole('radio', { name: 'Out' }).check();
  await spray.getByLabel('How many Bathroom spray do you need?').fill('0');
  await expect(page.getByRole('button', { name: 'Send and ask for supplies' })).toBeDisabled();
  await spray.getByLabel('How many Bathroom spray do you need?').fill('2');
  await page.getByRole('button', { name: 'Send and ask for supplies' }).click();
  await expect(page.getByText('Sent. The office got a supply request for 1 item.')).toBeVisible();
  expect(state.checks).toEqual([{ version: 'aino-1', items: [{ itemId: 'cloths', level: 'Enough', quantity: null }, { itemId: 'spray', level: 'Out', quantity: 2 }] }]);
  await expect(spray).toContainText('Already asked for. The office has your request.');
  await expect(spray.getByLabel('How many Bathroom spray do you need?')).toHaveCount(0);
  await expect(page.getByText('Last checked Tue 1 Dec.')).toBeVisible();

  await chooseEmployeeSection(page, 'Schedules');
  await expect(page.getByText('Time for your weekly supply check.')).toHaveCount(0);
});

test('an item already on its way is not asked for twice, and a refused check keeps the answers', async ({ page }) => {
  let fail = true;
  const state = await employee(page, person('aino', 'Aino Test', { items: [CLOTHS(), SPRAY('Out', 'Approved')], checkedUtc: '2026-11-24T08:00:00Z' }), { checkFails: () => fail });
  await page.goto('/me/shifts/');
  await chooseEmployeeSection(page, 'Inventory');
  await expect(page.getByRole('group', { name: 'Bathroom spray' })).toContainText('Approved. It is on its way to you.');
  await page.getByRole('group', { name: 'Microfibre cloths' }).getByRole('radio', { name: 'Low' }).check();
  await page.getByRole('button', { name: 'Send and ask for supplies' }).click();
  await expect(page.getByRole('alert').filter({ hasText: 'changed by someone else' })).toBeVisible();
  await expect(page.getByRole('group', { name: 'Microfibre cloths' }).getByRole('radio', { name: 'Low' })).toBeChecked();
  fail = false;
  await page.getByRole('button', { name: 'Send and ask for supplies' }).click();
  await expect(page.getByText('Sent. The office got a supply request for 1 item.')).toBeVisible();
  expect(state.checks[1].items).toEqual([{ itemId: 'cloths', level: 'Low', quantity: 1 }, { itemId: 'spray', level: 'Out', quantity: null }]);
});

test('someone who gets supplies elsewhere has no reminder and no check', async ({ page }) => {
  await employee(page, person('aino', 'Aino Test', { tracked: false }));
  const read = page.waitForResponse(/\/me\/supplies$/);
  await page.goto('/me/shifts/'); await read;
  await expect(page.getByText('Time for your weekly supply check.')).toHaveCount(0);
  await chooseEmployeeSection(page, 'Inventory');
  await expect(page.getByRole('tab', { name: 'Log items taken' })).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByRole('tab', { name: 'My supplies' })).toHaveCount(0);
});

for (const dark of [false, true]) test(`the check is readable and large enough to tap in ${dark ? 'dark' : 'light'}`, async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await employee(page, person('aino', 'Aino Test', { items: [CLOTHS('Low'), SPRAY('Out', 'Requested'), item('bags', 'Bin liners', 'roll')] }));
  await page.goto('/me/shifts/');
  await chooseEmployeeSection(page, 'Inventory');
  await expect(page.getByRole('group', { name: 'Bin liners' })).toBeVisible();
  await page.evaluate(on => document.documentElement.classList.toggle('dark', on), dark);
  expect(await axe(page, '#employee-panel-inventory')).toEqual([]);
  for (const box of await page.locator('.supply-answers label').evaluateAll(all => all.map(el => el.getBoundingClientRect().height))) expect(box).toBeGreaterThanOrEqual(44);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
});
