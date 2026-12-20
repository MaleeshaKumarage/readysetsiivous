import { test, expect, type Page } from '@playwright/test';
import { setupAdminMocks } from './admin-helpers';

const headers = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Methods': 'GET,POST,PUT,OPTIONS', 'Access-Control-Allow-Headers': 'Authorization,Content-Type' };
const issuer = { companyName: 'Supplier', businessId: '123', companyAddress: { street: 'Street', postalCode: '00100', city: 'Helsinki', country: 'FI' }, email: 'supplier@example.test', phone: '', bankAccountIBAN: 'FI123', bankBic: 'BIC', paymentTermsDays: 14, defaultVatRatePercent: 25.5 };
const shift = { id: 'shift', companyId: 'company', branchId: 'branch', name: 'Biweekly', isActive: true, validFrom: '2026-10-01', schedule: { type: 3 } };
// Two scheduled visits in the period have no started work. Each one is billed at 50 EUR net only when ticked.
const unstarted = [
  { shiftId: 'shift', shiftName: 'Biweekly', startUtc: '2026-10-23T13:00:00Z', endUtc: '2026-10-23T15:00:00Z' },
  { shiftId: 'shift', shiftName: 'Biweekly', startUtc: '2026-10-30T14:00:00Z', endUtc: '2026-10-30T16:00:00Z' },
];

function previewFor(input: any, withBaseLine = true, withKey = false) {
  const decisions: { shiftId: string; startUtc: string; include: boolean }[] = input?.unstartedDecisions ?? [];
  const isIncluded = (visit: typeof unstarted[number]) => decisions.some(d => d.shiftId === visit.shiftId && d.startUtc === visit.startUtc && d.include);
  const ticked = unstarted.filter(isIncluded).length;
  const base = withBaseLine ? 100 : 0;
  const extras: { description: string; quantity: number; unitPriceNet: number }[] = input?.extraLines ?? [];
  const extraNet = extras.reduce((sum, line) => sum + line.quantity * line.unitPriceNet, 0);
  const net = base + 50 * ticked + extraNet + (withKey ? 10 : 0);
  const vat = Math.round(net * 25.5) / 100;
  const total = net + vat;
  const hours = (withBaseLine ? 2 : 0) + 2 * ticked;
  const occurrences = (withBaseLine ? 1 : 0) + ticked;
  // With only unstarted visits and none ticked there is nothing billable, so the preview has no lines.
  const lines = net === 0 ? [] : [{ lineKey: 'line', shiftId: 'shift', shiftName: 'Biweekly', branchName: 'Main', hours, occurrences,
    pricingMode: 'Hourly', quantity: hours, unitPriceNet: 50, netAmount: net, vatRatePercent: 25.5, vatAmount: vat, total,
    periodFrom: '2026-10-01', periodTo: '2026-10-31', description: 'Hourly' },
    ...(withKey ? [{ lineKey: 'key:1', shiftName: 'Key pickup', branchName: 'Main', branchId: 'branch', description: 'Main · 13.10.2026', pricingMode: 'KeyHandling', quantity: 1, unitPriceNet: 10, netAmount: 10, vatRatePercent: 25.5, vatAmount: 2.55, total: 12.55, periodFrom: '2026-10-13', periodTo: '2026-10-13', completedOn: '2026-10-13' }] : []),
    ...extras.map((line, index) => ({ lineKey: `extra:${index}`, description: line.description, pricingMode: 'Manual', quantity: line.quantity, unitPriceNet: line.unitPriceNet, netAmount: line.quantity * line.unitPriceNet, vatRatePercent: 25.5, vatAmount: Math.round(line.quantity * line.unitPriceNet * 25.5) / 100, total: line.quantity * line.unitPriceNet * 1.255 }))];
  return {
    id: 'draft', invoiceNumber: '', issuer, customer: { name: 'Methehe' }, companyId: 'company', periodFrom: '2026-10-01', periodTo: '2026-10-31',
    issueDate: '2026-11-01', dueDate: '2026-11-15', status: 'Draft', previewToken: `token-${ticked}`, issuerIsSample: false,
    total: { net, vat, gross: total },
    lines,
    unstartedVisits: unstarted.map(visit => ({ ...visit, included: isIncluded(visit) })),
  };
}

async function setup(page: Page, timeZoneId = 'Europe/Helsinki', withBaseLine = true, withKey = false) {
  await setupAdminMocks(page);
  const calls = { previews: [] as any[], issues: [] as any[] };
  await page.route(/\/api\/v1\/admin\//, async route => {
    const request = route.request(); const path = new URL(request.url()).pathname;
    if (request.method() === 'OPTIONS') return route.fulfill({ status: 200, headers });
    const body = request.postData() ? request.postDataJSON() : undefined;
    if (path.endsWith('/shift-preview')) { calls.previews.push(body); return route.fulfill({ headers, json: previewFor(body, withBaseLine, withKey) }); }
    if (path.endsWith('/invoices/shifts')) {
      calls.issues.push(body);
      // The server refuses an invoice with no billable lines, as the real backend does.
      if (previewFor(body, withBaseLine, withKey).lines.length === 0) return route.fulfill({ status: 400, headers, json: { title: 'Invalid request', status: 400, errors: { Billing: ['No billable work is selected. Tick at least one unstarted visit or choose billable work before issuing.'] } } });
      return route.fulfill({ headers, json: { ...previewFor(body, withBaseLine, withKey), id: 'invoice', invoiceNumber: 'INV-1', status: 'Issued' } });
    }
    return route.fulfill({ headers, json: path.endsWith('/issuer') ? issuer : path.endsWith('/invoices') ? [] : path.endsWith('/companies') ? { items: [{ id: 'company', name: 'Methehe', isActive: true, isPartnerEnabled: false }, { id: 'gone', name: 'Gone Oy', isActive: false, isPartnerEnabled: false }], total: 2 } : path.endsWith('/shifts') ? [shift] : path.endsWith('/tenant') ? { timeZoneId } : [] });
  });
  return calls;
}

async function previewInvoice(page: Page) {
  await page.goto('/admin/invoices/');
  await page.getByRole('button', { name: 'New invoice', exact: true }).click();
  await page.getByRole('textbox', { name: 'Customer', exact: true }).click(); await page.getByRole('option', { name: 'Methehe', exact: true }).click();
  await page.getByRole('textbox', { name: 'Invoice work orders', exact: true }).click(); await page.getByRole('option', { name: 'Biweekly', exact: true }).click(); await page.keyboard.press('Escape');
  await page.getByLabel('Invoice from', { exact: true }).fill('2026-10-01'); await page.getByLabel('Invoice to (inclusive)', { exact: true }).fill('2026-10-31');
  await page.getByRole('textbox', { name: 'Billing street address', exact: true }).fill('Customer street'); await page.getByRole('textbox', { name: 'Billing postal code', exact: true }).fill('00100'); await page.getByRole('textbox', { name: 'Billing city', exact: true }).fill('Helsinki');
  await page.getByRole('button', { name: 'Preview invoice', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Invoice preview' })).toBeVisible();
}

test('unstarted visits are unticked by default, and ticking one re-previews and issues it as billed', async ({ page }) => {
  const calls = await setup(page); await previewInvoice(page);
  const list = page.getByLabel('Unstarted visits', { exact: true });
  await expect(list.getByRole('checkbox')).toHaveCount(2);
  await expect(list.getByRole('checkbox').first()).not.toBeChecked();
  await expect(page.getByText('Net €100.00 · VAT €25.50 · Total €125.50')).toBeVisible();
  await list.getByLabel(/23 Oct 2026/).click();
  await expect(page.getByText('Net €150.00 · VAT €38.25 · Total €188.25')).toBeVisible();
  await expect(list.getByLabel(/23 Oct 2026/)).toBeChecked();
  await page.getByRole('button', { name: 'Issue invoice', exact: true }).click();
  await expect(page.getByRole('status')).toHaveText('Invoice INV-1 issued.');
  expect(calls.issues).toEqual([{ ...calls.previews.at(-1), previewToken: 'token-1' }]);
  expect(calls.issues[0].unstartedDecisions).toEqual([
    { shiftId: 'shift', startUtc: '2026-10-23T13:00:00Z', include: true },
    { shiftId: 'shift', startUtc: '2026-10-30T14:00:00Z', include: false },
  ]);
});

test('unticking a ticked visit returns the preview to the excluded total', async ({ page }) => {
  const calls = await setup(page); await previewInvoice(page);
  const list = page.getByLabel('Unstarted visits', { exact: true });
  await expect(page.getByText('Net €100.00 · VAT €25.50 · Total €125.50')).toBeVisible();
  await list.getByLabel(/30 Oct 2026/).click();
  await expect(page.getByText('Net €150.00 · VAT €38.25 · Total €188.25')).toBeVisible();
  // Choices are disabled while the refreshed preview is in flight, so wait for the list to be usable again.
  await expect(list.getByLabel(/30 Oct 2026/)).toBeEnabled();
  await list.getByLabel(/30 Oct 2026/).click();
  await expect(page.getByText('Net €100.00 · VAT €25.50 · Total €125.50')).toBeVisible();
  await expect(list.getByLabel(/30 Oct 2026/)).not.toBeChecked();
  expect(calls.previews.length).toBe(3);
});

test('visit times in the tick list use the tenant time zone', async ({ page }) => {
  // 13:00 UTC on 23 Oct is 09:00 in New York (EDT) rather than 16:00 in Helsinki.
  await setup(page, 'America/New_York'); await previewInvoice(page);
  const list = page.getByLabel('Unstarted visits', { exact: true });
  await expect(list.getByLabel(/23 Oct 2026, 09:00/)).toBeVisible();
});

test('the invoice form explains that monthly fees follow completed visits', async ({ page }) => {
  await setup(page); await page.goto('/admin/invoices/');
  await page.getByRole('button', { name: 'New invoice', exact: true }).click();
  await expect(page.getByText(/Monthly fees are charged on completed visits/)).toBeVisible();
  await expect(page.getByText(/Monthly fees are prorated/)).toHaveCount(0);
});

test('a selection with only unstarted visits still shows the tick list, and ticking one bills it', async ({ page }) => {
  await setup(page, 'Europe/Helsinki', false); await previewInvoice(page);
  const list = page.getByLabel('Unstarted visits', { exact: true });
  await expect(list.getByRole('checkbox')).toHaveCount(2);
  await expect(page.getByText('Net €0.00 · VAT €0.00 · Total €0.00')).toBeVisible();
  await list.getByLabel(/23 Oct 2026/).click();
  await expect(page.getByText('Net €50.00 · VAT €12.75 · Total €62.75')).toBeVisible();
  await expect(list.getByLabel(/23 Oct 2026/)).toBeChecked();
});

test('issuing a selection with no billable lines is refused and nothing is issued', async ({ page }) => {
  const calls = await setup(page, 'Europe/Helsinki', false); await previewInvoice(page);
  await expect(page.getByText('Net €0.00 · VAT €0.00 · Total €0.00')).toBeVisible();
  await page.getByRole('button', { name: 'Issue invoice', exact: true }).click();
  await expect(page.getByRole('dialog', { name: 'Invoice preview' }).getByRole('alert')).toContainText('No billable work is selected.');
  await expect(page.getByRole('status').filter({ hasText: 'Invoice INV-1 issued.' })).toHaveCount(0);
  expect(calls.issues).toHaveLength(1);
  expect(calls.issues[0].unstartedDecisions ?? []).toEqual([]);
});

test('a new invoice offers only active companies', async ({ page }) => {
  await setup(page);
  await page.goto('/admin/invoices/');
  await page.getByRole('button', { name: 'New invoice', exact: true }).click();
  await page.getByRole('textbox', { name: 'Customer', exact: true }).click();
  await expect(page.getByRole('option', { name: 'Methehe', exact: true })).toBeVisible();
  await expect(page.getByRole('option', { name: 'Gone Oy', exact: true })).toHaveCount(0);
});

test('a completed key request shows as its own line in the preview', async ({ page }) => {
  await setup(page, 'Europe/Helsinki', true, true); await previewInvoice(page);
  await expect(page.getByRole('row', { name: /Key pickup/ })).toContainText('Main · 13.10.2026');
  await expect(page.getByText('Net €110.00 · VAT €28.05 · Total €138.05')).toBeVisible();
});

test('an additional line is added to the preview, counted with VAT, issued, and can be removed', async ({ page }) => {
  const calls = await setup(page); await previewInvoice(page);
  const extras = page.getByLabel('Additional lines', { exact: true });
  await extras.getByRole('button', { name: 'Add line' }).click();
  await expect(page.getByRole('dialog', { name: 'Invoice preview' }).getByRole('alert')).toHaveText('Enter a description, a positive quantity and a price before VAT for the line.');
  await extras.getByLabel('Line description').fill('Window washing, extra');
  await extras.getByLabel('Quantity').fill('2');
  await extras.getByLabel('Price before VAT (€)').fill('22.5');
  await extras.getByRole('button', { name: 'Add line' }).click();
  await expect(page.getByText('Net €145.00 · VAT €36.98 · Total €181.98')).toBeVisible();
  await expect(extras.getByText('Window washing, extra · 2 × €22.50')).toBeVisible();
  expect(calls.previews.at(-1).extraLines).toEqual([{ description: 'Window washing, extra', quantity: 2, unitPriceNet: 22.5 }]);
  await page.getByRole('button', { name: 'Issue invoice', exact: true }).click();
  await expect(page.getByRole('status')).toHaveText('Invoice INV-1 issued.');
  expect(calls.issues[0].extraLines).toEqual([{ description: 'Window washing, extra', quantity: 2, unitPriceNet: 22.5 }]);
});

test('removing an additional line re-previews without it', async ({ page }) => {
  const calls = await setup(page); await previewInvoice(page);
  const extras = page.getByLabel('Additional lines', { exact: true });
  await extras.getByLabel('Line description').fill('Parking');
  await extras.getByLabel('Price before VAT (€)').fill('8');
  await extras.getByRole('button', { name: 'Add line' }).click();
  await expect(page.getByText('Net €108.00 · VAT €27.54 · Total €135.54')).toBeVisible();
  await extras.getByRole('button', { name: 'Remove line Parking' }).click();
  await expect(page.getByText('Net €100.00 · VAT €25.50 · Total €125.50')).toBeVisible();
  expect(calls.previews.at(-1).extraLines).toEqual([]);
});
