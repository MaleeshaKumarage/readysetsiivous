import { test, expect, type Page } from '@playwright/test';
import { setupAdminMocks, isShiftsRoute, shiftsResponse } from './admin-helpers';
import { shiftAction } from './shift-actions';

// Employee pay from a visit's menu: what each assigned cleaner is paid for the visit, and special pay for this visit only.
// Runs on chromium-desktop and mobile-touch.

const headers = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Methods': 'GET,POST,PUT,DELETE,OPTIONS', 'Access-Control-Allow-Headers': 'Authorization,Content-Type' };
const NIRO = 'emp-niro'; const AINO = 'emp-aino';
const EMPLOYEES = [
  { id: NIRO, firstName: 'Niroshan', lastName: 'Perera', email: 'niro@example.fi', role: 'employee', isActive: true, payRate: 16.5 },
  { id: AINO, firstName: 'Aino', lastName: 'Virtanen', email: 'aino@example.fi', role: 'employee', isActive: true, payRate: 16 },
];
const SHIFTS = [{ id: 'wo-niemen', name: 'Cleaning - Niemenkatu 7 A 28', companyId: 'company', branchId: 'branch', isActive: true, pricingMode: 1, rateNet: 65,
  schedule: { type: 0, dailyStart: '16:00', dailyEnd: '18:00' } }];
const visit = (assigneeIds: string[]) => ({ startUtc: '2026-12-12T14:00:00.000Z', endUtc: '2026-12-12T16:00:00.000Z', assigneeIds, rosterVersion: 'v1' });
const version = (effectiveFrom: string, hourlyRateNet: number | null, extraPerVisitNet: number | null, reason: string) =>
  ({ effectiveFrom, hourlyRateNet, extraPerVisitNet, reason, changedUtc: '2026-11-28T10:00:00Z' });
const WORK_ORDER = { id: 'sp-wo', employeeId: NIRO, shiftId: 'wo-niemen', shiftName: SHIFTS[0].name, scope: 'WorkOrder', visitStartUtc: null, endsOn: null,
  versions: [version('2026-12-01', 18, 10, 'Far location')] };
const AINO_VISIT = { id: 'sp-visit', employeeId: AINO, shiftId: 'wo-niemen', shiftName: SHIFTS[0].name, scope: 'Visit', visitStartUtc: '2026-12-12T14:00:00Z', endsOn: null,
  versions: [version('2026-12-12', null, 25, 'Covered at short notice')] };

async function setup(page: Page, options: { assignees?: string[]; agreements?: Record<string, object[]> } = {}) {
  await page.clock.setFixedTime(new Date('2026-12-07T10:00:00Z'));
  await setupAdminMocks(page);
  const sent: { path: string; body: any }[] = [];
  const agreements = options.agreements ?? { [NIRO]: [WORK_ORDER], [AINO]: [] };
  await page.route(/\/api\/v1\/admin\//, route => {
    const request = route.request(); const path = new URL(request.url()).pathname;
    if (request.method() === 'OPTIONS') return route.fulfill({ status: 200, headers });
    const special = path.match(/\/employees\/([^/]+)\/special-pay/);
    if (special) {
      if (request.method() === 'GET') return route.fulfill({ headers, json: agreements[special[1]] ?? [] });
      const body = request.postDataJSON(); sent.push({ path, body });
      return route.fulfill({ headers, json: { ...AINO_VISIT, versions: [version('2026-12-12', body.hourlyRateNet, body.extraPerVisitNet, body.reason)] } });
    }
    if (path.endsWith('/occurrences')) return route.fulfill({ headers, json: [visit(options.assignees ?? [NIRO, AINO])] });
    const json = isShiftsRoute(path) ? shiftsResponse(SHIFTS, request.url())
      : path.endsWith('/employees') ? EMPLOYEES
      : path.endsWith('/companies') ? { items: [], total: 0 }
      : path.endsWith('/tenant') ? { timeZoneId: 'Europe/Helsinki' } : [];
    return route.fulfill({ headers, json });
  });
  await page.goto('/admin/shifts/');
  await shiftAction(page, 'Cleaning - Niemenkatu 7 A 28', 'Visits');
  const target = page.getByRole('dialog', { name: /^Visits of/ }).getByRole('button', { name: /^Actions for visit/ }).first();
  await target.click();
  await page.locator(`[id="${await target.getAttribute('aria-controls')}"]`).getByRole('menuitem', { name: 'Employee pay', exact: true }).click();
  return { sent, dialog: page.getByRole('dialog', { name: /^Employee pay — Sat 12 Dec/ }) };
}

test('cleaner pay shows each cleaner\'s pay for the visit and saves an extra for one cleaner, this visit only', async ({ page }) => {
  const { sent, dialog } = await setup(page);
  await expect(dialog).toContainText('2 h visit, 2 employees: 1 h each');
  const table = dialog.getByRole('table', { name: 'Pay for this visit' });
  const niro = table.getByRole('row').filter({ hasText: 'Niroshan Perera' });
  await expect(niro).toContainText('1 h × €18.00 + €10.00');
  await expect(niro).toContainText('Work order');
  const aino = table.getByRole('row').filter({ hasText: 'Aino Virtanen' });
  await expect(aino).toContainText('1 h × €16.00');
  await expect(aino).toContainText('None');

  await dialog.getByRole('textbox', { name: 'Employee', exact: true }).click();
  await page.getByRole('option', { name: 'Aino Virtanen' }).click();
  await dialog.getByRole('textbox', { name: 'Extra for this visit (€)', exact: true }).fill('25');
  await dialog.getByRole('button', { name: 'Save employee pay' }).click();
  await expect(dialog.getByRole('alert')).toHaveText('Give the reason for the special pay.');
  expect(sent).toEqual([]);
  await dialog.getByRole('textbox', { name: 'Reason', exact: true }).fill('Covered at short notice');
  await expect(dialog.getByTestId('visit-pay-preview')).toContainText('Aino Virtanen for this visit: 1 h × €16.00 + €25.00 = €41.00');
  await dialog.getByRole('button', { name: 'Save employee pay' }).click();

  await expect(dialog).toHaveCount(0);
  expect(sent).toEqual([{ path: `/api/v1/admin/employees/${AINO}/special-pay`, body: {
    hourlyRateNet: null, extraPerVisitNet: 25, reason: 'Covered at short notice', shiftId: 'wo-niemen', visitStartUtc: '2026-12-12T14:00:00.000Z' } }]);
});

test('a cleaner\'s existing pay for the visit is prefilled and saved as a change', async ({ page }) => {
  const { sent, dialog } = await setup(page, { assignees: [AINO], agreements: { [AINO]: [AINO_VISIT] } });
  await expect(dialog.getByRole('table', { name: 'Pay for this visit' }).getByRole('row').filter({ hasText: 'Aino' })).toContainText('2 h × €16.00 + €25.00');
  await expect(dialog.getByRole('textbox', { name: 'Employee', exact: true })).toHaveCount(0);
  await expect(dialog.getByRole('textbox', { name: 'Extra for this visit (€)', exact: true })).toHaveValue('25.00');
  await expect(dialog.getByRole('textbox', { name: 'Reason', exact: true })).toHaveValue('Covered at short notice');
  await dialog.getByRole('textbox', { name: 'Hourly rate (€)', exact: true }).fill('20');
  await expect(dialog.getByTestId('visit-pay-preview')).toContainText('2 h × €20.00 + €25.00 = €65.00');
  await dialog.getByRole('button', { name: 'Save employee pay' }).click();

  await expect(dialog).toHaveCount(0);
  expect(sent).toEqual([{ path: `/api/v1/admin/employees/${AINO}/special-pay/sp-visit/changes`,
    body: { hourlyRateNet: 20, extraPerVisitNet: 25, reason: 'Covered at short notice' } }]);
});

test('a visit with no cleaner says to assign one first and offers no save', async ({ page }) => {
  const { dialog } = await setup(page, { assignees: [] });
  await expect(dialog).toContainText('No employee is assigned to this visit yet. Assign one first, then set their pay here.');
  await expect(dialog.getByRole('button', { name: 'Save employee pay' })).toHaveCount(0);
  await dialog.getByRole('button', { name: 'Close', exact: true }).click();
  await expect(dialog).toHaveCount(0);
});
