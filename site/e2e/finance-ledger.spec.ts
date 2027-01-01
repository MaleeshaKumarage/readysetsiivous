import { test, expect, type Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { setupAdminMocks } from './admin-helpers';

// Finance → Ledger in the office portal: income per company and location, pay per person, and the links between them.
// Runs on chromium-desktop and mobile-touch.

const headers = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*', 'Access-Control-Allow-Methods': 'GET,OPTIONS' };
const worker = (employeeId: string, name: string, paidHours: number, rate: number | null) =>
  ({ employeeId, name, paidHours, rate, payNet: rate === null ? null : paidHours * rate, payVat: rate === null ? null : paidHours * rate * 0.25 });
const visit = (day: number, startHour: number, hoursLong: number, incomeNet: number | null, workers: ReturnType<typeof worker>[], inMonthlyFee = false) => ({
  shiftId: 'shift-main', shiftName: 'Main', scheduledHours: hoursLong, completed: true, inMonthlyFee, incomeNet, workers,
  startUtc: new Date(Date.UTC(2026, 10, day, startHour - 2)).toISOString(), endUtc: new Date(Date.UTC(2026, 10, day, startHour - 2 + hoursLong)).toISOString() });

const A1 = { branchId: 'a1', name: 'Location A1', incomeNet: 160, payNet: 33, payVat: 8.25, profitNet: 127, completedVisits: 2, openVisits: 1, missingRates: 1,
  incomeLines: [{ shiftId: 'shift-main', shiftName: 'Main', pricingMode: 'PerOccurrence', description: '', netAmount: 160, occurrences: 2 }],
  visits: [visit(2, 8, 2, 80, [worker('aino', 'Aino Korhonen', 2, 16.5)]), visit(21, 8, 2, 80, [worker('lea', 'Lea Mäki', 2, null)])] };
const A2 = { branchId: 'a2', name: 'Location A2', incomeNet: 20, payNet: 22.5, payVat: 5.63, profitNet: -2.5, completedVisits: 1, openVisits: 0, missingRates: 0,
  incomeLines: [{ shiftId: 'shift-a2', shiftName: 'Evening', pricingMode: 'PerOccurrence', description: '', netAmount: 20, occurrences: 1 }],
  visits: [visit(3, 17, 1.5, 20, [worker('mika', 'Mika Laine', 1.5, 15)])] };
const A3 = { branchId: 'a3', name: 'Location A3', incomeNet: 150, payNet: 68, payVat: 17, profitNet: 82, completedVisits: 2, openVisits: 0, missingRates: 0,
  incomeLines: [{ shiftId: 'shift-a3', shiftName: 'Monthly', pricingMode: 'Monthly', description: '150.00 EUR × 2/2 completed visits', netAmount: 150, occurrences: 2 }],
  visits: [visit(11, 6, 2, null, [worker('sara', 'Sara Niemi', 2, 17)], true), visit(25, 6, 2, null, [worker('sara', 'Sara Niemi', 2, 17)], true)] };
const B1 = { branchId: 'b1', name: 'Location B1', incomeNet: 100, payNet: 37.5, payVat: 9.38, profitNet: 62.5, completedVisits: 1, openVisits: 0, missingRates: 0,
  incomeLines: [{ shiftId: 'shift-b1', shiftName: 'Weekly', pricingMode: 'PerOccurrence', description: '', netAmount: 100, occurrences: 1 }],
  visits: [visit(7, 9, 2.5, 100, [worker('aino', 'Aino Korhonen', 1.25, 16.5), worker('juho', 'Juho Virtanen', 1.25, 15)])] };

const line = (companyId: string, companyName: string, branch: { branchId: string; name: string }, v: ReturnType<typeof visit>, w: ReturnType<typeof worker>) =>
  ({ companyId, companyName, branchId: branch.branchId, branchName: branch.name, shiftId: v.shiftId, shiftName: v.shiftName, startUtc: v.startUtc, endUtc: v.endUtc,
    paidHours: w.paidHours, rate: w.rate, payNet: w.payNet, payVat: w.payVat });
const person = (employeeId: string, name: string, currentRate: number | null, lines: ReturnType<typeof line>[]) => {
  const pay = lines.reduce((t, l) => t + (l.payNet ?? 0), 0), vat = lines.reduce((t, l) => t + (l.payVat ?? 0), 0);
  return { employeeId, name, currentRate, shifts: lines.length, hours: lines.reduce((t, l) => t + l.paidHours, 0), payNet: pay, payVat: vat, toPay: pay + vat,
    missingRates: lines.filter(l => l.rate === null).length, lines };
};

const LEDGER = {
  month: '2026-11', payVatRatePercent: 25, incomeNet: 430, payNet: 161, payVat: 40.26, toPay: 201.26, profitNet: 269,
  companies: [
    { companyId: 'ca', name: 'Company A Oy', incomeNet: 330, payNet: 123.5, payVat: 30.88, profitNet: 206.5, missingRates: 1, branches: [A1, A2, A3] },
    { companyId: 'cb', name: 'Company B Oy', incomeNet: 100, payNet: 37.5, payVat: 9.38, profitNet: 62.5, missingRates: 0, branches: [B1] },
  ],
  people: [
    person('aino', 'Aino Korhonen', 16.5, [line('ca', 'Company A Oy', A1, A1.visits[0], A1.visits[0].workers[0]), line('cb', 'Company B Oy', B1, B1.visits[0], B1.visits[0].workers[0])]),
    person('lea', 'Lea Mäki', null, [line('ca', 'Company A Oy', A1, A1.visits[1], A1.visits[1].workers[0])]),
    person('sara', 'Sara Niemi', 17, A3.visits.map(v => line('ca', 'Company A Oy', A3, v, v.workers[0]))),
  ],
  warnings: [{ kind: 'missing-rate', message: 'Lea Mäki has no pay rate for 1 shift. Set it on their profile.', employeeId: 'lea' }],
};

const panel = (page: Page, name: string) => page.getByRole('region', { name });

async function setup(page: Page, options: { fail?: () => boolean; empty?: boolean; ledger?: unknown } = {}) {
  await setupAdminMocks(page);
  const months: string[] = [];
  await page.route(/\/api\/v1\/admin\/finance\/ledger(\?.*)?$/, route => {
    const month = new URL(route.request().url()).searchParams.get('month') ?? '';
    months.push(month);
    if (options.fail?.()) return route.fulfill({ status: 503, headers, json: { title: 'Unavailable' } });
    const empty = options.empty || month !== '2026-11';
    return route.fulfill({ headers, json: empty ? { ...LEDGER, month, incomeNet: 0, payNet: 0, payVat: 0, toPay: 0, profitNet: 0, companies: [], people: [], warnings: [] } : options.ledger ?? LEDGER });
  });
  return months;
}

test('the Finance menu opens the ledger: profit and loss by company and location, pay by person, and a missing rate warning', async ({ page }, info) => {
  await setup(page);
  await page.goto('/admin/');
  if (info.project.name !== 'chromium-desktop') {
    await page.evaluate(() => document.getElementById('mock-test-style')?.remove());
    await page.getByRole('button', { name: 'Toggle navigation' }).click();
  }
  await page.getByRole('navigation', { name: 'Administration' }).getByRole('link', { name: 'Ledger', exact: true }).click();
  await expect(page).toHaveURL(/\/admin\/finance\//, { timeout: 15000 });
  // Income comes from work-order prices, not issued invoices, so the page says invoice discounts are not counted yet.
  await expect(page.getByText(/invoice discounts not included yet/)).toBeVisible();
  await page.goto('/admin/finance/?month=2026-11');
  await expect(page.getByRole('heading', { name: 'Finance ledger', level: 1 })).toBeVisible();
  await expect(page.getByText('November 2026', { exact: true })).toBeVisible();
  await expect(page.getByText('€430.00', { exact: true }).first()).toBeVisible();
  await expect(page.getByText('€269.00', { exact: true }).first()).toBeVisible();
  await expect(page.getByRole('alert', { name: 'Pay rate missing' })).toContainText('1 work order has no pay rate');

  const pl = page.getByRole('table', { name: 'Profit and loss by customer and branch' });
  await expect(pl.getByRole('row')).toHaveCount(8);
  await expect(pl.getByRole('row').filter({ hasText: 'Location A2' })).toContainText('Loss');
  await expect(pl.getByRole('row').filter({ hasText: 'Location A2' })).toContainText('−€2.50');
  await expect(pl.getByRole('row').filter({ hasText: 'All customers' })).toContainText('€430.00');

  const pay = page.getByRole('table', { name: 'Pay by person' });
  await expect(pay.getByRole('row').filter({ hasText: 'Lea Mäki' })).toContainText('Not set');
  await expect(pay.getByRole('row').filter({ hasText: 'Lea Mäki' })).toContainText('No rate');
  await expect(pay.getByRole('row').filter({ hasText: 'Aino Korhonen' })).toContainText('Location A1, Location B1');
});

test('a company opens location by location with every completed shift, and a cleaner opens their pay', async ({ page }) => {
  await setup(page);
  await page.goto('/admin/finance/?month=2026-11');
  await page.getByRole('table', { name: 'Profit and loss by customer and branch' }).getByRole('button', { name: 'Company A Oy' }).click();
  await expect(page).toHaveURL(/month=2026-11&company=ca$/);
  await expect(page.getByRole('heading', { name: 'Company A Oy', level: 1 })).toBeVisible();

  const a1 = panel(page, 'Location A1');
  await expect(a1).toContainText('1 still scheduled or not completed');
  const shifts = a1.getByRole('table', { name: 'Work orders at Location A1' });
  await expect(shifts.getByRole('row').filter({ hasText: 'Mon 2 Nov' })).toContainText('08:00–10:00');
  await expect(shifts.getByRole('row').filter({ hasText: 'Mon 2 Nov' })).toContainText('€80.00');
  await expect(shifts.getByRole('row').filter({ hasText: 'Mon 2 Nov' })).toContainText('€47.00');
  await expect(shifts.getByRole('row').filter({ hasText: 'Sat 21 Nov' })).toContainText('No rate');

  const a3 = panel(page, 'Location A3');
  await expect(a3).toContainText('150.00 EUR × 2/2 completed visits');
  await expect(a3.getByRole('row').filter({ hasText: 'Wed 11 Nov' })).toContainText('In monthly fee');
  await expect(panel(page, 'Location A2')).toContainText('Loss');

  await a3.getByRole('button', { name: 'Sara Niemi' }).first().click();
  await expect(page).toHaveURL(/month=2026-11&person=sara$/);
  await expect(page.getByRole('heading', { name: 'Sara Niemi', level: 1 })).toBeVisible();
  await page.goBack();
  await expect(page.getByRole('heading', { name: 'Company A Oy', level: 1 })).toBeVisible();
});

test('a location opens on its own, can show all locations again, and the breadcrumb returns to the month', async ({ page }) => {
  await setup(page);
  await page.goto('/admin/finance/?month=2026-11');
  await page.getByRole('table', { name: 'Profit and loss by customer and branch' }).getByRole('button', { name: 'Location B1' }).click();
  await expect(page).toHaveURL(/company=cb&branch=b1$/);
  await expect(page.getByRole('heading', { name: 'Location B1', level: 1 })).toBeVisible();
  const row = panel(page, 'Location B1').getByRole('row').filter({ hasText: 'Sat 7 Nov' });
  await expect(row).toContainText('Aino Korhonen (1.25 h)');
  await expect(row).toContainText('Juho Virtanen (1.25 h)');
  await page.getByRole('button', { name: 'Show all 1 locations' }).click();
  await expect(page.getByRole('heading', { name: 'Company B Oy', level: 1 })).toBeVisible();
  await page.getByLabel('Breadcrumb').getByRole('button', { name: 'Finance · November 2026' }).click();
  await expect(page.getByRole('heading', { name: 'Finance ledger', level: 1 })).toBeVisible();
});

test('a person shows where they worked and every shift with rate, VAT and the amount to pay', async ({ page }) => {
  await setup(page);
  await page.goto('/admin/finance/?month=2026-11');
  await page.getByRole('table', { name: 'Pay by person' }).getByRole('button', { name: 'Aino Korhonen' }).click();
  await expect(page.getByRole('heading', { name: 'Aino Korhonen', level: 1 })).toBeVisible();
  await expect(page.getByText('€16.50/h', { exact: true }).first()).toBeVisible();
  const shifts = page.getByRole('table', { name: 'Work orders by Aino Korhonen' });
  await expect(shifts.getByRole('row').filter({ hasText: 'Mon 2 Nov' })).toContainText('€41.25');
  await expect(shifts.getByRole('row').filter({ hasText: 'Sat 7 Nov' })).toContainText('1.25 h');
  await page.getByRole('button', { name: /Location B1/ }).first().click();
  await expect(page).toHaveURL(/company=cb&branch=b1$/);
  await expect(page.getByRole('heading', { name: 'Location B1', level: 1 })).toBeVisible();
});

// Expenses count in the month they were paid: company expenses come off profit, and an expense an employee paid themselves is
// owed back to them inside To pay, even for someone with no shifts that month.
const WITH_EXPENSES = (() => {
  const juho = { employeeId: 'juho', name: 'Juho Virtanen', currentRate: 15, shifts: 0, hours: 0, payNet: 0, payVat: 0, toPay: 24.9, missingRates: 0, lines: [], reimbursementsGross: 24.9 };
  const aino = { ...LEDGER.people[0], toPay: LEDGER.people[0].toPay + 6, reimbursementsGross: 6 };
  return {
    ...LEDGER, toPay: LEDGER.toPay + 30.9, expensesNet: 46, profitAfterExpensesNet: 223, reimbursementsGross: 30.9,
    people: [aino, juho, ...LEDGER.people.slice(1)],
    expenses: [
      { id: 'e1', paidOn: '2026-11-04', employeeId: null, employeeName: null, category: 'Supplies', description: 'Vacuum cleaner bags', paidBy: 'Customer',
        amountGross: 25.1, vatAmount: 5.1, netAmount: 20, companyId: null, branchId: null, reimbursable: false, status: 'Approved', reimbursedOn: null },
      { id: 'e2', paidOn: '2026-11-12', employeeId: 'juho', employeeName: 'Juho Virtanen', category: 'Travel', description: 'Fuel to Tuusula', paidBy: 'Employee',
        amountGross: 24.9, vatAmount: 4.9, netAmount: 20, companyId: null, branchId: null, reimbursable: true, status: 'Approved', reimbursedOn: null },
      { id: 'e3', paidOn: '2026-11-20', employeeId: 'aino', employeeName: 'Aino Korhonen', category: 'Parking', description: 'Parking at Location A1', paidBy: 'Employee',
        amountGross: 6, vatAmount: 0, netAmount: 6, companyId: 'ca', branchId: 'a1', reimbursable: true, status: 'Reimbursed', reimbursedOn: '2026-12-01' },
    ],
  };
})();

test('company expenses paid in the month come off profit, and reimbursements are inside To pay', async ({ page }) => {
  await setup(page, { ledger: WITH_EXPENSES });
  await page.goto('/admin/finance/?month=2026-11');
  const stat = (label: string) => page.locator('.fin-stat', { has: page.getByText(label, { exact: true }) });
  await expect(stat('Expenses')).toContainText('€46.00');
  await expect(stat('Profit after expenses')).toContainText('€223.00');
  await expect(page.getByText(/incl\. €30\.90 reimbursements/)).toBeVisible();

  const expenses = page.getByRole('table', { name: 'Expenses paid this month' });
  await expect(expenses.getByRole('row').filter({ hasText: 'Vacuum cleaner bags' })).toContainText('Customer');
  await expect(expenses.getByRole('row').filter({ hasText: 'Fuel to Tuusula' })).toContainText('Juho Virtanen (to reimburse)');
  await expect(expenses.getByRole('row').filter({ hasText: 'Parking at Location A1' })).toContainText('Aino Korhonen (reimbursed)');
  await expect(expenses.getByRole('row').filter({ hasText: 'All expenses' })).toContainText('€46.00');

  // Juho worked no shifts this month: his row shows what he is owed, not a missing rate.
  const pay = page.getByRole('table', { name: 'Pay by person' });
  const juho = pay.getByRole('row').filter({ hasText: 'Juho Virtanen' });
  await expect(juho).toContainText('incl. €24.90 reimbursements');
  await expect(juho).not.toContainText('No rate');
  await expect(juho).toContainText('€24.90');

  await pay.getByRole('button', { name: 'Aino Korhonen' }).click();
  await expect(page.getByRole('table', { name: 'Work orders by Aino Korhonen' }).getByRole('row').filter({ hasText: 'Reimbursements' })).toContainText('€6.00');
});

test('the month switcher reads the chosen month, and a month without work says so', async ({ page }) => {
  const months = await setup(page);
  await page.goto('/admin/finance/?month=2026-11');
  await expect(page.getByRole('heading', { name: 'Finance ledger', level: 1 })).toBeVisible();
  await page.getByRole('button', { name: 'Previous month' }).click();
  await expect(page).toHaveURL(/month=2026-10$/);
  await expect(page.getByText('October 2026', { exact: true })).toBeVisible();
  await expect(page.getByText('No completed work in this month.')).toBeVisible();
  expect(months).toContain('2026-10');
});

test('a ledger that cannot be read offers Retry', async ({ page }) => {
  let down = true;
  await setup(page, { fail: () => down });
  await page.goto('/admin/finance/?month=2026-11');
  await expect(page.getByRole('alert').filter({ hasText: 'The ledger could not be loaded.' })).toBeVisible();
  down = false;
  await page.getByRole('button', { name: 'Retry' }).click();
  await expect(page.getByRole('table', { name: 'Profit and loss by customer and branch' })).toBeVisible();
});

for (const [name, url, heading] of [['month', '/admin/finance/?month=2026-11', 'Finance ledger'], ['company', '/admin/finance/?month=2026-11&company=ca', 'Company A Oy'], ['person', '/admin/finance/?month=2026-11&person=aino', 'Aino Korhonen']] as const)
  test(`the ${name} view has no WCAG 2.2 A/AA violations`, async ({ page }) => {
    // Without motion: text measured halfway through the page's fade-in is paler than it really is.
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await setup(page);
    await page.goto(url);
    await expect(page.getByRole('heading', { name: heading, level: 1 })).toBeVisible();
    await expect(page.getByRole('table').first()).toBeVisible();
    const results = await new AxeBuilder({ page }).include('main').withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']).analyze();
    expect(results.violations.flatMap(v => v.nodes.map(n => `${v.id}: ${n.target.join(" ")} — ${(n.failureSummary ?? "").split("\n").slice(1).join(" ")}`))).toEqual([]);
  });

// PDF statements: each view exports exactly what it shows, as the file the server names.
async function setupPdf(page: Page, options: { fail?: boolean } = {}) {
  const asked: Record<string, string>[] = [];
  await page.route(/\/api\/v1\/admin\/finance\/ledger\/pdf\?/, route => {
    if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers });
    const query = Object.fromEntries(new URL(route.request().url()).searchParams);
    asked.push(query);
    if (options.fail) return route.fulfill({ status: 500, headers, json: { title: 'Failed' } });
    const name = query.personId ? `finance-${query.month}-person-${query.personId}.pdf` : query.branchId ? `finance-${query.month}-${query.companyId}-${query.branchId}.pdf`
      : query.companyId ? `finance-${query.month}-${query.companyId}.pdf` : `finance-${query.month}.pdf`;
    return route.fulfill({ headers: { ...headers, 'Access-Control-Expose-Headers': 'Content-Disposition', 'Content-Type': 'application/pdf',
      'Content-Disposition': `attachment; filename=${name}; filename*=UTF-8''${name}` }, body: Buffer.from('%PDF-1.7\n%%EOF\n') });
  });
  return asked;
}

async function exportPdf(page: Page, label: string) {
  const button = page.getByRole('button', { name: label });
  await expect(button).toBeEnabled({ timeout: 15000 });
  const download = page.waitForEvent('download');
  await button.click();
  return (await download).suggestedFilename();
}

test('each ledger view exports its own PDF statement: the month, a company, a location and a person', async ({ page }) => {
  await setup(page);
  const asked = await setupPdf(page);

  await page.goto('/admin/finance/?month=2026-11');
  await expect(page.getByRole('heading', { name: 'Finance ledger', level: 1 })).toBeVisible({ timeout: 15000 });
  expect(await exportPdf(page, 'Export PDF of the November 2026 ledger')).toBe('finance-2026-11.pdf');

  await page.goto('/admin/finance/?month=2026-11&company=ca');
  await expect(page.getByRole('heading', { name: 'Company A Oy', level: 1 })).toBeVisible({ timeout: 15000 });
  expect(await exportPdf(page, 'Export PDF of Company A Oy')).toBe('finance-2026-11-ca.pdf');

  await page.goto('/admin/finance/?month=2026-11&company=ca&branch=a2');
  await expect(page.getByRole('heading', { name: 'Location A2', level: 1 })).toBeVisible({ timeout: 15000 });
  expect(await exportPdf(page, 'Export PDF of Location A2')).toBe('finance-2026-11-ca-a2.pdf');

  await page.goto('/admin/finance/?month=2026-11&person=sara');
  await expect(page.getByRole('heading', { name: 'Sara Niemi', level: 1 })).toBeVisible({ timeout: 15000 });
  expect(await exportPdf(page, "Export PDF of Sara Niemi's pay statement")).toBe('finance-2026-11-person-sara.pdf');

  expect(asked).toEqual([{ month: '2026-11' }, { month: '2026-11', companyId: 'ca' }, { month: '2026-11', companyId: 'ca', branchId: 'a2' }, { month: '2026-11', personId: 'sara' }]);
  await expect(page.getByRole('alert').filter({ hasText: 'The PDF could not be made' })).toHaveCount(0);
});

test('the PDF follows the month switcher, and a failed export says so without leaving the page', async ({ page }) => {
  await setup(page);
  const asked = await setupPdf(page, { fail: true });
  await page.goto('/admin/finance/?month=2026-11');
  await expect(page.getByRole('heading', { name: 'Finance ledger', level: 1 })).toBeVisible({ timeout: 15000 });
  await page.getByRole('button', { name: 'Previous month' }).click();
  await expect(page.getByText('October 2026', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Export PDF of the October 2026 ledger' }).click();
  await expect(page.getByRole('alert').filter({ hasText: 'The PDF could not be made. Try again.' })).toBeVisible();
  expect(asked).toEqual([{ month: '2026-10' }]);
  await expect(page.getByRole('heading', { name: 'Finance ledger', level: 1 })).toBeVisible();
});

test('a link to a company the month does not have offers no PDF', async ({ page }) => {
  await setup(page);
  const asked = await setupPdf(page);
  await page.goto('/admin/finance/?month=2026-11&company=gone');
  await expect(page.getByText('€430.00', { exact: true }).first()).toBeVisible({ timeout: 15000 });
  await expect(page.getByRole('button', { name: /^Export PDF/ })).toBeDisabled();
  expect(asked).toEqual([]);
});

// The employee's own copy of their month: no customer names, downloaded or emailed to the address on their profile.
async function setupWorkSummary(page: Page, options: { sendError?: string } = {}) {
  const asked: { method: string; path: string; month: string | null }[] = [];
  await page.route(/\/api\/v1\/admin\/finance\/people\/[^/]+\/work-summary\/(pdf|send)\?/, route => {
    const method = route.request().method();
    if (method === 'OPTIONS') return route.fulfill({ status: 204, headers: { ...headers, 'Access-Control-Allow-Methods': 'GET,POST,OPTIONS' } });
    const url = new URL(route.request().url());
    asked.push({ method, path: url.pathname, month: url.searchParams.get('month') });
    if (url.pathname.endsWith('/send')) {
      return options.sendError
        ? route.fulfill({ status: 409, headers, json: { title: options.sendError, status: 409 } })
        : route.fulfill({ headers, json: { sentTo: 'sara@example.test', fileName: 'work-summary-2026-11-sara-niemi.pdf' } });
    }
    return route.fulfill({ headers: { ...headers, 'Access-Control-Expose-Headers': 'Content-Disposition', 'Content-Type': 'application/pdf',
      'Content-Disposition': 'attachment; filename=work-summary-2026-11-sara-niemi.pdf' }, body: Buffer.from('%PDF-1.7\n%%EOF\n') });
  });
  return asked;
}

async function openEmployeeCopy(page: Page) {
  await page.goto('/admin/finance/?month=2026-11&person=sara');
  await expect(page.getByRole('heading', { name: 'Sara Niemi', level: 1 })).toBeVisible({ timeout: 15000 });
  await page.getByRole('button', { name: 'Employee copy' }).click();
  await expect(page.getByText('For Sara Niemi, without customer names')).toBeVisible();
}

test('a person offers an employee copy of their work orders as a PDF to download', async ({ page }) => {
  await setup(page);
  const asked = await setupWorkSummary(page);
  await openEmployeeCopy(page);

  const download = page.waitForEvent('download');
  await page.getByRole('menuitem', { name: 'Download PDF' }).click();
  expect((await download).suggestedFilename()).toBe('work-summary-2026-11-sara-niemi.pdf');
  expect(asked).toEqual([{ method: 'GET', path: '/api/v1/admin/finance/people/sara/work-summary/pdf', month: '2026-11' }]);
  await expect(page.getByRole('alert').filter({ hasText: 'The PDF could not be made' })).toHaveCount(0);
});

test('the employee copy is emailed to the employee only after the office confirms', async ({ page }) => {
  await setup(page);
  const asked = await setupWorkSummary(page);
  await openEmployeeCopy(page);

  await page.getByRole('menuitem', { name: 'Email to Sara' }).click();
  const dialog = page.getByRole('dialog', { name: 'Email the work summary?' });
  await expect(dialog).toContainText("Sara Niemi's work summary for November 2026 goes to the email on their profile");
  await expect(dialog).toContainText('without customer names');
  expect(asked).toEqual([]);

  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await expect(dialog).toBeHidden();
  expect(asked).toEqual([]);

  await page.getByRole('button', { name: 'Employee copy' }).click();
  await page.getByRole('menuitem', { name: 'Email to Sara' }).click();
  await page.getByRole('dialog', { name: 'Email the work summary?' }).getByRole('button', { name: 'Send email' }).click();
  await expect(page.getByText("Sara Niemi's work summary for November 2026 was sent to sara@example.test.")).toBeVisible();
  await expect(page.getByRole('dialog', { name: 'Email the work summary?' })).toBeHidden();
  expect(asked).toEqual([{ method: 'POST', path: '/api/v1/admin/finance/people/sara/work-summary/send', month: '2026-11' }]);
});

test('an employee copy that cannot be emailed says why and keeps the dialog open', async ({ page }) => {
  await setup(page);
  await setupWorkSummary(page, { sendError: 'Sara Niemi has no valid email on their profile. Add one, then send again.' });
  await openEmployeeCopy(page);

  await page.getByRole('menuitem', { name: 'Email to Sara' }).click();
  const dialog = page.getByRole('dialog', { name: 'Email the work summary?' });
  await dialog.getByRole('button', { name: 'Send email' }).click();
  await expect(page.getByText('Sara Niemi has no valid email on their profile. Add one, then send again.')).toBeVisible();
  await expect(dialog).toBeVisible();
});

test('only a person view offers an employee copy', async ({ page }) => {
  await setup(page);
  await page.goto('/admin/finance/?month=2026-11&company=ca');
  await expect(page.getByRole('heading', { name: 'Company A Oy', level: 1 })).toBeVisible({ timeout: 15000 });
  await expect(page.getByRole('button', { name: 'Employee copy' })).toHaveCount(0);
});

// Key pickups and handovers sit in the person's work list by date, with the key numbers, and add nothing to pay.
const keyJob = (requestId: string, kind: string, date: string, keys: string[], keysNotMoved: string[] = [], hour: number | null = null) => ({
  requestId, companyId: 'cb', companyName: 'Company B Oy', branchId: 'b1', branchName: 'Location B1', kind, date, keys, keysNotMoved,
  startUtc: hour === null ? null : `${date}T${String(hour - 2).padStart(2, '0')}:00:00Z`, endUtc: hour === null ? null : `${date}T${String(hour - 2).padStart(2, '0')}:20:00Z` });
const WITH_KEYS = { ...LEDGER, people: [
  { ...LEDGER.people[0], keyJobs: [keyJob('k1', 'Pickup', '2026-11-04', ['4721-1', '4721-2'], ['F-208'], 14), keyJob('k2', 'Handover', '2026-11-20', [])] },
  { employeeId: 'juho', name: 'Juho Virtanen', currentRate: 15, shifts: 0, hours: 0, payNet: 0, payVat: 0, toPay: 0, missingRates: 0, lines: [], keyJobs: [keyJob('k3', 'Handover', '2026-11-09', ['2204-1'])] },
  ...LEDGER.people.slice(1)] };

test('a person’s work list shows key pickups and handovers with their keys, without changing pay', async ({ page }) => {
  await setup(page, { ledger: WITH_KEYS });
  await page.goto('/admin/finance/?month=2026-11');
  const pay = page.getByRole('table', { name: 'Pay by person' });
  await expect(pay.getByRole('row').filter({ hasText: 'Aino Korhonen' })).toContainText('2 key jobs');
  await pay.getByRole('button', { name: 'Aino Korhonen' }).click();

  const work = page.getByRole('table', { name: 'Work orders by Aino Korhonen' });
  const pickup = work.getByRole('row').filter({ hasText: 'Wed 4 Nov' });
  await expect(pickup).toContainText('14:00–14:20');
  await expect(pickup).toContainText('Key pickup · keys 4721-1, 4721-2 · not received: F-208');
  await expect(work.getByRole('row').filter({ hasText: 'Fri 20 Nov' })).toContainText('Key handover · keys not recorded');
  // By date between the two cleanings, and the totals are the cleaning's alone.
  await expect(work.locator('tbody tr')).toContainText(['Mon 2 Nov', 'Wed 4 Nov', 'Sat 7 Nov', 'Fri 20 Nov', '2 shifts, 2 key jobs']);
  await expect(work.locator('tbody tr').last()).toContainText('3.25 h');
  await expect(work.locator('tbody tr').last()).toContainText('€53.63');

  const shown = page.getByRole('radiogroup', { name: 'Work shown' });
  await shown.getByText('Keys', { exact: true }).click();
  await expect(work.locator('tbody tr')).toHaveCount(3);
  await expect(work.locator('tbody tr').last()).toHaveText('2 key jobs');
  await shown.getByText('Cleaning', { exact: true }).click();
  await expect(work.getByText(/Key pickup/)).toHaveCount(0);
  await expect(work.locator('tbody tr').last()).toContainText('€53.63');
  await shown.getByText('All work', { exact: true }).click();
  await pickup.getByRole('button', { name: 'Location B1' }).click();
  await expect(page).toHaveURL(/company=cb&branch=b1$/);
});

test('someone who only handled keys is listed with nothing to pay, and a person without key jobs has no filter', async ({ page }) => {
  await setup(page, { ledger: WITH_KEYS });
  await page.goto('/admin/finance/?month=2026-11&person=juho');
  const work = page.getByRole('table', { name: 'Work orders by Juho Virtanen' });
  await expect(work.getByRole('row').filter({ hasText: 'Mon 9 Nov' })).toContainText('Key handover · key 2204-1');
  await expect(work.locator('tbody tr').last()).toContainText('1 key job');
  await expect(work.locator('tbody tr').last()).toContainText('€0.00');
  await expect(page.getByRole('heading', { name: 'Where Juho worked' })).toHaveCount(0);
  await expect(page.getByText('No rate')).toHaveCount(0);
  await page.goto('/admin/finance/?month=2026-11&person=sara');
  await expect(page.getByRole('table', { name: 'Work orders by Sara Niemi' })).toBeVisible();
  await expect(page.getByRole('radiogroup', { name: 'Work shown' })).toHaveCount(0);
});
