import { test, expect, type Page } from '@playwright/test';
import { setupAdminMocks } from './admin-helpers';
import { rowAction } from './row-menu-helpers';

// Finance → Expenses in the office portal. Each expense counts in the month its payment was made, so the list is by
// payment month. The office approves (and may correct Company/Personal), rejects with a reason, records reimbursements,
// and adds expenses for an employee or for the company. Runs on chromium-desktop and mobile-touch.

const headers = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*', 'Access-Control-Allow-Methods': 'GET,POST,PUT,OPTIONS' };
type Row = Record<string, unknown> & { id: string; paidOn: string; status: string; version: string };

const expense = (id: string, patch: Partial<Row>): Row => ({
  id, employeeId: 'aino', employeeName: 'Aino Korhonen', paidOn: '2026-12-03', amountGross: 12.55, vatRatePercent: 25.5, vatAmount: 2.55, netAmount: 10,
  category: 'Supplies', description: 'Microfibre cloths', kind: 'Company', paidBy: 'Employee', companyId: null, branchId: null,
  receipts: [{ id: 'r1', extension: '.jpg', fileName: 'receipt.jpg' }], status: 'Submitted', reimbursable: true, createdByName: 'Aino Korhonen',
  decisionNote: null, decidedByName: null, decidedUtc: null, reimbursedOn: null,
  history: [{ atUtc: '2026-12-04T08:00:00Z', byName: 'Aino Korhonen', what: 'Submitted' }], createdUtc: '2026-12-04T08:00:00Z', version: `${id}-v1`, ...patch,
});

async function setup(page: Page, options: { fail?: () => boolean } = {}) {
  // Saturday 19 December 2026 in Helsinki: the page opens on December.
  await page.clock.setFixedTime(new Date('2026-12-19T10:00:00Z'));
  await setupAdminMocks(page);
  await page.route(/\/api\/v1\/admin\/employees(\?.*)?$/, route => route.fulfill({ headers, json: [
    { id: 'aino', firstName: 'Aino', lastName: 'Korhonen', email: 'aino@example.fi', role: 'employee', isActive: true },
    { id: 'mika', firstName: 'Mika', lastName: 'Laine', email: 'mika@example.fi', role: 'employee', isActive: true },
  ] }));
  const rows: Row[] = [
    expense('waiting', {}),
    expense('approved', { status: 'Approved', description: 'Parking at Järvenpää', category: 'Parking', amountGross: 6, vatRatePercent: 0, vatAmount: 0, netAmount: 6, paidOn: '2026-12-10' }),
    expense('personal', { status: 'Approved', kind: 'Personal', reimbursable: false, description: 'Own phone bill', category: 'Phone', amountGross: 30, paidOn: '2026-12-01' }),
    expense('october', { paidOn: '2026-10-14', description: 'Mop heads from October', amountGross: 20 }),
  ];
  const calls: { path: string; method: string; body: string }[] = [];
  await page.route(/\/api\/v1\/admin\/expenses(\/.*)?(\?.*)?$/, async route => {
    const request = route.request();
    const url = new URL(request.url());
    if (request.method() === 'OPTIONS') return route.fulfill({ status: 200, headers });
    calls.push({ path: url.pathname, method: request.method(), body: request.postDataBuffer()?.toString('latin1') ?? '' });
    if (request.method() === 'GET') {
      if (options.fail?.()) return route.fulfill({ status: 503, headers, json: { title: 'Unavailable' } });
      const month = url.searchParams.get('month') ?? '';
      const status = url.searchParams.get('status');
      return route.fulfill({ headers, json: rows.filter(r => r.paidOn.startsWith(month) && (!status || r.status === status)) });
    }
    const id = url.pathname.split('/')[5];
    const row = rows.find(r => r.id === id);
    const action = url.pathname.split('/')[6];
    const body = request.method() === 'POST' && action ? JSON.parse(request.postData() ?? '{}') : {};
    if (action === 'approve' && row) Object.assign(row, { status: 'Approved', kind: body.kind, paidBy: body.paidBy, reimbursable: body.kind === 'Company' && body.paidBy === 'Employee',
      decidedByName: 'Office', history: [...(row.history as unknown[]), { atUtc: '2026-12-19T10:00:00Z', byName: 'Office', what: 'Approved' }] });
    if (action === 'reject' && row) Object.assign(row, { status: 'Rejected', decisionNote: body.reason });
    if (action === 'reimbursed' && row) Object.assign(row, { status: 'Reimbursed', reimbursedOn: body.reimbursedOn });
    if (row && action) { row.version = `${row.id}-v${Math.random()}`; return route.fulfill({ headers, json: row }); }
    if (request.method() === 'POST' && !action) {
      // A new expense from the form: added and approved at once.
      const text = request.postDataBuffer()?.toString('latin1') ?? '';
      const field = (name: string) => new RegExp(`name="${name}"\\r\\n\\r\\n([^\\r]*)`).exec(text)?.[1] ?? '';
      const created = expense('new', { status: 'Approved', employeeId: field('EmployeeId') || null, employeeName: field('EmployeeId') ? 'Mika Laine' : null,
        paidOn: field('PaidOn'), amountGross: Number(field('AmountGross')), description: field('Description'), kind: field('Kind'), paidBy: field('PaidBy'),
        reimbursable: false });
      rows.push(created);
      return route.fulfill({ headers, json: created });
    }
    return route.fulfill({ status: 404, headers, json: {} });
  });
  return calls;
}

const table = (page: Page) => page.getByRole('table', { name: /^Expenses paid in/ });
const rowOf = (page: Page, text: string) => table(page).getByRole('row').filter({ hasText: text });

test('the month lists expenses by payment date with their status, and the totals count approved company expenses', async ({ page }) => {
  await setup(page);
  await page.goto('/admin/expenses/');

  await expect(page.getByRole('heading', { name: 'Expenses', level: 1 })).toBeVisible();
  await expect(page.getByRole('table', { name: 'Expenses paid in December 2026' })).toBeVisible();
  await expect(rowOf(page, 'Microfibre cloths')).toContainText('Waiting');
  await expect(rowOf(page, 'Parking at Järvenpää')).toContainText('Approved');
  await expect(rowOf(page, 'Own phone bill')).toContainText('Personal');
  await expect(page.getByText('Mop heads from October')).toHaveCount(0);
  // Company expenses: only the approved parking (net 6 €); the personal phone bill is a record only. Owed back: the parking.
  await expect(page.getByText('Waiting for a decision').locator('..')).toContainText('1');
  await expect(page.getByText('Company expenses (excl. VAT)').locator('..')).toContainText('€6.00');
  await expect(page.getByText('Owed to employees').locator('..')).toContainText('€6.00');

  // A receipt from October is listed under October, the month it was paid.
  await page.getByRole('button', { name: 'Previous month' }).click();
  await page.getByRole('button', { name: 'Previous month' }).click();
  await expect(page.getByRole('table', { name: 'Expenses paid in October 2026' })).toContainText('Mop heads from October');
});

test('Finance in the office menu has Expenses next to the Ledger', async ({ page }, info) => {
  await setup(page);
  await page.goto('/admin/');
  if (info.project.name !== 'chromium-desktop') {
    await page.evaluate(() => document.getElementById('mock-test-style')?.remove());
    await page.getByRole('button', { name: 'Toggle navigation' }).click();
  }
  await page.getByRole('navigation', { name: 'Administration' }).getByRole('link', { name: 'Expenses', exact: true }).click();
  await expect(page).toHaveURL(/\/admin\/expenses\/$/, { timeout: 15000 });
  await expect(page.getByRole('heading', { name: 'Expenses', level: 1 })).toBeVisible();
});

test('the status filter asks only for that status', async ({ page }) => {
  const calls = await setup(page);
  await page.goto('/admin/expenses/');
  await expect(table(page)).toBeVisible();
  // The status filter is a drop-down, like the filters on the other office pages.
  await page.getByRole('textbox', { name: 'Status', exact: true }).click();
  await page.getByRole('option', { name: 'Waiting', exact: true }).click();
  await expect(rowOf(page, 'Parking at Järvenpää')).toHaveCount(0);
  await expect(rowOf(page, 'Microfibre cloths')).toBeVisible();
  expect(calls.some(c => c.method === 'GET' && c.path.endsWith('/admin/expenses'))).toBe(true);
});

test('approving can correct the employee\'s choice from a company expense to a personal one', async ({ page }) => {
  const calls = await setup(page);
  await page.goto('/admin/expenses/');
  await rowAction(page.getByRole('row').filter({ has: page.getByRole('button', { name: 'Actions for Microfibre cloths, €12.55', exact: true }) }), 'Open');
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByRole('radio', { name: 'Company expense' })).toBeChecked();
  await expect(dialog.getByRole('radio', { name: 'The employee (reimburse them)' })).toBeChecked();
  await dialog.getByRole('radio', { name: 'Personal expense' }).check();
  await expect(dialog.getByRole('radio', { name: 'The employee (reimburse them)' })).toHaveCount(0);
  await dialog.getByRole('button', { name: 'Approve', exact: true }).click();

  await expect(dialog.getByText('Approved', { exact: true }).first()).toBeVisible();
  const approve = calls.find(c => c.path.endsWith('/waiting/approve'))!;
  expect(JSON.parse(approve.body)).toMatchObject({ version: 'waiting-v1', kind: 'Personal' });
  await dialog.getByRole('button', { name: 'Close' }).click();
  await expect(rowOf(page, 'Microfibre cloths')).toContainText('Personal');
});

test('rejecting needs a reason, which is sent with the rejection', async ({ page }) => {
  const calls = await setup(page);
  await page.goto('/admin/expenses/');
  await rowAction(page.getByRole('row').filter({ has: page.getByRole('button', { name: 'Actions for Microfibre cloths, €12.55', exact: true }) }), 'Open');
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByRole('button', { name: 'Reject' })).toBeDisabled();
  await dialog.getByLabel('Reason for rejecting').fill('The receipt is not readable');
  await dialog.getByRole('button', { name: 'Reject' }).click();
  await expect(dialog.getByText('Rejected', { exact: true }).first()).toBeVisible();
  expect(JSON.parse(calls.find(c => c.path.endsWith('/waiting/reject'))!.body)).toMatchObject({ reason: 'The receipt is not readable' });
});

test('an approved expense the employee paid is marked reimbursed with the date it was paid back', async ({ page }) => {
  const calls = await setup(page);
  await page.goto('/admin/expenses/');
  await rowAction(page.getByRole('row').filter({ has: page.getByRole('button', { name: 'Actions for Parking at Järvenpää, €6.00', exact: true }) }), 'Open');
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('Reimbursed on').fill('2026-12-15');
  await dialog.getByRole('button', { name: 'Mark reimbursed' }).click();
  await expect(dialog.getByText('Reimbursed', { exact: true }).first()).toBeVisible();
  expect(JSON.parse(calls.find(c => c.path.endsWith('/approved/reimbursed'))!.body)).toMatchObject({ reimbursedOn: '2026-12-15' });
});

test('the office adds a company expense paid in an earlier month, with a receipt, and the list moves to that month', async ({ page }) => {
  const calls = await setup(page);
  await page.goto('/admin/expenses/');
  await page.getByRole('button', { name: 'Add expense' }).click();
  const dialog = page.getByRole('dialog', { name: 'Add expense' });
  // For the company itself there is no Company/Personal choice: it is a company expense the company paid.
  await expect(dialog.getByRole('radio', { name: 'Personal expense' })).toHaveCount(0);
  await dialog.getByLabel('Paid on').fill('2026-11-05');
  await dialog.getByLabel('Amount incl. VAT (EUR)').fill('49,90');
  await dialog.getByLabel('What was it for?').fill('Vacuum cleaner bags');
  await dialog.locator('input[type="file"]').setInputFiles({ name: 'bags.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.7 test') });
  await dialog.getByRole('button', { name: 'Add expense' }).click();

  await expect(page.getByRole('table', { name: 'Expenses paid in November 2026' })).toContainText('Vacuum cleaner bags');
  const sent = calls.find(c => c.method === 'POST' && c.path.endsWith('/admin/expenses'))!.body;
  for (const part of ['name="PaidOn"\r\n\r\n2026-11-05', 'name="AmountGross"\r\n\r\n49.90', 'name="Kind"\r\n\r\nCompany', 'name="PaidBy"\r\n\r\nCompany', 'filename="bags.pdf"'])
    expect(sent).toContain(part);
  expect(sent).not.toContain('name="EmployeeId"');
});

test('an expense added for an employee asks whose cost it is and who paid', async ({ page }) => {
  const calls = await setup(page);
  await page.goto('/admin/expenses/');
  await page.getByRole('button', { name: 'Add expense' }).click();
  const dialog = page.getByRole('dialog', { name: 'Add expense' });
  // The dialog moves focus inside once it has opened; a click before that has its drop-down closed by that move.
  await expect.poll(() => dialog.evaluate(el => el.contains(document.activeElement))).toBe(true);
  await dialog.getByRole('textbox', { name: 'For', exact: true }).click();
  await page.getByRole('option', { name: 'Mika Laine' }).click();
  await dialog.getByRole('radio', { name: 'Company expense' }).check();
  await dialog.getByRole('radio', { name: 'Company card or account' }).check();
  await dialog.getByLabel('Amount incl. VAT (EUR)').fill('15');
  await dialog.getByLabel('What was it for?').fill('Fuel to Tuusula');
  await dialog.getByRole('button', { name: 'Add expense' }).click();
  await expect(rowOf(page, 'Fuel to Tuusula')).toBeVisible();
  const sent = calls.find(c => c.method === 'POST' && c.path.endsWith('/admin/expenses'))!.body;
  for (const part of ['name="EmployeeId"\r\n\r\nmika', 'name="Kind"\r\n\r\nCompany', 'name="PaidBy"\r\n\r\nCompany', 'name="PaidOn"\r\n\r\n2026-12-19'])
    expect(sent).toContain(part);
});

test('expenses that cannot be read offer Retry', async ({ page }) => {
  let failing = true;
  await setup(page, { fail: () => failing });
  await page.goto('/admin/expenses/');
  await expect(page.getByRole('button', { name: 'Retry' })).toBeVisible();
  failing = false;
  await page.getByRole('button', { name: 'Retry' }).click();
  await expect(table(page)).toBeVisible();
});
