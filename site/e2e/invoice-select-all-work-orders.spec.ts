import { test, expect, type Page } from '@playwright/test';
import { setupAdminMocks } from './admin-helpers';

const headers = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Methods': 'GET,POST,PUT,OPTIONS', 'Access-Control-Allow-Headers': 'Authorization,Content-Type' };
const issuer = { companyName: 'Supplier', businessId: '123', companyAddress: { street: 'Street', postalCode: '00100', city: 'Helsinki', country: 'FI' }, email: 'supplier@example.test', phone: '', bankAccountIBAN: 'FI123', bankBic: 'BIC', paymentTermsDays: 14, defaultVatRatePercent: 25.5 };
const shift = (id: string, name: string, extra: Record<string, unknown> = {}) => ({ id, companyId: 'company', branchId: 'branch', name, isActive: true, validFrom: '2026-01-01', schedule: { type: 3 }, ...extra });
const shifts = [
  shift('office', 'Office cleaning'),
  shift('stairs', 'Stairwell cleaning'),
  shift('windows', 'Window washing'),
  shift('billed', 'Sauna cleaning'),
  shift('later', 'Garage cleaning', { validFrom: '2026-12-01' }),
  shift('stopped', 'Old lobby cleaning', { isActive: false }),
  shift('other', 'Other customer cleaning', { companyId: 'other-company' }),
  shift('other-2', 'Other customer stairs', { companyId: 'other-company' }),
];
// An issued invoice already covers Sauna cleaning for October, so Select all must leave it out for those dates.
const issued = { id: 'old', invoiceNumber: 'INV-9', customer: { name: 'Methehe' }, companyId: 'company', issuer, status: 'Issued', issueDate: '2026-11-01', dueDate: '2026-11-15',
  periodFrom: '2026-10-01', periodTo: '2026-10-31', total: { net: 100, vat: 25.5, gross: 125.5 },
  lines: [{ lineKey: 'a', description: 'Sauna', shiftId: 'billed', shiftName: 'Sauna cleaning', quantity: 1, unitPriceNet: 100, netAmount: 100, vatRatePercent: 25.5, vatAmount: 25.5, total: 125.5 }] };
// Each work order has its own price and visit dates, so the preview shows whether each one was priced on its own terms.
const priced: Record<string, { mode: string; quantity: number; unit: number; from: string; to: string }> = {
  office: { mode: 'Monthly', quantity: 1, unit: 450, from: '2026-10-01', to: '2026-10-31' },
  stairs: { mode: 'PerOccurrence', quantity: 4, unit: 35, from: '2026-10-06', to: '2026-10-27' },
  windows: { mode: 'Hourly', quantity: 6, unit: 42.5, from: '2026-10-14', to: '2026-10-14' },
};

function preview(input: any) {
  const lines = (input.shiftIds as string[]).filter(id => priced[id]).map(id => {
    const price = priced[id]; const name = shifts.find(item => item.id === id)!.name;
    const net = Math.round(price.quantity * price.unit * 100) / 100; const vat = Math.round(net * 25.5) / 100;
    return { lineKey: id, shiftId: id, shiftName: name, branchName: 'Main', branchId: 'branch', pricingMode: price.mode, description: name, quantity: price.quantity, unitPriceNet: price.unit,
      periodFrom: price.from, periodTo: price.to, netAmount: net, vatRatePercent: 25.5, vatAmount: vat, total: Math.round((net + vat) * 100) / 100 };
  });
  const net = lines.reduce((sum, line) => sum + line.netAmount, 0); const vat = lines.reduce((sum, line) => sum + line.vatAmount, 0);
  return { id: 'draft', invoiceNumber: '', issuer, customer: { name: 'Methehe' }, companyId: 'company', periodFrom: input.from, periodTo: input.to, issueDate: '2026-11-01', dueDate: '2026-11-15',
    status: 'Draft', previewToken: 'token', lines, total: { net: Math.round(net * 100) / 100, vat: Math.round(vat * 100) / 100, gross: Math.round((net + vat) * 100) / 100 }, unstartedVisits: [] };
}

async function setup(page: Page) {
  await setupAdminMocks(page);
  const previews: any[] = [];
  await page.route(/\/api\/v1\/admin\//, async route => {
    const request = route.request(); const path = new URL(request.url()).pathname;
    if (request.method() === 'OPTIONS') return route.fulfill({ status: 200, headers });
    if (path.endsWith('/shift-preview')) { const body = request.postDataJSON(); previews.push(body); return route.fulfill({ headers, json: preview(body) }); }
    return route.fulfill({ headers, json: path.endsWith('/issuer') ? issuer : path.endsWith('/invoices') ? [issued]
      : path.endsWith('/companies') ? { items: [{ id: 'company', name: 'Methehe', isActive: true, isPartnerEnabled: false }, { id: 'other-company', name: 'Other Oy', isActive: true, isPartnerEnabled: false }], total: 2 }
      : path.endsWith('/shifts') ? shifts : path.endsWith('/tenant') ? { timeZoneId: 'Europe/Helsinki' } : [] });
  });
  await page.goto('/admin/invoices/');
  await page.getByRole('button', { name: 'New invoice', exact: true }).click();
  return previews;
}

const dialog = (page: Page) => page.getByRole('dialog', { name: 'Create work order invoice' });
const selectAll = (page: Page) => dialog(page).getByRole('checkbox', { name: 'Select all work orders for this customer' });
const chips = (page: Page) => dialog(page).locator('.mantine-MultiSelect-pill');
async function chooseCustomer(page: Page, name: string) {
  await page.getByRole('textbox', { name: 'Customer', exact: true }).click(); await page.getByRole('option', { name, exact: true }).click();
}
async function setDates(page: Page, from: string, to: string) {
  await page.getByLabel('Invoice from', { exact: true }).fill(from); await page.getByLabel('Invoice to (inclusive)', { exact: true }).fill(to);
}

test('Select all picks every active work order of the customer, then leaves out ones already invoiced or not running in the dates', async ({ page }) => {
  await setup(page);
  await expect(selectAll(page)).toHaveCount(0);
  await chooseCustomer(page, 'Methehe');
  await selectAll(page).check();
  // Without dates: every active work order of this customer, none of the inactive one or another customer's.
  await expect(chips(page)).toHaveText(['Garage cleaning', 'Office cleaning', 'Sauna cleaning', 'Stairwell cleaning', 'Window washing']);
  await expect(page.getByTestId('select-all-work-orders-summary')).toHaveText('5 work orders selected. Choose the invoice dates to leave out work orders already invoiced or not running then.');
  await setDates(page, '2026-10-01', '2026-10-31');
  await expect(chips(page)).toHaveText(['Office cleaning', 'Stairwell cleaning', 'Window washing']);
  await expect(page.getByTestId('select-all-work-orders-summary')).toHaveText('3 work orders selected. 1 work order left out: already invoiced for these dates. 1 work order left out: not running in these dates.');
  // Another month: the earlier invoice no longer overlaps and the later work order has started.
  await setDates(page, '2026-12-01', '2026-12-31');
  await expect(chips(page)).toHaveText(['Garage cleaning', 'Office cleaning', 'Sauna cleaning', 'Stairwell cleaning', 'Window washing']);
});

test('the invoice previewed from Select all prices each work order with its own dates and price', async ({ page }) => {
  const previews = await setup(page);
  await chooseCustomer(page, 'Methehe');
  await setDates(page, '2026-10-01', '2026-10-31');
  await selectAll(page).check();
  await expect(chips(page)).toHaveCount(3);
  await page.getByRole('textbox', { name: 'Billing street address', exact: true }).fill('Customer street'); await page.getByRole('textbox', { name: 'Billing postal code', exact: true }).fill('00100'); await page.getByRole('textbox', { name: 'Billing city', exact: true }).fill('Helsinki');
  await page.getByRole('button', { name: 'Preview invoice', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Invoice preview' })).toBeVisible();
  expect(previews).toHaveLength(1);
  expect([...previews[0].shiftIds].sort()).toEqual(['office', 'stairs', 'windows']);
  expect(previews[0]).toMatchObject({ companyId: 'company', from: '2026-10-01', to: '2026-10-31' });
  const previewDialog = page.getByRole('dialog', { name: 'Invoice preview' });
  for (const name of ['Office cleaning', 'Stairwell cleaning', 'Window washing']) await expect(previewDialog.getByText(name).first()).toBeVisible();
  for (const amount of ['€450.00', '€140.00', '€255.00']) await expect(previewDialog.getByText(amount).first()).toBeVisible();
});

test('changing the selection by hand turns Select all off, and another customer gets its own work orders', async ({ page }) => {
  await setup(page);
  await chooseCustomer(page, 'Methehe');
  await setDates(page, '2026-10-01', '2026-10-31');
  await selectAll(page).check();
  await expect(chips(page)).toHaveCount(3);
  await chips(page).filter({ hasText: 'Office cleaning' }).locator('button').click();
  await expect(chips(page)).toHaveText(['Stairwell cleaning', 'Window washing']);
  await expect(selectAll(page)).not.toBeChecked();
  await selectAll(page).check();
  await expect(chips(page)).toHaveCount(3);
  await chooseCustomer(page, 'Other Oy');
  await expect(selectAll(page)).toBeChecked();
  await expect(chips(page)).toHaveText(['Other customer cleaning', 'Other customer stairs']);
  await selectAll(page).uncheck();
  await expect(chips(page)).toHaveCount(0);
});
