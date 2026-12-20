import { test, expect, type Locator, type Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { setupAdminMocks } from './admin-helpers';

// Special pay: a higher hourly rate or an extra amount per visit agreed with one cleaner, on the employee's Pay tab (admins only),
// and how the finance ledger shows it. Runs on chromium-desktop and mobile-touch.

const headers = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*', 'Access-Control-Allow-Methods': '*' };
const NIRO = '6f1c2a8e-0000-4000-8000-0000000000b1';
const EMPLOYEES = [{ id: NIRO, firstName: 'Niroshan', lastName: 'Perera', email: 'niro@example.fi', phone: '', role: 'employee', isActive: true, payRate: 16.5, keycloakUserId: 'kc-n' }];
const SHIFTS = [
  { id: 'wo-niemen', companyId: 'c1', branchId: 'b1', name: 'Cleaning - Niemenkatu 7 A 28', isActive: true, schedule: { type: 1 } },
  { id: 'wo-rauta', companyId: 'c1', branchId: 'b2', name: 'Biweekly - Rautatienkatu 12', isActive: true, schedule: { type: 3 } },
];
const version = (effectiveFrom: string, hourlyRateNet: number | null, extraPerVisitNet: number | null, reason: string) =>
  ({ effectiveFrom, hourlyRateNet, extraPerVisitNet, reason, changedUtc: '2026-11-28T10:00:00Z' });
const NIEMEN = { id: 'sp1', employeeId: NIRO, shiftId: 'wo-niemen', shiftName: 'Cleaning - Niemenkatu 7 A 28', scope: 'WorkOrder', visitStartUtc: null, endsOn: null,
  versions: [version('2026-12-01', 18, 10, 'Far location, travel by bus.')] };
const VISIT = { id: 'sp2', employeeId: NIRO, shiftId: 'wo-rauta', shiftName: 'Biweekly - Rautatienkatu 12', scope: 'Visit', visitStartUtc: '2026-12-12T14:00:00Z', endsOn: null,
  versions: [version('2026-12-12', null, 25, 'Covered a sick colleague at short notice.')] };
const ENDED = { ...NIEMEN, id: 'sp3', shiftId: 'wo-rauta', shiftName: 'Biweekly - Rautatienkatu 12', endsOn: '2026-10-31', versions: [version('2026-09-01', 17.5, null, 'Summer cover')] };

const payTab = `/admin/employees/person/?id=${NIRO}&section=pay`;

async function setup(page: Page, options: { roles?: string[]; agreements?: object[]; failList?: boolean; refuse?: string } = {}) {
  await page.clock.setFixedTime(new Date('2026-12-07T10:00:00Z'));
  if (options.roles) await page.addInitScript(list => { (window as any).__MOCK_ROLES__ = list; }, options.roles);
  await setupAdminMocks(page);
  const sent: { path: string; body: any }[] = [];
  const lists: string[] = [];
  let agreements = [...(options.agreements ?? [NIEMEN, VISIT, ENDED])];
  await page.route('**/api/v1/admin/employees**', route => route.fulfill({ headers, json: EMPLOYEES }));
  await page.route(/\/api\/v1\/admin\/shifts(\?.*)?$/, route => route.fulfill({ headers, json: SHIFTS }));
  // The employee page also lists the person's agreements; an unanswered read would raise an error toast over the page.
  await page.route('**/api/v1/admin/agreements**', route => {
    const url = new URL(route.request().url());
    return route.fulfill({ headers, json: url.pathname.endsWith('/legacy-repairs') ? { agreements: [], companies: [] } : [] });
  });
  await page.route(/\/api\/v1\/admin\/employees\/[^/]+\/special-pay(\/.*)?$/, route => {
    const request = route.request();
    if (request.method() === 'OPTIONS') return route.fulfill({ headers });
    const path = new URL(request.url()).pathname;
    if (request.method() === 'GET') {
      lists.push(path);
      return options.failList ? route.fulfill({ status: 503, headers, json: { title: 'Unavailable' } }) : route.fulfill({ headers, json: agreements });
    }
    const body = request.postDataJSON();
    sent.push({ path, body });
    if (options.refuse) return route.fulfill({ status: 400, headers, json: { title: 'Invalid', detail: options.refuse, errors: { SpecialPay: [options.refuse] } } });
    const created = { ...NIEMEN, id: 'new', shiftId: body.shiftId ?? 'wo-niemen', versions: [version(body.effectiveFrom ?? '2026-12-07', body.hourlyRateNet, body.extraPerVisitNet, body.reason)] };
    agreements = [...agreements, created];
    return route.fulfill({ headers, json: created });
  });
  return { sent, lists };
}

/**
 * Opens the Work order list and picks one. The tap is retried when the list did not open, which can happen on a slow
 * machine while the dialog is still animating in.
 */
async function pickWorkOrder(page: Page, dialog: Locator, name: string) {
  const option = page.getByRole('option', { name });
  await expect(async () => {
    if (!(await option.isVisible())) await dialog.getByRole('textbox', { name: 'Work order', exact: true }).click();
    await expect(option).toBeVisible({ timeout: 2000 });
  }).toPass({ timeout: 15_000 });
  await option.click();
}

const table = (page: Page) => page.getByRole('table', { name: 'Special pay for Niroshan' });

test('the Pay tab lists special pay in force with its rate, extra, dates and reason, and ended ones apart', async ({ page }) => {
  await setup(page);
  await page.goto(payTab);
  await expect(page.getByRole('tab', { name: 'Pay', selected: true })).toBeVisible();
  await expect(page.getByText('€16.50 / hour', { exact: true })).toBeVisible();
  const niemen = table(page).getByRole('row').filter({ hasText: 'Niemenkatu' });
  await expect(niemen).toContainText('Work order · all visits');
  await expect(niemen).toContainText('€18.00');
  await expect(niemen).toContainText('€10.00');
  await expect(niemen).toContainText('From 1 Dec 2026');
  await expect(niemen).toContainText('No end date');
  await expect(niemen).toContainText('Far location, travel by bus.');
  const visit = table(page).getByRole('row').filter({ hasText: 'Rautatienkatu' });
  await expect(visit).toContainText('One visit · Sat 12 Dec, 16:00');
  await expect(visit).toContainText('Profile rate');
  await expect(visit).toContainText('€25.00');
  await expect(table(page).getByText('Summer cover')).toHaveCount(0);

  await page.getByText('Ended (1)').click();
  await expect(table(page).getByRole('row').filter({ hasText: 'Summer cover' })).toContainText('Until 31 Oct 2026');
  const results = await new AxeBuilder({ page }).include('main').analyze();
  expect(results.violations).toEqual([]);
});

test('adding special pay for a work order previews a 2 h visit, saves the terms and lists the new agreement', async ({ page }) => {
  const { sent, lists } = await setup(page, { agreements: [] });
  await page.goto(payTab);
  await expect(page.getByText('No special pay. Niroshan is paid the profile rate for all work.')).toBeVisible();
  await page.getByRole('button', { name: 'Add special pay' }).click();
  const dialog = page.getByRole('dialog', { name: /Add special pay — Niroshan Perera/ });
  await pickWorkOrder(page, dialog, 'Cleaning - Niemenkatu 7 A 28');
  await dialog.getByRole('textbox', { name: 'Hourly rate (€, before VAT)', exact: true }).fill('18');
  await dialog.getByRole('textbox', { name: 'Extra per visit (€, before VAT)', exact: true }).fill('10');
  await dialog.getByRole('textbox', { name: 'From', exact: true }).fill('2026-12-01');
  await dialog.getByRole('textbox', { name: 'Reason', exact: true }).fill('Far location, travel by bus.');
  const preview = dialog.getByTestId('special-pay-preview');
  await expect(preview).toContainText('2 h × €16.50 = €33.00');
  await expect(preview).toContainText('2 h × €18.00 + €10.00 = €46.00');
  await expect(dialog.getByText('This changes a past month')).toHaveCount(0);
  await dialog.getByRole('button', { name: 'Save special pay' }).click();

  await expect(dialog).toHaveCount(0);
  expect(sent).toEqual([{ path: `/api/v1/admin/employees/${NIRO}/special-pay`,
    body: { shiftId: 'wo-niemen', effectiveFrom: '2026-12-01', endsOn: null, hourlyRateNet: 18, extraPerVisitNet: 10, reason: 'Far location, travel by bus.' } }]);
  await expect(table(page).getByRole('row').filter({ hasText: 'Niemenkatu' })).toContainText('€10.00');
  expect(lists.length).toBeGreaterThanOrEqual(2);
});

test('a start date in a past month warns that its figures will change, and a missing reason or amount is caught before saving', async ({ page }) => {
  const { sent } = await setup(page, { agreements: [] });
  await page.goto(payTab);
  await page.getByRole('button', { name: 'Add special pay' }).click();
  const dialog = page.getByRole('dialog', { name: /Add special pay/ });
  await pickWorkOrder(page, dialog, 'Cleaning - Niemenkatu 7 A 28');
  await dialog.getByRole('button', { name: 'Save special pay' }).click();
  await expect(dialog.getByRole('alert')).toHaveText('Enter an hourly rate, an extra per visit, or both.');
  await dialog.getByRole('textbox', { name: 'Extra per visit (€, before VAT)', exact: true }).fill('10');
  await dialog.getByRole('button', { name: 'Save special pay' }).click();
  await expect(dialog.getByRole('alert')).toHaveText('Give the reason for the special pay.');
  expect(sent).toEqual([]);

  await dialog.getByRole('textbox', { name: 'From', exact: true }).fill('2026-11-15');
  await expect(dialog.getByText('This changes a past month')).toBeVisible();
  await expect(dialog.getByText('Finance ledger figures from 15 Nov 2026 will change for Niroshan.')).toBeVisible();
});

test('a refusal from the server is shown in the dialog and nothing closes', async ({ page }) => {
  await setup(page, { agreements: [], refuse: 'This employee already has special pay for this work order. Change it from a date instead.' });
  await page.goto(payTab);
  await page.getByRole('button', { name: 'Add special pay' }).click();
  const dialog = page.getByRole('dialog', { name: /Add special pay/ });
  await pickWorkOrder(page, dialog, 'Cleaning - Niemenkatu 7 A 28');
  await dialog.getByRole('textbox', { name: 'Hourly rate (€, before VAT)', exact: true }).fill('19');
  await dialog.getByRole('textbox', { name: 'Reason', exact: true }).fill('Again');
  await dialog.getByRole('button', { name: 'Save special pay' }).click();
  await expect(dialog.getByRole('alert')).toContainText('This employee already has special pay for this work order.');
  await expect(dialog).toBeVisible();
});

test('a work order agreement is changed from a date or ended, and its history lists every version', async ({ page }) => {
  const { sent } = await setup(page, { agreements: [{ ...NIEMEN, versions: [version('2026-10-01', 17, null, 'Start'), version('2026-12-01', 18, 10, 'Far location, travel by bus.')] }] });
  await page.goto(payTab);
  await page.getByRole('button', { name: 'Actions for special pay on Cleaning - Niemenkatu 7 A 28' }).click();
  await page.getByRole('menuitem', { name: 'History' }).click();
  const history = page.getByRole('dialog', { name: /Special pay history/ });
  await expect(history.getByRole('row')).toHaveCount(3);
  await expect(history.getByRole('row').nth(2)).toContainText('1 Oct 2026');
  await history.getByRole('button').first().click();

  await page.getByRole('button', { name: 'Actions for special pay on Cleaning - Niemenkatu 7 A 28' }).click();
  await page.getByRole('menuitem', { name: 'Change from a date' }).click();
  const change = page.getByRole('dialog', { name: /Change special pay from a date/ });
  await expect(change.getByRole('textbox', { name: 'Hourly rate (€, before VAT)', exact: true })).toHaveValue('18.00');
  await change.getByRole('textbox', { name: 'Hourly rate (€, before VAT)', exact: true }).fill('20');
  await change.getByRole('textbox', { name: 'Change starts from', exact: true }).fill('2027-01-01');
  await change.getByRole('textbox', { name: 'Reason', exact: true }).fill('Raised in January');
  await change.getByRole('button', { name: 'Save special pay' }).click();
  await expect(change).toHaveCount(0);

  await page.getByRole('button', { name: 'Actions for special pay on Cleaning - Niemenkatu 7 A 28' }).first().click();
  await page.getByRole('menuitem', { name: 'End agreement' }).click();
  const end = page.getByRole('dialog', { name: /End special pay/ });
  await end.getByRole('textbox', { name: 'Last day of special pay', exact: true }).fill('2027-03-31');
  await end.getByRole('button', { name: 'End agreement' }).click();
  await expect(end).toHaveCount(0);

  expect(sent).toEqual([
    { path: `/api/v1/admin/employees/${NIRO}/special-pay/sp1/changes`, body: { hourlyRateNet: 20, extraPerVisitNet: 10, reason: 'Raised in January', effectiveFrom: '2027-01-01' } },
    { path: `/api/v1/admin/employees/${NIRO}/special-pay/sp1/end`, body: { endsOn: '2027-03-31' } },
  ]);
});

test('special pay that cannot be loaded says so with a retry instead of an empty list', async ({ page }) => {
  const { lists } = await setup(page, { failList: true });
  await page.goto(payTab);
  await expect(page.getByText('Special pay could not be loaded')).toBeVisible();
  await expect(page.getByText(/No special pay\./)).toHaveCount(0);
  const before = lists.length;
  await page.getByRole('button', { name: 'Retry' }).click();
  await expect.poll(() => lists.length).toBeGreaterThan(before);
  await expect(page.getByText('Special pay could not be loaded')).toBeVisible();
});

test('a manager opening a Pay link is refused office access and special pay is never requested', async ({ page }) => {
  const { lists } = await setup(page, { roles: ['manager'] });
  await page.goto(payTab);
  await expect(page.getByRole('heading', { name: 'Admin access required', level: 1 })).toBeVisible();
  await expect(page.getByRole('tab', { name: 'Pay' })).toHaveCount(0);
  await expect(page.getByText('€18.00')).toHaveCount(0);
  expect(lists).toEqual([]);
});

// The finance ledger shows how special pay was worked out on each line, tagged with where it came from.
const LINE = { companyId: 'c1', companyName: 'Company A Oy', branchId: 'b1', branchName: 'Niemenkatu 7 A 28', shiftId: 'wo-niemen', shiftName: 'Cleaning',
  startUtc: '2026-12-02T07:00:00Z', endUtc: '2026-12-02T09:00:00Z', paidHours: 2, rate: 18, payNet: 46, payVat: 11.5,
  extraNet: 10, specialPayNet: 13, specialPay: 'WorkOrder', specialPayReason: 'Far location, travel by bus.' };
const PLAIN = { ...LINE, startUtc: '2026-12-05T14:00:00Z', endUtc: '2026-12-05T16:00:00Z', rate: 16.5, payNet: 33, payVat: 8.25, extraNet: 0, specialPayNet: 0, specialPay: null, specialPayReason: null };
const LEDGER = {
  month: '2026-12', payVatRatePercent: 25, incomeNet: 130, payNet: 79, payVat: 19.75, toPay: 98.75, profitNet: 51, warnings: [], specialPayNet: 13,
  companies: [{ companyId: 'c1', name: 'Company A Oy', incomeNet: 130, payNet: 79, payVat: 19.75, profitNet: 51, missingRates: 0, branches: [{
    branchId: 'b1', name: 'Niemenkatu 7 A 28', incomeNet: 130, payNet: 79, payVat: 19.75, profitNet: 51, completedVisits: 2, openVisits: 0, missingRates: 0,
    incomeLines: [{ shiftId: 'wo-niemen', shiftName: 'Cleaning', pricingMode: 'PerOccurrence', description: '', netAmount: 130, occurrences: 2 }],
    visits: [LINE, PLAIN].map(l => ({ shiftId: 'wo-niemen', shiftName: 'Cleaning', startUtc: l.startUtc, endUtc: l.endUtc, scheduledHours: 2, completed: true, inMonthlyFee: false, incomeNet: 65,
      workers: [{ employeeId: NIRO, name: 'Niroshan Perera', paidHours: 2, rate: l.rate, payNet: l.payNet, payVat: l.payVat, extraNet: l.extraNet, specialPayNet: l.specialPayNet,
        specialPay: l.specialPay, specialPayReason: l.specialPayReason, profileRate: 16.5 }] })) }] }],
  people: [{ employeeId: NIRO, name: 'Niroshan Perera', currentRate: 16.5, shifts: 2, hours: 4, payNet: 79, payVat: 19.75, toPay: 98.75, missingRates: 0, lines: [LINE, PLAIN], specialPayNet: 13 }],
};

test('the ledger shows special pay worked out per line, tagged with its source, and how much of the pay it is', async ({ page }) => {
  await setup(page);
  await page.route(/\/api\/v1\/admin\/finance\/ledger(\?.*)?$/, route => route.fulfill({ headers, json: LEDGER }));
  await page.goto(`/admin/finance/?month=2026-12&person=${NIRO}`);
  await expect(page.getByRole('heading', { name: 'Niroshan Perera', level: 1 })).toBeVisible();
  await expect(page.getByText(/incl\. €13\.00 special pay/)).toBeVisible();
  const shifts = page.getByRole('table', { name: 'Work orders by Niroshan Perera' });
  const special = shifts.getByRole('row').filter({ hasText: 'Wed 2 Dec' });
  await expect(special).toContainText('2 h × €18.00 + €10.00');
  await expect(special).toContainText('€46.00');
  await expect(special.getByLabel('Special pay · work order: Far location, travel by bus.')).toBeVisible();
  const plain = shifts.getByRole('row').filter({ hasText: 'Sat 5 Dec' });
  await expect(plain).toContainText('2 h × €16.50');
  await expect(plain.getByText(/Special pay/)).toHaveCount(0);

  await page.goto('/admin/finance/?month=2026-12&company=c1&branch=b1');
  const visits = page.getByRole('table', { name: 'Work orders at Niemenkatu 7 A 28' });
  await expect(visits.getByRole('row').filter({ hasText: 'Wed 2 Dec' }).getByText('Special pay · work order')).toBeVisible();
  await expect(visits.getByRole('row').filter({ hasText: 'Sat 5 Dec' }).getByText(/Special pay/)).toHaveCount(0);
});
