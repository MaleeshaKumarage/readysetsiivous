import { test, expect, type Page } from '@playwright/test';
import { setupAdminMocks } from './admin-helpers';

const headers = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Methods': 'GET,POST,PUT,OPTIONS', 'Access-Control-Allow-Headers': 'Content-Type,Authorization' };
const CUSTOMER = '11111111-1111-4111-8111-111111111111';
const flat = { branchId: 'flat', branchName: 'Harbour 1 A 2', address: 'Harbour 1, 00100 Helsinki', companyId: CUSTOMER, companyName: 'Synthetic homes' };
const loft = { branchId: 'loft', branchName: 'Mill 4 B 7', address: 'Mill 4, 02600 Espoo', companyId: CUSTOMER, companyName: 'Synthetic homes' };
const people = [
  { id: 'anna', firstName: 'Anna', lastName: 'Test', email: 'anna@example.test', role: 'employee', isActive: true },
  { id: 'mikko', firstName: 'Mikko', lastName: 'Test', email: 'mikko@example.test', role: 'employee', isActive: true },
  { id: 'gone', firstName: 'Gone', lastName: 'Test', email: 'gone@example.test', role: 'employee', isActive: false },
  { id: 'pat', firstName: 'Pat', lastName: 'Partner', email: 'pat@example.test', role: 'partner', isActive: true },
];
const event = (what: string, reason?: string) => ({ atUtc: '2027-01-04T07:30:00Z', byName: 'Olli Office', what, reason: reason ?? null });
const key = (id: string, number: string, place: string, apartment = flat, extra: Record<string, unknown> = {}) => ({
  id, version: `${id}-v1`, ...apartment, tag: `K-00${id.slice(1)}`, number, opens: 'Apartment', notes: '', place, employeeId: null, employeeName: null, lastHolder: null, history: [event('Registered, in the office')], ...extra });
type Key = ReturnType<typeof key>;

const seeded = () => [
  key('k1', '4721-1', 'Office'),
  key('k2', '4721-2', 'Employee', flat, { employeeId: 'anna', employeeName: 'Anna Test', history: [event('Given to Anna Test'), event('Registered, in the office')] }),
  key('k3', 'S 30', 'Missing', loft, { opens: 'Storage', lastHolder: 'Mikko Test', history: [event('Marked missing', 'Not in the cabinet'), event('Given to Mikko Test')] }),
  key('k4', 'F-208', 'Customer', loft, { opens: 'Building' }),
];

/** Serves the keys API and keeps what the page changes. `refuse` answers the next change with a conflict. */
async function mockKeys(page: Page, keys: Key[] = seeded()) {
  await setupAdminMocks(page);
  const state = { keys, sent: [] as { path: string; body: any }[], lists: [] as string[], refuse: '', failList: false };
  await page.route(/\/api\/v1\/admin\/employees(\?.*)?$/, route => route.fulfill({ headers, json: people }));
  await page.route(/\/api\/v1\/admin\/inventory\//, route => route.fulfill({ headers, json: [] }));
  await page.route(/\/api\/v1\/admin\/keys(\/.*|\?.*)?$/, route => {
    const request = route.request(), url = new URL(request.url()), path = url.pathname.replace('/api/v1/admin/keys', '');
    if (request.method() === 'OPTIONS') return route.fulfill({ status: 200, headers });
    if (request.method() === 'GET') {
      if (path === '/apartments') return route.fulfill({ headers, json: [flat, loft] });
      state.lists.push(url.search);
      return state.failList ? route.fulfill({ status: 500, headers, json: {} }) : route.fulfill({ headers, json: state.keys });
    }
    const body = request.postDataJSON(); state.sent.push({ path, body });
    if (state.refuse) { const detail = state.refuse; state.refuse = ''; return route.fulfill({ status: 409, headers, json: { detail } }); }
    if (!path) {
      const added = body.numbers.map((number: string, index: number) => key(`k${state.keys.length + index + 1}`, number, body.place, body.branchId === 'flat' ? flat : loft, { opens: body.opens, notes: body.notes }));
      state.keys = [...state.keys, ...added];
      return route.fulfill({ headers, json: added });
    }
    const old = state.keys.find(item => item.id === path.split('/')[1])!;
    const person = people.find(item => item.id === body.employeeId);
    const name = person ? `${person.firstName} ${person.lastName}` : null;
    const what = body.place === 'Employee' ? `Given to ${name}` : body.place === 'Missing' ? 'Marked missing' : body.place === 'Customer' ? 'Returned to the customer' : body.place === 'Retired' ? 'Retired' : old.place === 'Missing' ? 'Found, back in the office' : 'Back in the office';
    const next = (path.endsWith('/move')
      ? { ...old, version: `${old.version}+`, place: body.place, employeeId: body.employeeId ?? null, employeeName: name, lastHolder: body.place === 'Missing' ? old.employeeName ?? 'the office' : null, history: [event(what, body.reason), ...old.history] }
      : { ...old, version: `${old.version}+`, number: body.number, opens: body.opens, notes: body.notes, history: [event(`Number changed from ${old.number} to ${body.number}`), ...old.history] }) as Key;
    state.keys = state.keys.map(item => item.id === old.id ? next : item);
    return route.fulfill({ headers, json: next });
  });
  return state;
}

async function openBoard(page: Page) {
  await page.goto('/admin/inventory/');
  await page.getByRole('tab', { name: 'Keys', exact: true }).click();
}
const apartment = (page: Page, name: string) => page.getByRole('region', { name });
const details = (page: Page) => page.getByRole('dialog');

test('each apartment shows how many keys it has, their numbers and who has them', async ({ page }) => {
  await mockKeys(page); await openBoard(page);
  await expect(apartment(page, 'Harbour 1 A 2')).toContainText('Synthetic homes · 2 keys');
  await expect(apartment(page, 'Harbour 1 A 2').getByRole('button', { name: 'Key 4721-1: In the office' })).toBeVisible();
  await expect(apartment(page, 'Harbour 1 A 2').getByRole('button', { name: 'Key 4721-2: With Anna Test' })).toBeVisible();
  await expect(apartment(page, 'Mill 4 B 7')).toContainText('2 keys, 1 missing');
  const show = page.getByRole('group', { name: 'Show keys' });
  for (const name of ['4 All keys', '1 In the office', '1 With employees', '1 With the customer', '1 Missing']) await expect(show.getByRole('button', { name })).toBeVisible();
  // Keys hang at the same height, also when one label is longer.
  const tops = await apartment(page, 'Mill 4 B 7').locator('svg').evaluateAll(icons => icons.map(icon => Math.round(icon.getBoundingClientRect().top)));
  expect(new Set(tops).size).toBe(1);
  // No sideways scrolling, and comfortable touch targets.
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  expect((await show.getByRole('button', { name: '1 Missing' }).boundingBox())!.height).toBeGreaterThanOrEqual(44);
});

test('search and the place filter narrow the board, and the count stays the whole apartment', async ({ page }) => {
  await mockKeys(page); await openBoard(page);
  await page.getByRole('button', { name: '1 Missing' }).click();
  await expect(apartment(page, 'Harbour 1 A 2')).toHaveCount(0);
  await expect(apartment(page, 'Mill 4 B 7').getByRole('button')).toHaveCount(1);
  await expect(apartment(page, 'Mill 4 B 7')).toContainText('2 keys, 1 missing');
  await page.getByRole('button', { name: '4 All keys' }).click();
  await page.getByLabel('Find a key').fill('anna');
  await expect(page.getByRole('button', { name: /^Key / })).toHaveCount(1);
  await page.getByLabel('Find a key').fill('no such key');
  await expect(page.getByText('No keys match. Change the search or choose All keys.')).toBeVisible();
});

test('several keys are added at once, and a number already used is refused without losing the form', async ({ page }) => {
  const state = await mockKeys(page); await openBoard(page);
  await page.getByRole('button', { name: 'Add keys', exact: true }).click();
  const form = details(page);
  await form.getByRole('textbox', { name: 'Apartment' }).click();
  await page.getByRole('option', { name: /Mill 4 B 7/ }).click();
  await form.getByLabel('Key numbers').fill('7756-1\n\n 7756-2 ');
  await form.getByRole('radio', { name: 'Still with the customer' }).check();
  state.refuse = 'Key 7756-1 is already used for this apartment. Give each copy its own number, such as 7756-1-2.';
  await form.getByRole('button', { name: 'Add 2 keys' }).click();
  await expect(form.getByRole('alert')).toContainText('Key 7756-1 is already used for this apartment');
  await expect(form.getByLabel('Key numbers')).toHaveValue('7756-1\n\n 7756-2 ');
  await form.getByRole('button', { name: 'Add 2 keys' }).click();
  await expect(page.getByText('2 keys added.')).toBeVisible();
  expect(state.sent.at(-1)!.body).toEqual({ branchId: 'loft', numbers: ['7756-1', '7756-2'], opens: 'Apartment', place: 'Customer', notes: '' });
  await expect(apartment(page, 'Mill 4 B 7')).toContainText('4 keys, 1 missing');
});

test('a key is given to an employee and its history grows; only active staff can be chosen', async ({ page }) => {
  const state = await mockKeys(page); await openBoard(page);
  await page.getByRole('button', { name: 'Key 4721-1: In the office' }).click();
  await expect(details(page)).toContainText('Put the tag K-001 on the key ring, never the address.');
  await details(page).getByRole('button', { name: 'Give to an employee' }).click();
  await details(page).getByRole('textbox', { name: 'Who gets the key?' }).click();
  await expect(page.getByRole('option')).toHaveText(['Anna Test', 'Mikko Test']);
  await page.getByRole('option', { name: 'Mikko Test' }).click();
  await details(page).getByRole('button', { name: 'Give key' }).click();
  await expect(details(page).getByRole('listitem').first()).toContainText('Given to Mikko Test');
  await expect(details(page).getByRole('listitem').first()).toContainText('4 Jan 2027, 09:30, by Olli Office');
  expect(state.sent).toEqual([{ path: '/k1/move', body: { version: 'k1-v1', place: 'Employee', employeeId: 'mikko' } }]);
  await details(page).getByRole('button', { name: 'Close' }).click();
  await expect(apartment(page, 'Harbour 1 A 2').getByRole('button', { name: 'Key 4721-1: With Mikko Test' })).toBeVisible();
  await expect(page.getByRole('button', { name: '2 With employees' })).toBeVisible();
});

test('a missing key needs a reason, names who had it last, and can be found again', async ({ page }) => {
  const state = await mockKeys(page); await openBoard(page);
  await page.getByRole('button', { name: 'Key 4721-2: With Anna Test' }).click();
  await details(page).getByRole('button', { name: 'Mark missing' }).click();
  await expect(details(page).getByRole('button', { name: 'Mark missing' })).toBeDisabled();
  await details(page).getByLabel('What happened?').fill('Not in the bag');
  await details(page).getByRole('button', { name: 'Mark missing' }).click();
  await expect(details(page)).toContainText('Last with Anna Test');
  await expect(details(page).getByRole('listitem').first()).toContainText('Marked missing: Not in the bag');
  expect(state.sent[0].body).toEqual({ version: 'k2-v1', place: 'Missing', reason: 'Not in the bag' });
  await details(page).getByRole('button', { name: 'Found, back in the office' }).click();
  await expect(details(page).getByRole('listitem').first()).toContainText('Found, back in the office');
  await expect(details(page)).not.toContainText('Last with');
});

test('a key changed by someone else shows the reason and the newest state', async ({ page }) => {
  const state = await mockKeys(page); await openBoard(page);
  await page.getByRole('button', { name: 'Key 4721-1: In the office' }).click();
  state.refuse = 'This was changed by someone else. Refresh the page and try again.';
  state.keys = state.keys.map(item => item.id === 'k1' ? { ...item, place: 'Employee', employeeId: 'anna', employeeName: 'Anna Test' } as unknown as Key : item);
  await details(page).getByRole('button', { name: 'Returned to the customer' }).click();
  await expect(details(page).getByRole('alert')).toHaveText('This was changed by someone else. Refresh the page and try again.');
  await expect(details(page)).toContainText('With Anna Test');
});

test('a key number is corrected, and a retired key leaves the board', async ({ page }) => {
  const state = await mockKeys(page); await openBoard(page);
  await page.getByRole('button', { name: 'Key 4721-1: In the office' }).click();
  await details(page).getByRole('button', { name: 'Edit number or notes' }).click();
  await details(page).getByLabel('Key number').fill('4721-9');
  await details(page).getByLabel('Notes').fill('Blue cap');
  await details(page).getByRole('button', { name: 'Save' }).click();
  await expect(details(page).getByText('Blue cap')).toBeVisible();
  expect(state.sent[0]).toEqual({ path: '/k1', body: { version: 'k1-v1', number: '4721-9', opens: 'Apartment', notes: 'Blue cap' } });
  await details(page).getByRole('button', { name: 'Retire key' }).click();
  await details(page).getByLabel('Why is the key no longer used?').fill('Lock changed');
  await details(page).getByRole('button', { name: 'Retire key' }).click();
  await expect(details(page)).toHaveCount(0);
  await expect(apartment(page, 'Harbour 1 A 2')).toContainText('1 key');
  await expect(page.getByRole('button', { name: /^Key 4721-9/ })).toHaveCount(0);
});

test('a failed load can be retried, and an empty board says what to do', async ({ page }) => {
  const state = await mockKeys(page, []); state.failList = true;
  await openBoard(page);
  await expect(page.getByText('Keys could not be loaded.')).toBeVisible();
  state.failList = false;
  await page.getByRole('button', { name: 'Retry' }).click();
  await expect(page.getByText('No keys yet. Add the keys you have')).toBeVisible();
});

test('a customer’s Branches tab shows each apartment’s keys and adds keys for that apartment', async ({ page }) => {
  const state = await mockKeys(page, seeded().filter(item => item.branchId === 'flat'));
  await page.route(new RegExp(`/api/v1/admin/companies/${CUSTOMER}$`), route => route.fulfill({ headers, json: {
    company: { id: CUSTOMER, name: 'Synthetic homes', businessId: '1234567-8', isActive: true, isPartnerEnabled: false },
    branches: [{ id: 'flat', companyId: CUSTOMER, name: 'Harbour 1 A 2', city: 'Helsinki', isActive: true }, { id: 'old', companyId: CUSTOMER, name: 'Old flat', isActive: false }, { id: 'loft', companyId: CUSTOMER, name: 'Mill 4 B 7', city: 'Espoo', isActive: true }] } }));
  await page.goto(`/admin/companies/customer/?id=${CUSTOMER}&section=properties`);
  await expect(apartment(page, 'Harbour 1 A 2')).toContainText('2 keys');
  await expect(apartment(page, 'Mill 4 B 7')).toContainText('No keys registered');
  await expect(apartment(page, 'Old flat').getByRole('button')).toHaveCount(0);
  expect(state.lists).toContain(`?companyId=${CUSTOMER}`);
  await page.getByRole('button', { name: 'Add keys for Mill 4 B 7' }).click();
  await details(page).getByLabel('Key numbers').fill('77');
  await details(page).getByRole('button', { name: 'Add key', exact: true }).click();
  await expect(apartment(page, 'Mill 4 B 7').getByRole('button', { name: 'Key 77: In the office' })).toBeVisible();
  expect(state.sent[0].body.branchId).toBe('loft');
  await apartment(page, 'Harbour 1 A 2').getByRole('button', { name: 'Key 4721-2: With Anna Test' }).click();
  await expect(details(page).getByRole('button', { name: 'Back in the office' })).toBeVisible();
});
