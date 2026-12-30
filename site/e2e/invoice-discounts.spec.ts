import { test, expect, type Page } from '@playwright/test';
import { setupAdminMocks } from './admin-helpers';

const headers = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Methods': 'GET,POST,PUT,OPTIONS', 'Access-Control-Allow-Headers': 'Authorization,Content-Type' };
const issuer = { companyName: 'Supplier', businessId: '123', companyAddress: { street: 'Street', postalCode: '00100', city: 'Helsinki', country: 'FI' }, email: 'supplier@example.test', phone: '', bankAccountIBAN: 'FI123', bankBic: 'BIC', paymentTermsDays: 14, defaultVatRatePercent: 25.5 };
const shift = { id: 'shift', companyId: 'company', branchId: 'branch', name: 'Office cleaning', isActive: true, validFrom: '2026-10-01', schedule: { type: 3 } };
const round = (value: number) => Math.round(value * 100) / 100;

type Discount = { type: 'Percent' | 'Amount'; value: number; label?: string };
type Line = Record<string, any> & { lineKey: string; netAmount: number };

// The same order as the server: line discounts first, then the invoice discount shared over the lines, then VAT per line.
function discounted(lines: Line[], lineDiscounts: (Discount & { lineKey: string })[], whole: Discount | null | undefined, dropped: string[]) {
  for (const discount of lineDiscounts) {
    const line = lines.find(item => item.lineKey === discount.lineKey);
    if (!line) { dropped.push(discount.lineKey); continue; }
    const off = discount.type === 'Percent' ? round(line.netAmount * discount.value / 100) : discount.value;
    Object.assign(line, { netBeforeDiscount: line.netAmount, discountType: discount.type, discountValue: discount.value, discountLabel: discount.label ?? null, discountAmount: off, netAmount: round(line.netAmount - off) });
  }
  let invoiceDiscount = null;
  if (whole) {
    const subtotal = lines.reduce((sum, line) => sum + line.netAmount, 0);
    const off = whole.type === 'Percent' ? round(subtotal * whole.value / 100) : whole.value;
    let left = off;
    lines.forEach((line, index) => {
      const share = index === lines.length - 1 ? round(left) : Math.floor(off * line.netAmount / subtotal * 100) / 100;
      left -= share;
      Object.assign(line, { netBeforeDiscount: line.netBeforeDiscount ?? line.netAmount, invoiceDiscountShare: share, netAmount: round(line.netAmount - share) });
    });
    invoiceDiscount = { ...whole, label: whole.label ?? null, amount: off };
  }
  for (const line of lines) { line.vatAmount = round(line.netAmount * 0.255); line.total = round(line.netAmount + line.vatAmount); }
  const net = round(lines.reduce((sum, line) => sum + line.netAmount, 0)); const vat = round(lines.reduce((sum, line) => sum + line.vatAmount, 0));
  return { lines, invoiceDiscount, total: { net, vat, gross: round(net + vat) } };
}

function shiftPreview(input: any, withVisitLine = true) {
  const extras: { description: string; quantity: number; unitPriceNet: number }[] = input?.extraLines ?? [];
  const lines: Line[] = [
    ...(withVisitLine ? [{ lineKey: 'visits', shiftId: 'shift', shiftName: 'Office cleaning', branchName: 'Main', branchId: 'branch', hours: 8, occurrences: 4, pricingMode: 'PerOccurrence', quantity: 4, unitPriceNet: 80, netAmount: 320, periodFrom: '2026-10-01', periodTo: '2026-10-31', description: '4 visits', vatRatePercent: 25.5 }] : []),
    ...extras.map((line, index) => ({ lineKey: `extra:${index}`, description: line.description, pricingMode: 'Manual', quantity: line.quantity, unitPriceNet: line.unitPriceNet, netAmount: round(line.quantity * line.unitPriceNet), vatRatePercent: 25.5 })),
  ];
  const dropped: string[] = [];
  const result = discounted(lines, input?.lineDiscounts ?? [], input?.invoiceDiscount, dropped);
  return { id: 'draft', invoiceNumber: '', issuer, customer: { name: 'Methehe' }, companyId: 'company', periodFrom: '2026-10-01', periodTo: '2026-10-31',
    issueDate: '2026-11-01', dueDate: '2026-11-15', status: 'Draft', previewToken: `token-${JSON.stringify([input?.lineDiscounts, input?.invoiceDiscount, extras.length])}`,
    lines: result.lines, total: result.total, discount: result.invoiceDiscount, droppedDiscountKeys: dropped, unstartedVisits: [] };
}

function manualPreview(input: any) {
  const lines: Line[] = input.lines.map((row: any, index: number) => ({ lineKey: `manual-${String(index + 1).padStart(3, '0')}`, description: row.description, quantity: row.quantity, unitPriceNet: row.unitPriceNet, netAmount: round(row.quantity * row.unitPriceNet), vatRatePercent: 25.5 }));
  const lineDiscounts = input.lines.flatMap((row: any, index: number) => row.discount ? [{ ...row.discount, lineKey: lines[index].lineKey }] : []);
  const result = discounted(lines, lineDiscounts, input.invoiceDiscount, []);
  return { id: 'draft', invoiceNumber: '', issuer, customer: { name: 'Methehe' }, companyId: 'company', issueDate: '2026-11-01', dueDate: '2026-11-15', status: 'Draft',
    previewToken: 'manual-token', lines: result.lines, total: result.total, discount: result.invoiceDiscount };
}

async function setup(page: Page, options: { visitLine?: (call: number) => boolean } = {}) {
  await setupAdminMocks(page);
  const calls = { previews: [] as any[], issues: [] as any[], manualPreviews: [] as any[], manualIssues: [] as any[] };
  await page.route(/\/api\/v1\/admin\//, async route => {
    const request = route.request(); const path = new URL(request.url()).pathname;
    if (request.method() === 'OPTIONS') return route.fulfill({ status: 200, headers });
    const body = request.postData() ? request.postDataJSON() : undefined;
    if (path.endsWith('/shift-preview')) { calls.previews.push(body); return route.fulfill({ headers, json: shiftPreview(body, options.visitLine?.(calls.previews.length) ?? true) }); }
    if (path.endsWith('/invoices/shifts')) { calls.issues.push(body); return route.fulfill({ headers, json: { ...shiftPreview(body, options.visitLine?.(calls.previews.length) ?? true), id: 'invoice', invoiceNumber: 'INV-1', status: 'Issued' } }); }
    if (path.endsWith('/manual-preview')) { calls.manualPreviews.push(body); return route.fulfill({ headers, json: manualPreview(body) }); }
    if (path.endsWith('/invoices/manual')) { calls.manualIssues.push(body); return route.fulfill({ headers, json: { ...manualPreview(body), id: 'manual', invoiceNumber: 'INV-2', status: 'Issued' } }); }
    return route.fulfill({ headers, json: path.endsWith('/issuer') ? issuer : path.endsWith('/invoices') ? [] : path.endsWith('/companies') ? { items: [{ id: 'company', name: 'Methehe', isActive: true, isPartnerEnabled: false }], total: 1 } : path.endsWith('/shifts') ? [shift] : path.endsWith('/tenant') ? { timeZoneId: 'Europe/Helsinki' } : [] });
  });
  return calls;
}

async function fillCustomer(page: Page) {
  await page.getByRole('textbox', { name: 'Customer', exact: true }).click(); await page.getByRole('option', { name: 'Methehe', exact: true }).click();
}
async function fillAddress(page: Page) {
  await page.getByRole('textbox', { name: 'Billing street address', exact: true }).fill('Customer street'); await page.getByRole('textbox', { name: 'Billing postal code', exact: true }).fill('00100'); await page.getByRole('textbox', { name: 'Billing city', exact: true }).fill('Helsinki');
}
async function previewWorkOrderInvoice(page: Page) {
  await page.goto('/admin/invoices/');
  await page.getByRole('button', { name: 'New invoice', exact: true }).click();
  await fillCustomer(page);
  await page.getByRole('textbox', { name: 'Invoice work orders', exact: true }).click(); await page.getByRole('option', { name: 'Office cleaning', exact: true }).click(); await page.keyboard.press('Escape');
  await page.getByLabel('Invoice from', { exact: true }).fill('2026-10-01'); await page.getByLabel('Invoice to (inclusive)', { exact: true }).fill('2026-10-31');
  await fillAddress(page);
  await page.getByRole('button', { name: 'Preview invoice', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Invoice preview' })).toBeVisible();
}
async function addLineDiscount(page: Page, line: string, value: string, options: { euros?: boolean; label?: string } = {}) {
  await page.getByRole('button', { name: `Add discount on ${line}`, exact: true }).click();
  const editor = page.getByTestId('line-discount-editor');
  await expect(editor).toBeVisible();
  if (options.euros) await editor.getByText('€', { exact: true }).click();
  await editor.getByRole('textbox', { name: options.euros ? 'Discount before VAT (€)' : 'Discount (%)' }).fill(value);
  if (options.label) await editor.getByRole('textbox', { name: 'Label on invoice (optional)' }).fill(options.label);
  await editor.getByRole('button', { name: 'Apply discount', exact: true }).click();
  await expect(editor).toBeHidden();
}
async function addInvoiceDiscount(page: Page, value: string, euros = false) {
  await page.getByText('Discount on the whole invoice', { exact: true }).click();
  const editor = page.getByTestId('invoice-discount-editor');
  if (euros) await editor.getByText('€', { exact: true }).click();
  await editor.getByRole('textbox', { name: euros ? 'Discount before VAT (€)' : 'Discount (%)' }).fill(value);
  await editor.getByRole('button', { name: 'Apply discount', exact: true }).click();
}

test('a line discount and a whole-invoice discount lower the totals and are sent when issuing', async ({ page }) => {
  const calls = await setup(page); await previewWorkOrderInvoice(page);
  await expect(page.getByText('Net €320.00 · VAT €81.60 · Total €401.60')).toBeVisible();
  await addLineDiscount(page, 'Office cleaning', '10', { label: 'Regular customer' });
  await expect(page.getByTestId('line-discount')).toHaveText('−10 % · −€32.00');
  await expect(page.getByText('Regular customer', { exact: true })).toBeVisible();
  await expect(page.getByText('Net €288.00 · VAT €73.44 · Total €361.44')).toBeVisible();
  await expect(page.getByTestId('total-before-discounts')).toContainText('€320.00');
  await expect(page.getByTestId('total-line-discounts')).toContainText('−€32.00');

  await addInvoiceDiscount(page, '5');
  await expect(page.getByTestId('total-invoice-discount')).toContainText('Invoice discount (5 %)');
  await expect(page.getByTestId('total-invoice-discount')).toContainText('−€14.40');
  await expect(page.getByText('Net €273.60 · VAT €69.77 · Total €343.37')).toBeVisible();
  if (process.env.INVOICE_DISCOUNT_QA_OUTPUT) await page.getByRole('dialog').screenshot({ path: `${process.env.INVOICE_DISCOUNT_QA_OUTPUT}/discount-preview-${test.info().project.name}.png` });

  await page.getByRole('button', { name: 'Issue invoice', exact: true }).click();
  await expect(page.getByRole('status')).toHaveText('Invoice INV-1 issued.');
  expect(calls.issues[0].lineDiscounts).toEqual([{ lineKey: 'visits', type: 'Percent', value: 10, label: 'Regular customer' }]);
  expect(calls.issues[0].invoiceDiscount).toEqual({ type: 'Percent', value: 5 });
});

test('a line discount can be changed to euros and removed again', async ({ page }) => {
  const calls = await setup(page); await previewWorkOrderInvoice(page);
  await addLineDiscount(page, 'Office cleaning', '20', { euros: true });
  await expect(page.getByTestId('line-discount')).toHaveText('−€20.00');
  await expect(page.getByText('Net €300.00 · VAT €76.50 · Total €376.50')).toBeVisible();
  await page.getByRole('button', { name: 'Change discount on Office cleaning', exact: true }).click();
  await page.getByTestId('line-discount-editor').getByRole('button', { name: 'Remove discount', exact: true }).click();
  await expect(page.getByTestId('line-discount')).toHaveCount(0);
  await expect(page.getByText('Net €320.00 · VAT €81.60 · Total €401.60')).toBeVisible();
  await expect(page.getByTestId('total-before-discounts')).toHaveCount(0);
  expect(calls.previews.at(-1).lineDiscounts).toEqual([]);
});

test('an out-of-range percentage is refused before anything is sent', async ({ page }) => {
  const calls = await setup(page); await previewWorkOrderInvoice(page);
  await page.getByRole('button', { name: 'Add discount on Office cleaning', exact: true }).click();
  const editor = page.getByTestId('line-discount-editor');
  for (const value of ['0', '150']) {
    await editor.getByRole('textbox', { name: 'Discount (%)' }).fill(value);
    await editor.getByRole('button', { name: 'Apply discount', exact: true }).click();
    await expect(editor.getByRole('alert')).toHaveText('Enter a percentage from 0.01 to 100.');
  }
  expect(calls.previews).toHaveLength(1);
});

test('an additional line keeps its discount when an earlier additional line is removed', async ({ page }) => {
  const calls = await setup(page); await previewWorkOrderInvoice(page);
  const lines = page.getByLabel('Additional lines', { exact: true });
  for (const [description, price] of [['Window washing', '40'], ['Supplies', '25']]) {
    await lines.getByRole('textbox', { name: 'Line description', exact: true }).fill(description);
    await lines.getByRole('textbox', { name: 'Price before VAT (€)', exact: true }).fill(price);
    await lines.getByRole('button', { name: 'Add line', exact: true }).click();
    await expect(lines.getByText(new RegExp(`^${description} ·`))).toBeVisible();
  }
  await addLineDiscount(page, 'Supplies', '5', { euros: true });
  await expect(page.getByText('Net €380.00')).toBeVisible();
  await lines.getByRole('button', { name: 'Remove line Window washing', exact: true }).click();
  await expect(page.getByText('Net €340.00 · VAT €86.70 · Total €426.70')).toBeVisible();
  expect(calls.previews.at(-1).lineDiscounts).toEqual([{ lineKey: 'extra:0', type: 'Amount', value: 5 }]);
  await expect(page.getByTestId('line-discount')).toHaveText('−€5.00');
});

test('a discount whose line left the preview is removed and not sent when issuing', async ({ page }) => {
  // The visit line disappears from the third preview on, as when its only visit is unticked.
  const calls = await setup(page, { visitLine: call => call < 3 }); await previewWorkOrderInvoice(page);
  await addLineDiscount(page, 'Office cleaning', '10');
  const lines = page.getByLabel('Additional lines', { exact: true });
  await lines.getByRole('textbox', { name: 'Line description', exact: true }).fill('Supplies');
  await lines.getByRole('textbox', { name: 'Price before VAT (€)', exact: true }).fill('25');
  await lines.getByRole('button', { name: 'Add line', exact: true }).click();
  await expect(page.getByText('A line discount was removed because its line is no longer on the invoice.')).toBeVisible();
  await page.getByRole('button', { name: 'Issue invoice', exact: true }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Invoice INV-1 issued.' })).toBeVisible();
  expect(calls.issues[0].lineDiscounts).toEqual([]);
});

test('a manual invoice takes a row discount and a euro discount on the whole invoice', async ({ page }) => {
  const calls = await setup(page);
  await page.goto('/admin/invoices/');
  await page.getByRole('button', { name: 'New invoice', exact: true }).click();
  await page.getByRole('textbox', { name: 'Invoice type', exact: true }).click(); await page.getByRole('option', { name: 'Manual invoice', exact: true }).click();
  await fillCustomer(page); await fillAddress(page);
  await page.getByRole('textbox', { name: 'Row 1 description', exact: true }).fill('Agreed service');
  await page.getByRole('textbox', { name: 'Row 1 unit price before VAT (€)', exact: true }).fill('100');
  await page.getByRole('button', { name: 'Preview invoice', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Invoice preview' })).toBeVisible();
  await addLineDiscount(page, 'Agreed service', '25');
  await expect(page.getByText('Net €75.00 · VAT €19.13 · Total €94.13')).toBeVisible();
  await addInvoiceDiscount(page, '5', true);
  await expect(page.getByText('Net €70.00 · VAT €17.85 · Total €87.85')).toBeVisible();
  await page.getByRole('button', { name: 'Issue invoice', exact: true }).click();
  await expect(page.getByRole('status')).toHaveText('Invoice INV-2 issued.');
  expect(calls.manualIssues[0].lines[0].discount).toEqual({ type: 'Percent', value: 25 });
  expect(calls.manualIssues[0].invoiceDiscount).toEqual({ type: 'Amount', value: 5 });
  // Every preview of one manual invoice keeps its submission, so a retried issue returns the same invoice.
  expect(new Set(calls.manualPreviews.map(body => body.submissionId)).size).toBe(1);
});
