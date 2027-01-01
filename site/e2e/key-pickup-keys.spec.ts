import { test, expect, type Page } from '@playwright/test';
import { setupAdminMocks } from './admin-helpers';
import { chooseEmployeeSection } from './employee-section';

const headers = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Methods': 'GET,POST,OPTIONS', 'Access-Control-Allow-Headers': 'Content-Type,Authorization' };
const DAY = '2027-01-07';
const choice = (id: string, number: string, place = 'Customer', employeeName: string | null = null, opens = 'Apartment') => ({ id, tag: `K-${id}`, number, opens, place, employeeName });
const request = (id: string, kind: string, extra: Record<string, unknown> = {}) => ({ id, revision: 1, companyId: 'c', branchId: 'b', branchName: 'Harbour 1 A 2', kind, date: DAY, notes: null, feeNet: 15, vatRatePercent: 25.5,
  status: 'Requested', cancellationReason: null, completedUtc: null, assignedEmployeeId: 'anna', assignedEmployeeName: 'Anna Test', photos: [], keyChoices: [] as unknown[], keys: [] as unknown[], ...extra });
const mine = (id: string, number: string) => ({ id, version: `${id}-v1`, branchName: 'Mill 4 B 7', address: 'Mill 4, 02600 Espoo', tag: `K-${id}`, number, opens: 'Apartment' });

/** The employee portal on its Keys section. Completing answers with the keys that changed hands, as the server does. */
async function setup(page: Page, requests: ReturnType<typeof request>[], keys: ReturnType<typeof mine>[] = []) {
  await page.clock.setFixedTime(new Date(`${DAY}T12:00:00`));
  await setupAdminMocks(page);
  await page.addInitScript(() => { (window as any).__MOCK_ROLES__ = ['employee']; });
  const state = { requests, keys, sent: [] as { path: string; body: any }[], refuse: '', mineLoads: 0 };
  const employee = { id: 'anna', firstName: 'Anna', lastName: 'Test', role: 'employee', isActive: true };
  const answers: [RegExp, unknown][] = [
    [/\/api\/v1\/me$/, { realm: 'readysetsiivous', roles: [JSON.stringify({ roles: ['employee'] })], employee }],
    [/\/api\/v1\/me\/partner-offers(\?.*)?$/, []], [/\/api\/v1\/me\/work-preferences$/, { autoAcceptWork: false }], [/\/api\/v1\/me\/inventory\//, []],
    [/\/api\/v1\/me\/shifts\/calendar(\?.*)?$/, { occurrences: [], timeZoneId: 'Europe/Helsinki', fromLocalDate: DAY, toLocalDate: DAY }], [/\/api\/v1\/me\/shifts(\?.*)?$/, []],
  ];
  for (const [url, json] of answers) await page.route(url, route => route.fulfill({ headers, json }));
  await page.route(/\/api\/v1\/me\/key-requests(\/.*|\?.*)?$/, route => {
    const call = route.request(), path = new URL(call.url()).pathname.replace('/api/v1/me/key-requests', '');
    if (call.method() === 'OPTIONS') return route.fulfill({ status: 200, headers });
    if (call.method() === 'GET') return route.fulfill({ headers, json: state.requests });
    const body = call.postDataJSON(); state.sent.push({ path, body });
    if (state.refuse) { const detail = state.refuse; state.refuse = ''; return route.fulfill({ status: 409, headers, json: { detail } }); }
    const item = state.requests.find(x => path === `/${x.id}/complete`)!;
    const changed = (item.keyChoices as ReturnType<typeof choice>[]).map(key => ({ keyId: key.id, number: key.number, opens: key.opens, changedHands: body.keyIds.includes(key.id) }));
    Object.assign(item, { status: 'Completed', revision: 2, keyChoices: null, keys: [...changed, ...body.newNumbers.map((number: string) => ({ keyId: number, number, opens: 'Apartment', changedHands: true }))] });
    if (item.kind === 'Pickup') state.keys = [...state.keys, ...(item.keys as { number: string; changedHands: boolean }[]).filter(key => key.changedHands).map((key, index) => mine(`9${index}`, key.number))];
    return route.fulfill({ headers, json: item });
  });
  await page.route(/\/api\/v1\/me\/keys(\/.*)?$/, route => {
    const call = route.request(), path = new URL(call.url()).pathname.replace('/api/v1/me/keys', '');
    if (call.method() === 'OPTIONS') return route.fulfill({ status: 200, headers });
    if (call.method() === 'GET') { state.mineLoads++; return route.fulfill({ headers, json: state.keys }); }
    state.sent.push({ path, body: call.postDataJSON() });
    state.keys = state.keys.filter(key => path !== `/${key.id}/move`);
    return route.fulfill({ headers, json: state.keys });
  });
  await page.goto('/me/shifts/');
  await chooseEmployeeSection(page, 'Keys');
  await expect(page.getByRole('heading', { name: /^Keys I have/ })).toBeVisible();
  return state;
}
const card = (page: Page, kind: string) => page.getByRole('listitem').filter({ hasText: kind });

test('a pickup records exactly the ticked keys, adds a typed one and shows what was not received', async ({ page }) => {
  const state = await setup(page, [request('p1', 'Pickup', { keyChoices: [choice('1', '4721-1'), choice('2', '4721-2'), choice('3', 'F-208', 'Customer', null, 'Building')] })]);
  await expect(page.getByRole('heading', { name: 'Keys I have (0)' })).toBeVisible();
  const pickup = card(page, 'Key pickup');
  await expect(pickup.getByRole('group', { name: 'Which keys were received?' }).getByRole('checkbox')).toHaveCount(3);
  await expect(pickup.getByRole('checkbox', { checked: true })).toHaveCount(0);
  await pickup.getByRole('button', { name: 'Mark completed' }).click();
  await expect(pickup.getByRole('alert')).toHaveText('Tick the keys that were received, or type a number.');
  expect(state.sent).toEqual([]);

  // The whole row is the touch target.
  const row = pickup.locator('label').filter({ hasText: '4721-1' });
  expect((await row.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  await row.click();
  await pickup.getByRole('checkbox', { name: /4721-2/ }).check();
  await pickup.getByLabel('A key that is not in the list? Type its number').fill('4721-9');
  await pickup.getByRole('button', { name: 'Mark completed' }).click();
  await expect(pickup).toContainText('Received: 4721-1, 4721-2, 4721-9');
  await expect(pickup).toContainText('Not received: F-208');
  expect(state.sent).toEqual([{ path: '/p1/complete', body: { revision: 1, keyIds: ['1', '2'], newNumbers: ['4721-9'] } }]);
  // The received keys are now the employee's.
  await expect(page.getByRole('heading', { name: 'Keys I have (3)' })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
});

test('a handover lists the keys we have and says who has each one', async ({ page }) => {
  const state = await setup(page, [request('h1', 'Handover', { keyChoices: [choice('1', '2204-1', 'Employee', 'Anna Test'), choice('2', '2204-2', 'Office')] })]);
  const handover = card(page, 'Key handover');
  await expect(handover.getByRole('checkbox', { name: /2204-2.*in the office/ })).toBeVisible();
  await handover.getByRole('button', { name: 'Mark completed' }).click();
  await expect(handover.getByRole('alert')).toHaveText('Tick the keys that were given back.');
  await handover.getByRole('checkbox', { name: /2204-1.*with Anna Test/ }).check();
  await handover.getByRole('button', { name: 'Mark completed' }).click();
  await expect(handover).toContainText('Given back: 2204-1');
  expect(state.sent[0].body).toEqual({ revision: 1, keyIds: ['1'], newNumbers: [] });
});

test('a handover of keys that were never registered can still be completed', async ({ page }) => {
  const state = await setup(page, [request('h1', 'Handover')]);
  await expect(card(page, 'Key handover')).toContainText('No keys are registered for this apartment.');
  await card(page, 'Key handover').getByRole('button', { name: 'Mark completed' }).click();
  await expect(card(page, 'Key handover').getByText('Completed', { exact: true })).toBeVisible();
  expect(state.sent[0].body).toEqual({ revision: 1, keyIds: [], newNumbers: [] });
});

test('a refused completion shows the reason and keeps what was ticked', async ({ page }) => {
  const state = await setup(page, [request('p1', 'Pickup', { keyChoices: [choice('1', '4721-1')] })]);
  state.refuse = 'Key IN-1 is already registered for this apartment: in the office. Ask the office to correct it.';
  await card(page, 'Key pickup').getByRole('checkbox', { name: /4721-1/ }).check();
  await card(page, 'Key pickup').getByLabel(/^A key that is not in the list/).fill('IN-1');
  await card(page, 'Key pickup').getByRole('button', { name: 'Mark completed' }).click();
  await expect(page.getByRole('alert').filter({ hasText: 'Key IN-1 is already registered' })).toBeVisible();
  await expect(card(page, 'Key pickup').getByRole('checkbox', { name: /4721-1/ })).toBeChecked();
});

test('an employee hands a key in at the office and reports another missing with what happened', async ({ page }) => {
  const state = await setup(page, [], [mine('1', '3310-1'), mine('2', '5093-1')]);
  await expect(page.getByRole('heading', { name: 'Keys I have (2)' })).toBeVisible();
  const handIn = page.getByRole('button', { name: 'Key 3310-1: left at the office' });
  expect((await handIn.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  await handIn.click();
  await expect(page.getByText('Key 3310-1 is back at the office.')).toBeVisible();
  await page.getByRole('button', { name: "Key 5093-1: I can't find it" }).click();
  await expect(page.getByRole('button', { name: 'Report missing' })).toBeDisabled();
  await page.getByLabel('What happened?').fill('Not in my bag after the visit');
  await page.getByRole('button', { name: 'Report missing' }).click();
  await expect(page.getByText('You have no keys right now.')).toBeVisible();
  expect(state.sent).toEqual([
    { path: '/1/move', body: { version: '1-v1', place: 'Office', reason: null } },
    { path: '/2/move', body: { version: '2-v1', place: 'Missing', reason: 'Not in my bag after the visit' } },
  ]);
});
