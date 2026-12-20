import { test, expect, type Page } from '@playwright/test';
import { shiftAction, visitActionAt } from './shift-actions';
import { answerConfirm } from './confirm-helpers';
import { setupAdminMocks, isShiftsRoute, shiftsResponse } from './admin-helpers';

const headers = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Methods': 'GET,POST,PUT,OPTIONS', 'Access-Control-Allow-Headers': 'Authorization,Content-Type' };
const shift = { id: 'shift', companyId: 'company', branchId: 'branch', name: 'Biweekly', isActive: true, validFrom: '2026-10-01', schedule: { type: 3 } };
const issuer = { companyName: 'Supplier', businessId: '123', companyAddress: { street: 'Street', postalCode: '00100', city: 'Helsinki', country: 'FI' }, email: 'supplier@example.test', phone: '', bankAccountIBAN: 'FI123', bankBic: 'BIC', paymentTermsDays: 14, defaultVatRatePercent: 25.5 };
const invoice = { id: 'invoice', invoiceNumber: 'INV-1', issuer, customer: { name: 'Methehe' }, companyId: 'company', periodFrom: '2026-10-01', periodTo: '2026-10-31', issueDate: '2026-11-01', dueDate: '2026-11-15', status: 'Issued', previewToken: 'bound-token', total: { net: 150, vat: 38.25, gross: 188.25 }, lines: [{ lineKey: 'line', shiftId: 'shift', shiftName: 'Biweekly', branchName: 'Main', hours: 4, occurrences: 2, pricingMode: 'Monthly', quantity: 1, unitPriceNet: 150, netAmount: 150, vatRatePercent: 25.5, vatAmount: 38.25, total: 188.25, periodFrom: '2026-10-01', periodTo: '2026-10-31' }] };
async function setup(page: Page, options: { failPreview?: boolean; delayPreview?: boolean } = {}) {
  await setupAdminMocks(page); const calls = { previews: [] as any[], issues: [] as any[], pricing: [] as any[] }; let issued = false;
  await page.route(/\/api\/v1\/admin\//, async route => {
    const request = route.request(); const path = new URL(request.url()).pathname;
    if (request.method() === 'OPTIONS') return route.fulfill({ status: 200, headers });
    const body = request.postData() ? request.postDataJSON() : undefined;
    if (path.endsWith('/shift-preview')) { calls.previews.push(body); if (options.delayPreview) await new Promise(resolve => setTimeout(resolve, 600)); return route.fulfill({ status: options.failPreview ? 409 : 200, headers, json: options.failPreview ? { detail: 'No pricing is configured for this billing period.' } : invoice }); }
    if (path.endsWith('/invoices/shifts')) { calls.issues.push(body); issued = true; return route.fulfill({ headers, json: invoice }); }
    if (path.endsWith('/pricing')) { if (body) calls.pricing.push(body); return route.fulfill({ headers, json: { plans: body ? [body] : [], overrides: [] } }); }
    return route.fulfill({ headers, json: path.endsWith('/issuer') ? issuer : path.endsWith('/invoices') ? issued ? [invoice] : [] : path.endsWith('/companies') ? { items: [{ id: 'company', name: 'Methehe', isActive: true, isPartnerEnabled: false }], total: 1 } : isShiftsRoute(path) ? shiftsResponse([shift], route.request().url()) : path.endsWith('/tenant') ? { timeZoneId: 'Europe/Helsinki' } : [] });
  });
  return calls;
}
async function fillInvoice(page: Page) {
  await page.goto('/admin/invoices/');
  await page.getByRole('button', { name: 'New invoice', exact: true }).click();
  await page.getByRole('textbox', { name: 'Company', exact: true }).click(); await page.getByRole('option', { name: 'Methehe', exact: true }).click();
  await page.getByRole('textbox', { name: 'Invoice work orders', exact: true }).click(); await page.getByRole('option', { name: 'Biweekly', exact: true }).click(); await page.keyboard.press('Escape');
  await page.getByLabel('Invoice from', { exact: true }).fill('2026-10-01'); await page.getByLabel('Invoice to (inclusive)', { exact: true }).fill('2026-10-31');
  await page.getByRole('textbox', { name: 'Billing street address', exact: true }).fill('Customer street'); await page.getByRole('textbox', { name: 'Billing postal code', exact: true }).fill('00100'); await page.getByRole('textbox', { name: 'Billing city', exact: true }).fill('Helsinki');
}
test('admin previews shift charges then issues the exact preview snapshot', async ({ page }) => {
  const calls = await setup(page); await fillInvoice(page);
  await expect(page.getByLabel('Completed cleaning month', { exact: true })).not.toBeChecked();
  await expect(page.getByLabel('Completion month', { exact: true })).toHaveCount(0);
  await expect(page.getByRole('textbox', { name: 'Invoice work orders', exact: true })).toBeVisible();
  await expect(page.getByLabel('Invoice from', { exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Issue invoice', exact: true })).toHaveCount(0);
  await page.getByRole('button', { name: 'Preview invoice', exact: true }).click(); await expect(page.getByRole('heading', { name: 'Invoice preview' })).toBeVisible();
  await expect(page.getByText('Net €150.00 · VAT €38.25 · Total €188.25')).toBeVisible();
  await page.getByRole('button', { name: 'Issue invoice', exact: true }).click(); await expect(page.getByRole('status')).toHaveText('Invoice INV-1 issued.');
  expect(calls.issues).toEqual([{ ...calls.previews[0], previewToken: 'bound-token' }]); await expect(page.getByRole('cell', { name: 'INV-1', exact: true })).toBeVisible();
});
test('changing filters invalidates a preview and its in-flight response', async ({ page }) => {
  const calls = await setup(page, { delayPreview: true }); await fillInvoice(page); await page.getByRole('button', { name: 'Preview invoice', exact: true }).click();
  await expect.poll(() => calls.previews.length).toBe(1); await page.getByLabel('Invoice to (inclusive)', { exact: true }).fill('2026-10-30');
  await expect(page.getByRole('button', { name: 'Preview invoice', exact: true })).not.toHaveAttribute('data-loading');
  await expect(page.getByRole('heading', { name: 'Invoice preview' })).toHaveCount(0); await expect(page.getByRole('button', { name: 'Issue invoice', exact: true })).toHaveCount(0); expect(calls.issues).toHaveLength(0);
});
test('preview exposes the real billing validation reason', async ({ page }) => {
  await setup(page, { failPreview: true }); await fillInvoice(page); await page.getByRole('button', { name: 'Preview invoice', exact: true }).click();
  await expect(page.getByRole('dialog').getByRole('alert').filter({ hasText: 'No pricing is configured' })).toHaveText('No pricing is configured for this billing period.'); await expect(page.getByRole('button', { name: 'Issue invoice', exact: true })).toHaveCount(0);
});
test('admin saves an effective monthly rate before VAT outside a checklist customer', async ({ page }) => {
  const calls = await setup(page); await page.goto('/admin/shifts/'); await shiftAction(page, 'Biweekly', 'Pricing');
  await page.getByRole('textbox', { name: 'Rate before VAT (€)', exact: true }).fill('150'); await page.getByRole('textbox', { name: 'Effective from', exact: true }).fill('2026-10-01');
  await page.getByRole('button', { name: 'Save price', exact: true }).click(); await expect(page.getByRole('dialog')).toHaveCount(0);
  expect(calls.pricing).toEqual([{ mode: 'Monthly', rateNet: 150, vatRatePercent: 25.5, effectiveFrom: '2026-10-01' }]);
});
test('monthly subtotal override is explicit and included in preview and issuance', async ({ page }) => {
  const calls = await setup(page); await fillInvoice(page);
  await page.getByText('Override a monthly subtotal', { exact: true }).click();
  await page.getByRole('textbox', { name: 'Override work order', exact: true }).click(); await page.getByRole('option', { name: 'Biweekly', exact: true }).click();
  await page.getByLabel('Override month', { exact: true }).fill('2026-10');
  await page.getByRole('textbox', { name: 'Monthly subtotal before VAT (€)', exact: true }).fill('150');
  await expect(page.getByRole('button', { name: 'Apply monthly override' })).toBeDisabled();
  await page.getByLabel('Monthly override reason', { exact: true }).fill('Full monthly fee agreed');
  await page.getByRole('button', { name: 'Apply monthly override' }).click();
  await page.getByRole('button', { name: 'Preview invoice', exact: true }).click(); await expect(page.getByRole('heading', { name: 'Invoice preview' })).toBeVisible();
  await page.getByRole('button', { name: 'Issue invoice', exact: true }).click(); await expect(page.getByRole('status')).toHaveText('Invoice INV-1 issued.');
  expect(calls.previews[0].monthlyOverrides).toEqual([{ shiftId: 'shift', month: '2026-10', amountNet: 150, reason: 'Full monthly fee agreed' }]);
  expect(calls.issues[0].monthlyOverrides).toEqual(calls.previews[0].monthlyOverrides);
});
test('company selection loads later pages and retries an initial data failure', async ({ page }) => {
  await setup(page); let attempts = 0; let fail = true;
  await page.route(/\/api\/v1\/admin\/companies\?/, route => {
    const url = new URL(route.request().url()); if (route.request().method() === 'OPTIONS') return route.fulfill({ headers });
    attempts++; if (fail) return route.fulfill({ status: 503, headers, json: {} });
    const skip = Number(url.searchParams.get('skip'));
    return route.fulfill({ headers, json: { total: 101, items: skip === 0 ? Array.from({ length: 100 }, (_, index) => ({ id: `c${index}`, name: `Company ${index}`, isActive: true })) : [{ id: 'company', name: 'Methehe', isActive: true, isPartnerEnabled: false }] } });
  });
  await page.goto('/admin/invoices/'); await expect(page.getByRole('button', { name: 'Retry loading invoice data' })).toBeVisible(); fail = false; const priorAttempts = attempts; await page.getByRole('button', { name: 'Retry loading invoice data' }).click();
  await page.getByRole('button', { name: 'New invoice', exact: true }).click();
  await page.getByRole('textbox', { name: 'Company', exact: true }).fill('Methehe'); await expect(page.getByRole('option', { name: 'Methehe', exact: true })).toBeVisible();
  expect(attempts - priorAttempts).toBe(2);
});

test('issuer settings save every company payment field and sample flag across reload', async ({ page }) => {
  await setup(page); let saved: any = { ...issuer, companyAddress: { ...issuer.companyAddress }, isSampleData: false }; const writes: any[] = [];
  await page.route(/\/api\/v1\/admin\/invoices\/issuer$/, route => {
    if (route.request().method() === 'OPTIONS') return route.fulfill({ headers });
    if (route.request().method() === 'PUT') { saved = route.request().postDataJSON(); writes.push(saved); }
    return route.fulfill({ headers, json: saved });
  });
  await page.goto('/admin/invoices/'); await page.keyboard.press('Escape'); await page.getByRole('button', { name: 'Company and payment details' }).click();
  const fields = { 'Issuer company name': 'New supplier', 'Business ID': '7654321-0', 'Issuer email': 'billing@example.test', 'Issuer phone': '+358401234567', IBAN: 'FI2112345600000785', BIC: 'NDEAFIHH', 'Issuer street address': 'New street 2', 'Issuer postal code': '00200', 'Issuer city': 'Espoo', 'Issuer country': 'FI', 'Payment terms (days)': '10', 'Default VAT (%)': '25.5' };
  for (const [label, value] of Object.entries(fields)) await page.getByRole('textbox', { name: label, exact: true }).fill(value);
  await page.getByRole('checkbox', { name: 'Sample issuer details' }).check(); await page.getByRole('button', { name: 'Save company details' }).click();
  await expect(page.getByRole('status')).toHaveText('Company and payment details saved.');
  expect(writes).toEqual([{ companyName: 'New supplier', businessId: '7654321-0', email: 'billing@example.test', phone: '+358401234567', bankAccountIBAN: 'FI2112345600000785', bankBic: 'NDEAFIHH', companyAddress: { street: 'New street 2', postalCode: '00200', city: 'Espoo', country: 'FI' }, paymentTermsDays: 10, defaultVatRatePercent: 25.5, isSampleData: true }]);
  await page.reload(); await page.keyboard.press('Escape'); await page.getByRole('button', { name: 'Company and payment details' }).click();
  for (const [label, value] of Object.entries(fields)) await expect(page.getByRole('textbox', { name: label, exact: true })).toHaveValue(value);
  await expect(page.getByRole('checkbox', { name: 'Sample issuer details' })).toBeChecked();
});

test('changing PDF language discards preview and uses the new language when issued', async ({ page }) => {
  const calls = await setup(page); await fillInvoice(page); await page.getByRole('button', { name: 'Preview invoice', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Invoice preview' })).toBeVisible();
  await page.keyboard.press('Escape'); await expect(page.getByRole('heading', { name: 'Invoice preview' })).toHaveCount(0); await page.getByRole('button', { name: 'New invoice', exact: true }).click();
  await page.getByRole('textbox', { name: 'PDF language', exact: true }).click(); await page.getByRole('option', { name: 'Swedish', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Invoice preview' })).toHaveCount(0); await expect(page.getByRole('button', { name: 'Issue invoice', exact: true })).toHaveCount(0);
  await page.getByRole('button', { name: 'Preview invoice', exact: true }).click(); await page.getByRole('button', { name: 'Issue invoice', exact: true }).click();
  await expect(page.getByRole('status')).toHaveText('Invoice INV-1 issued.'); expect(calls.previews.map(value => value.language)).toEqual(['en', 'sv']); expect(calls.issues[0].language).toBe('sv');
});

test('issuer details and invoice preview open as dialogs over the form', async ({ page }) => {
  await setup(page); await fillInvoice(page);
  await page.keyboard.press('Escape'); await page.getByRole('button', { name: 'Company and payment details' }).click();
  await expect(page.getByRole('dialog', { name: 'Invoice issuer' })).toBeVisible();
  await page.getByRole('button', { name: 'Save company details', exact: true }).click();
  await expect(page.getByRole('dialog', { name: 'Invoice issuer' })).toHaveCount(0); await expect(page.getByRole('status')).toHaveText('Company and payment details saved.');
  await page.getByRole('button', { name: 'New invoice', exact: true }).click(); await page.getByRole('button', { name: 'Preview invoice', exact: true }).click();
  await expect(page.getByRole('dialog', { name: 'Invoice preview' })).toBeVisible(); await expect(page.getByRole('button', { name: 'Issue invoice', exact: true })).toBeVisible();
  await page.keyboard.press('Escape'); await expect(page.getByRole('dialog', { name: 'Invoice preview' })).toHaveCount(0);
});

test('removing a monthly override invalidates preview and removes it from the next payload', async ({ page }) => {
  const calls = await setup(page); await fillInvoice(page); await page.getByText('Override a monthly subtotal', { exact: true }).click();
  await page.getByRole('textbox', { name: 'Override work order', exact: true }).click(); await page.getByRole('option', { name: 'Biweekly', exact: true }).click();
  await page.getByLabel('Override month', { exact: true }).fill('2026-10'); await page.getByRole('textbox', { name: 'Monthly subtotal before VAT (€)', exact: true }).fill('150'); await page.getByLabel('Monthly override reason', { exact: true }).fill('Agreed amount');
  await page.getByRole('button', { name: 'Apply monthly override' }).click(); await page.getByRole('button', { name: 'Preview invoice', exact: true }).click(); await expect(page.getByRole('heading', { name: 'Invoice preview' })).toBeVisible();
  await page.keyboard.press('Escape'); await expect(page.getByRole('heading', { name: 'Invoice preview' })).toHaveCount(0); await page.getByRole('button', { name: 'New invoice', exact: true }).click();
  await page.getByText('Override a monthly subtotal', { exact: true }).click(); await page.getByRole('button', { name: 'Remove override', exact: true }).click(); await expect(page.getByRole('heading', { name: 'Invoice preview' })).toHaveCount(0); await expect(page.getByRole('button', { name: 'Issue invoice', exact: true })).toHaveCount(0);
  await page.getByRole('button', { name: 'Preview invoice', exact: true }).click(); await expect(page.getByRole('heading', { name: 'Invoice preview' })).toBeVisible(); expect(calls.previews[0].monthlyOverrides).toHaveLength(1); expect(calls.previews[1].monthlyOverrides).toEqual([]);
});

test('invoice PDF downloads and paid or void actions refresh status with explicit void confirmation', async ({ page }) => {
  await setup(page); let status = 'Issued'; let reads = 0; const paid: any[] = []; let voids = 0; let downloads = 0;
  await page.route(/\/api\/v1\/admin\/invoices(?:\/invoice\/(?:pdf|mark-paid|void))?$/, route => {
    const request = route.request(); const path = new URL(request.url()).pathname;
    if (request.method() === 'OPTIONS') return route.fulfill({ headers });
    if (path.endsWith('/pdf')) { downloads++; return route.fulfill({ headers, contentType: 'application/pdf', body: '%PDF-1.4 synthetic invoice' }); }
    if (path.endsWith('/mark-paid')) { paid.push(request.postDataJSON()); status = 'Paid'; return route.fulfill({ status: 204, headers }); }
    if (path.endsWith('/void')) { voids++; status = 'Voided'; return route.fulfill({ status: 204, headers }); }
    reads++; return route.fulfill({ headers, json: [{ ...invoice, status }] });
  });
  await page.goto('/admin/invoices/'); const row = page.getByRole('row').filter({ has: page.getByRole('cell', { name: 'INV-1', exact: true }) });
  const download = page.waitForEvent('download'); await row.getByRole('button', { name: 'PDF', exact: true }).click(); expect((await download).suggestedFilename()).toBe('invoice-invoice.pdf'); expect(downloads).toBe(1);
  const before = reads; await row.getByRole('button', { name: 'Mark paid', exact: true }).click(); await expect(row.getByRole('cell', { name: 'Paid', exact: true })).toBeVisible(); expect(reads).toBeGreaterThan(before); expect(paid).toHaveLength(1); expect(Number.isFinite(Date.parse(paid[0].paidAtUtc))).toBe(true); await expect(row.getByRole('button', { name: 'Mark paid', exact: true })).toHaveCount(0);
  status = 'Issued'; await page.reload(); await expect(row.getByRole('button', { name: 'Void', exact: true })).toBeVisible();
  await row.getByRole('button', { name: 'Void', exact: true }).click();
  await answerConfirm(page, false, 'INV-1'); expect(voids).toBe(0); await expect(row.getByRole('cell', { name: 'Issued', exact: true })).toBeVisible();
  await row.getByRole('button', { name: 'Void', exact: true }).click();
  await answerConfirm(page, true); await expect(row.getByRole('cell', { name: 'Voided', exact: true })).toBeVisible(); expect(voids).toBe(1); await expect(row.getByRole('button', { name: 'Void', exact: true })).toHaveCount(0);
});

test('on-call occurrence price requires a reason and saves only that visit', async ({ page }) => {
  await setup(page); const writes: any[] = []; const visit = { startUtc: '2026-10-20T13:00:00Z', endUtc: '2026-10-20T15:00:00Z', assigneeIds: [] };
  await page.route(/\/api\/v1\/admin\/shifts(?:\/page)?(?:\?.*)?$/, route => route.fulfill({ headers, json: shiftsResponse([{ ...shift, schedule: { type: 4 } }], route.request().url()) }));
  await page.route(/\/api\/v1\/admin\/shifts\/shift\/(?:occurrences|occurrence-price)(?:\?.*)?$/, route => {
    if (route.request().method() === 'OPTIONS') return route.fulfill({ headers });
    if (route.request().method() === 'PUT') { writes.push(route.request().postDataJSON()); return route.fulfill({ headers, json: {} }); }
    return route.fulfill({ headers, json: [visit] });
  });
  await page.goto('/admin/shifts/'); await shiftAction(page, 'Biweekly', 'Visits'); await visitActionAt(page, 'Visit price');
  const dialog = page.getByRole('dialog').filter({ hasText: 'Visit price — Biweekly' });
  await dialog.getByRole('textbox', { name: 'Visit price before VAT (€)', exact: true }).fill('75'); await expect(dialog.getByRole('button', { name: 'Save price', exact: true })).toBeDisabled();
  await dialog.getByRole('textbox', { name: 'Reason for visit price override', exact: true }).fill('Extra cleaning requested'); await dialog.getByRole('button', { name: 'Save price', exact: true }).click(); await expect(dialog).toHaveCount(0);
  expect(writes).toEqual([{ occurrenceStartUtc: visit.startUtc, rateNet: 75, reason: 'Extra cleaning requested' }]);
});

test('hourly pricing shows history and saves VAT while cancelling edits sends no mutation', async ({ page }) => {
  const calls = await setup(page); const oldPlan = { mode: 'Monthly', rateNet: 150, vatRatePercent: 25.5, effectiveFrom: '2026-10-01' }; let plans = [oldPlan];
  await page.route(/\/api\/v1\/admin\/shifts\/shift\/pricing(?:\?.*)?$/, route => {
    if (route.request().method() === 'OPTIONS') return route.fulfill({ headers });
    if (route.request().method() === 'PUT') { const value = route.request().postDataJSON(); calls.pricing.push(value); plans = [...plans, value]; }
    return route.fulfill({ headers, json: { plans, overrides: [] } });
  });
  await page.goto('/admin/shifts/'); await shiftAction(page, 'Biweekly', 'Pricing'); let dialog = page.getByRole('dialog');
  await expect(dialog.getByRole('cell', { name: '€150.00', exact: true })).toBeVisible(); await dialog.getByRole('textbox', { name: 'Rate before VAT (€)', exact: true }).fill('999'); await dialog.getByRole('button', { name: 'Cancel', exact: true }).click(); expect(calls.pricing).toEqual([]);
  await shiftAction(page, 'Biweekly', 'Pricing'); dialog = page.getByRole('dialog'); await expect(dialog.getByRole('textbox', { name: 'Rate before VAT (€)', exact: true })).toHaveValue('150');
  await dialog.getByRole('textbox', { name: 'Pricing basis', exact: true }).click(); await page.getByRole('option', { name: 'Per scheduled hour', exact: true }).click(); await dialog.getByRole('textbox', { name: 'Rate before VAT (€)', exact: true }).fill('35'); await dialog.getByRole('textbox', { name: 'VAT (%)', exact: true }).fill('14'); await dialog.getByRole('textbox', { name: 'Effective from', exact: true }).fill('2026-11-01'); await dialog.getByRole('button', { name: 'Save price', exact: true }).click(); await expect(dialog).toHaveCount(0);
  expect(calls.pricing).toEqual([{ mode: 'Hourly', rateNet: 35, vatRatePercent: 14, effectiveFrom: '2026-11-01' }]); await shiftAction(page, 'Biweekly', 'Pricing'); await expect(page.getByRole('dialog').getByRole('cell', { name: '€35.00', exact: true })).toBeVisible(); await expect(page.getByRole('dialog').getByRole('cell', { name: '€150.00', exact: true })).toBeVisible();
});

test('a refused mark-paid explains the next step as a toast and in the list, and the list stays usable', async ({ page }) => {
  await setup(page);
  const MESSAGE = 'This invoice was voided, so it cannot be marked paid. Issue a new invoice for the amount that is still owed.';
  await page.route(/\/api\/v1\/admin\/invoices(?:\?.*)?$/, route => route.request().method() === 'OPTIONS' ? route.fulfill({ headers }) : route.fulfill({ headers, json: [invoice] }));
  await page.route(/\/mark-paid$/, route => {
    if (route.request().method() === 'OPTIONS') return route.fulfill({ headers });
    return route.fulfill({ status: 409, headers, json: { title: 'Invoice conflict', detail: MESSAGE } });
  });
  await page.goto('/admin/invoices/');
  const row = page.getByRole('row').filter({ has: page.getByRole('cell', { name: 'INV-1', exact: true }) });
  await row.getByRole('button', { name: 'Mark paid', exact: true }).click();
  await expect(page.getByText('Invoice action not completed').first()).toBeVisible();
  await expect(page.getByText(MESSAGE).first()).toBeVisible();
  await expect(row.getByRole('button', { name: 'Mark paid', exact: true })).toBeEnabled();
});
test('invoice history stays on the page and new invoices open in a dialog', async ({ page }) => {
  await setup(page); await page.goto('/admin/invoices/');
  await expect(page.getByRole('heading', { name: 'Issued invoices', exact: true })).toBeVisible();
  await expect(page.getByRole('dialog', { name: 'Create work order invoice' })).toHaveCount(0);
  await page.getByRole('button', { name: 'New invoice', exact: true }).click();
  await expect(page.getByRole('dialog', { name: 'Create work order invoice' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog', { name: 'Create work order invoice' })).toHaveCount(0);
  await expect(page.getByRole('heading', { name: 'Issued invoices', exact: true })).toBeVisible();
});

test('closing company details with Escape discards unsaved edits without saving', async ({ page }) => {
  await setup(page);
  let saves = 0;
  await page.route(/\/api\/v1\/admin\/invoices\/issuer$/, route => {
    if (route.request().method() === 'PUT') { saves++; return route.fulfill({ headers, json: route.request().postDataJSON() }); }
    return route.fulfill({ headers, json: issuer });
  });
  await page.goto('/admin/invoices/');
  await page.getByRole('button', { name: 'Company and payment details' }).click();
  const dialog = page.getByRole('dialog', { name: 'Invoice issuer' });
  await expect(dialog).toBeVisible();
  await dialog.getByRole('textbox', { name: 'IBAN', exact: true }).fill('FI00-UNSAVED');
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  expect(saves).toBe(0);
  // Reopening shows the last saved details, not the abandoned edit.
  await page.getByRole('button', { name: 'Company and payment details' }).click();
  const reopened = page.getByRole('dialog', { name: 'Invoice issuer' });
  await expect(reopened).toBeVisible();
  await expect(reopened.getByRole('textbox', { name: 'IBAN', exact: true })).toHaveValue(issuer.bankAccountIBAN);
  await expect(reopened.getByRole('textbox', { name: 'IBAN', exact: true })).not.toHaveValue('FI00-UNSAVED');
});


test('a failed invoice preview shows the reason as a toast and keeps the form for a retry', async ({ page }) => {
  await setup(page, { failPreview: true }); await fillInvoice(page);
  await page.getByRole('button', { name: 'Preview invoice', exact: true }).click();
  await expect(page.getByText('Invoice action not completed').first()).toBeVisible();
  await expect(page.getByText('No pricing is configured for this billing period.').first()).toBeVisible();
  await expect(page.getByRole('button', { name: 'Preview invoice', exact: true })).toBeEnabled();
});

test('a failed invoice issue shows the reason as a toast and the preview can be issued again', async ({ page }) => {
  await setup(page); await fillInvoice(page);
  const ISSUE_REFUSED = 'This invoice could not be issued because the billing address is incomplete. Complete the company details, then preview again.';
  let issues = 0;
  await page.route(/\/api\/v1\/admin\/invoices\/shifts$/, route => {
    if (route.request().method() === 'OPTIONS') return route.fulfill({ headers });
    issues++;
    return route.fulfill({ status: 409, headers, json: { title: 'Invoice conflict', detail: ISSUE_REFUSED } });
  });
  await page.getByRole('button', { name: 'Preview invoice', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Invoice preview' })).toBeVisible();
  await page.getByRole('button', { name: 'Issue invoice', exact: true }).click();
  await expect(page.getByText('Invoice action not completed').first()).toBeVisible();
  await expect(page.getByText(ISSUE_REFUSED).first()).toBeVisible();
  await expect(page.getByRole('button', { name: 'Issue invoice', exact: true })).toBeEnabled();
  expect(issues).toBe(1);
});

test('a refused void shows the reason as a toast and the invoice stays issued', async ({ page }) => {
  await setup(page);
  const VOID_REFUSED = 'This invoice was already sent to the customer, so it cannot be voided. Issue a credit note instead.';
  let voids = 0;
  await page.route(/\/api\/v1\/admin\/invoices(?:\?.*)?$/, route => {
    if (route.request().method() === 'OPTIONS') return route.fulfill({ headers });
    return route.fulfill({ headers, json: [invoice] });
  });
  await page.route(/\/api\/v1\/admin\/invoices\/[^/]+\/void$/, route => {
    if (route.request().method() === 'OPTIONS') return route.fulfill({ headers });
    voids++;
    return route.fulfill({ status: 409, headers, json: { title: 'Invoice conflict', detail: VOID_REFUSED } });
  });
  await page.goto('/admin/invoices/');
  const row = page.getByRole('row').filter({ has: page.getByRole('cell', { name: 'INV-1', exact: true }) });
  await row.getByRole('button', { name: 'Void', exact: true }).click();
  await answerConfirm(page, true);
  await expect(page.getByText('Invoice action not completed').first()).toBeVisible();
  await expect(page.getByText(VOID_REFUSED).first()).toBeVisible();
  await expect(row.getByRole('button', { name: 'Void', exact: true })).toBeEnabled();
  expect(voids).toBe(1);
});

// The server accepts payment terms of 0 to 120 days, so the form keeps the value in that range before saving.
test('payment terms above 120 days are brought back to 120 before saving', async ({ page }) => {
  await setup(page); let saved: any = { ...issuer, companyAddress: { ...issuer.companyAddress }, isSampleData: false }; const writes: any[] = [];
  await page.route(/\/api\/v1\/admin\/invoices\/issuer$/, route => {
    if (route.request().method() === 'OPTIONS') return route.fulfill({ headers });
    if (route.request().method() === 'PUT') { saved = route.request().postDataJSON(); writes.push(saved); }
    return route.fulfill({ headers, json: saved });
  });
  await page.goto('/admin/invoices/'); await page.keyboard.press('Escape'); await page.getByRole('button', { name: 'Company and payment details' }).click();
  const terms = page.getByRole('textbox', { name: 'Payment terms (days)', exact: true });
  await expect(page.getByRole('dialog', { name: 'Invoice issuer' }).getByText('0 to 120 days')).toBeVisible();
  await terms.fill('200'); await terms.blur();
  await expect(terms).toHaveValue('120');
  await page.getByRole('button', { name: 'Save company details' }).click();
  await expect(page.getByRole('status')).toHaveText('Company and payment details saved.');
  expect(writes[0].paymentTermsDays).toBe(120);
});

// U25 and U26: the address fields are named in words, and choosing a company fills in the billing address from its
// latest invoice, so it is not typed again every month. An address already typed is never replaced.
test('choosing a company fills in the billing address from its latest invoice', async ({ page }) => {
  await setupAdminMocks(page);
  const older = { ...invoice, id: 'older', invoiceNumber: 'INV-0', issueDate: '2026-09-01', billingAddress: { street: 'Old road 1', postalCode: '00200', city: 'Espoo', country: 'FI' } };
  const latest = { ...invoice, billingAddress: { street: 'Customer road 2', postalCode: '33100', city: 'Tampere', country: 'FI' } };
  await page.route(/\/api\/v1\/admin\//, route => {
    const path = new URL(route.request().url()).pathname;
    if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 200, headers });
    return route.fulfill({ headers, json: path.endsWith('/issuer') ? issuer : path.endsWith('/invoices') ? [older, latest] : path.endsWith('/companies') ? { items: [{ id: 'company', name: 'Methehe', isActive: true, isPartnerEnabled: false }, { id: 'new', name: 'Newcomer', isActive: true, isPartnerEnabled: false }], total: 2 } : isShiftsRoute(path) ? shiftsResponse([shift], route.request().url()) : path.endsWith('/tenant') ? { timeZoneId: 'Europe/Helsinki' } : [] });
  });
  await page.goto('/admin/invoices/');
  await page.getByRole('button', { name: 'New invoice', exact: true }).click();
  for (const name of ['Billing street address', 'Billing postal code', 'Billing city', 'Billing country']) await expect(page.getByRole('textbox', { name, exact: true })).toBeVisible();
  await expect(page.getByText(/Billing postalCode|Billing street$/)).toHaveCount(0);

  await page.getByRole('textbox', { name: 'Company', exact: true }).click(); await page.getByRole('option', { name: 'Methehe', exact: true }).click();
  await expect(page.getByRole('textbox', { name: 'Billing street address', exact: true })).toHaveValue('Customer road 2');
  await expect(page.getByRole('textbox', { name: 'Billing postal code', exact: true })).toHaveValue('33100');
  await expect(page.getByRole('textbox', { name: 'Billing city', exact: true })).toHaveValue('Tampere');
  await expect(page.getByTestId('billing-address-source')).toHaveText("Filled in from invoice INV-1. Change it if the customer's address has changed.");

  // A company without invoices starts empty; an address typed for it stays when the company is chosen again.
  await page.getByRole('textbox', { name: 'Company', exact: true }).click(); await page.getByRole('option', { name: 'Newcomer', exact: true }).click();
  await expect(page.getByRole('textbox', { name: 'Billing street address', exact: true })).toHaveValue('');
  await page.getByRole('textbox', { name: 'Billing street address', exact: true }).fill('Typed street 5');
  await page.getByRole('textbox', { name: 'Company', exact: true }).click(); await page.getByRole('option', { name: 'Methehe', exact: true }).click();
  await expect(page.getByRole('textbox', { name: 'Billing street address', exact: true })).toHaveValue('Typed street 5');
});
