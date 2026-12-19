import { test, expect, type Page } from '@playwright/test';
import { setupAdminMocks } from './admin-helpers';
import { chooseEmployeeSection } from './employee-section';

// My shifts → Expenses: an employee adds an expense with a receipt, says whose cost it is and who paid, and follows its
// status. The payment date can be in an earlier month. Runs on chromium-desktop and mobile-touch.

const headers = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Methods': 'GET,POST,DELETE,OPTIONS', 'Access-Control-Allow-Headers': 'Content-Type,Authorization' };
type Row = Record<string, unknown> & { id: string; status: string; version: string; description: string };
const row = (id: string, patch: Partial<Row>): Row => ({
  id, employeeId: 'employee-a', employeeName: 'Test Staff', paidOn: '2026-11-20', amountGross: 12.55, vatRatePercent: 25.5, vatAmount: 2.55, netAmount: 10,
  category: 'Supplies', description: 'Microfibre cloths', kind: 'Company', paidBy: 'Employee', companyId: null, branchId: null, receipts: [],
  status: 'Submitted', reimbursable: true, createdByName: 'Test Staff', decisionNote: null, decidedByName: null, decidedUtc: null, reimbursedOn: null,
  history: [{ atUtc: '2026-11-21T08:00:00Z', byName: 'Test Staff', what: 'Submitted' }], createdUtc: '2026-11-21T08:00:00Z', version: `${id}-v1`, ...patch,
});

async function setup(page: Page, options: { failFirstLoad?: boolean } = {}) {
  await page.clock.setFixedTime(new Date('2026-12-19T10:00:00Z'));
  await setupAdminMocks(page);
  await page.addInitScript(() => { (window as any).__MOCK_ROLES__ = ['employee']; });
  await page.route(/\/api\/v1\/me$/, route => route.fulfill({ headers, json: { realm: 'readysetsiivous', roles: [JSON.stringify({ roles: ['employee'] })],
    employee: { id: 'employee-a', firstName: 'Test', lastName: 'Staff', role: 'employee', isActive: true } } }));
  await page.route(/\/api\/v1\/me\/partner-offers(?:\?.*)?$/, route => route.fulfill({ headers, json: [] }));
  await page.route(/\/api\/v1\/me\/work-preferences$/, route => route.fulfill({ headers, json: { autoAcceptWork: false } }));
  await page.route(/\/api\/v1\/me\/shifts(?:\/calendar)?(?:\?.*)?$/, route => route.fulfill({ headers,
    json: route.request().url().includes('/calendar') ? { occurrences: [], timeZoneId: 'Europe/Helsinki', fromLocalDate: '2026-12-19', toLocalDate: '2026-12-20' } : [] }));
  const rows: Row[] = [
    row('waiting', {}),
    row('rejected', { status: 'Rejected', description: 'Coffee for the team', decisionNote: 'Not a work cost', amountGross: 8, reimbursable: false }),
    row('corrected', { status: 'Approved', description: 'Phone charger', kind: 'Personal', reimbursable: false,
      history: [{ atUtc: '2026-11-21T08:00:00Z', byName: 'Test Staff', what: 'Submitted' }, { atUtc: '2026-11-22T08:00:00Z', byName: 'Office', what: 'Changed from a company expense paid by the employee to a personal expense' }] }),
    row('paid-back', { status: 'Reimbursed', description: 'Parking at Järvenpää', reimbursedOn: '2026-12-05', amountGross: 6 }),
  ];
  const calls: { method: string; url: string; body: string }[] = [];
  let loads = 0;
  await page.route(/\/api\/v1\/me\/expenses(\/[^?]*)?(\?.*)?$/, route => {
    const request = route.request();
    if (request.method() === 'OPTIONS') return route.fulfill({ status: 200, headers });
    calls.push({ method: request.method(), url: request.url(), body: request.postDataBuffer()?.toString('latin1') ?? '' });
    if (request.method() === 'GET') {
      loads++;
      if (options.failFirstLoad && loads === 1) return route.fulfill({ status: 503, headers, json: { title: 'Unavailable' } });
      return route.fulfill({ headers, json: rows });
    }
    if (request.method() === 'DELETE') {
      const id = new URL(request.url()).pathname.split('/').pop()!;
      rows.splice(rows.findIndex(r => r.id === id), 1);
      return route.fulfill({ status: 204, headers });
    }
    const text = request.postDataBuffer()?.toString('latin1') ?? '';
    const field = (name: string) => new RegExp(`name="${name}"\\r\\n\\r\\n([^\\r]*)`).exec(text)?.[1] ?? '';
    const created = row('new', { paidOn: field('PaidOn'), description: field('Description'), amountGross: Number(field('AmountGross')), kind: field('Kind'), paidBy: field('PaidBy') });
    rows.unshift(created);
    return route.fulfill({ headers, json: created });
  });
  return calls;
}

const list = (page: Page) => page.getByRole('list', { name: 'My expenses' });

test('an employee adds a company expense they paid in an earlier month, with a receipt, and sees it waiting', async ({ page }) => {
  const calls = await setup(page);
  await page.goto('/me/shifts/');
  await chooseEmployeeSection(page, 'Expenses');
  const form = page.getByRole('region', { name: 'Add an expense' });
  // Every field stays inside the card: no input reaches past its right edge, and the page does not scroll sideways.
  const card = (await form.boundingBox())!;
  for (const field of await form.locator('input:not([type=radio]), select, textarea, button').all()) {
    const box = (await field.boundingBox())!;
    expect(box.x + box.width).toBeLessThanOrEqual(card.x + card.width - 8);
  }
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await form.getByLabel('Paid on').fill('2026-11-28');
  await form.getByLabel('Amount incl. VAT (EUR)').fill('24,90');
  await form.getByLabel('Category').selectOption('Travel');
  await form.getByLabel('What was it for?').fill('Fuel to Tuusula');
  await expect(form.getByRole('radio', { name: 'Company expense' })).toBeChecked();
  await expect(form.getByRole('radio', { name: 'I paid it myself (pay me back)' })).toBeChecked();
  await form.getByLabel('Receipt').setInputFiles({ name: 'fuel.jpg', mimeType: 'image/jpeg', buffer: Buffer.from([0xff, 0xd8, 0xff, 0xe0]) });
  await form.getByRole('button', { name: 'Send expense' }).click();

  await expect(page.getByRole('status').filter({ hasText: 'Expense sent. The office will review it.' })).toBeVisible();
  await expect(list(page).getByRole('listitem').filter({ hasText: 'Fuel to Tuusula' })).toContainText('Waiting');
  await expect(list(page).getByRole('listitem').filter({ hasText: 'Fuel to Tuusula' })).toContainText('paid 28 Nov 2026');
  const sent = calls.find(c => c.method === 'POST')!.body;
  for (const part of ['name="PaidOn"\r\n\r\n2026-11-28', 'name="AmountGross"\r\n\r\n24.90', 'name="Category"\r\n\r\nTravel', 'name="Kind"\r\n\r\nCompany',
    'name="PaidBy"\r\n\r\nEmployee', 'filename="fuel.jpg"']) expect(sent).toContain(part);
  // The form is ready for the next receipt.
  await expect(form.getByLabel('What was it for?')).toHaveValue('');
});

test('a personal expense does not ask who paid, and an expense without a receipt is not sent', async ({ page }) => {
  const calls = await setup(page);
  await page.goto('/me/shifts/');
  await chooseEmployeeSection(page, 'Expenses');
  const form = page.getByRole('region', { name: 'Add an expense' });
  await form.getByRole('radio', { name: 'Personal expense' }).check();
  await expect(form.getByRole('radio', { name: 'I paid it myself (pay me back)' })).toHaveCount(0);
  await form.getByLabel('Amount incl. VAT (EUR)').fill('9.90');
  await form.getByLabel('What was it for?').fill('Work shoes');
  await form.getByRole('button', { name: 'Send expense' }).click();
  await expect(form.getByRole('alert')).toHaveText('Attach a photo or PDF of the receipt.');
  expect(calls.some(c => c.method === 'POST')).toBe(false);
});

test('the list shows each decision: the office note, a correction to personal, and the date it was paid back', async ({ page }) => {
  await setup(page);
  await page.goto('/me/shifts/?section=expenses');
  // A notification opens this section directly.
  await expect(page.getByRole('region', { name: 'Add an expense' })).toBeVisible();
  const item = (text: string) => list(page).getByRole('listitem').filter({ hasText: text });
  await expect(item('Coffee for the team')).toContainText('Rejected');
  await expect(item('Coffee for the team')).toContainText('Note from the office: Not a work cost');
  await expect(item('Phone charger')).toContainText('Personal expense');
  await expect(item('Phone charger')).toContainText('Changed from a company expense paid by the employee to a personal expense by the office.');
  await expect(item('Parking at Järvenpää')).toContainText('Paid back on 5 Dec 2026.');
  // Only a waiting expense can be withdrawn.
  await expect(item('Coffee for the team').getByRole('button', { name: /^Withdraw/ })).toHaveCount(0);
});

test('a waiting expense can be withdrawn', async ({ page }) => {
  const calls = await setup(page);
  await page.goto('/me/shifts/?section=expenses');
  await list(page).getByRole('button', { name: 'Withdraw Microfibre cloths' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Expense withdrawn.' })).toBeVisible();
  await expect(list(page).getByRole('listitem').filter({ hasText: 'Microfibre cloths' })).toHaveCount(0);
  expect(calls.find(c => c.method === 'DELETE')!.url).toMatch(/\/me\/expenses\/waiting\?version=waiting-v1$/);
});

test('expenses that cannot be loaded offer Try again', async ({ page }) => {
  await setup(page, { failFirstLoad: true });
  await page.goto('/me/shifts/?section=expenses');
  await page.getByRole('button', { name: 'Try again' }).click();
  await expect(list(page).getByRole('listitem').filter({ hasText: 'Microfibre cloths' })).toBeVisible();
});
