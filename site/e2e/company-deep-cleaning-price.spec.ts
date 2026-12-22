import { test, expect, type Page } from '@playwright/test';
import { setupAdminMocks } from './admin-helpers';

// Each company sets what a deep clean adds to a visit. Until it is set, the company's visits cannot be made Deep.
const headers = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Methods': 'GET, POST, PUT, OPTIONS', 'Access-Control-Allow-Headers': 'Content-Type, Authorization' };
const CUSTOMER = '11111111-1111-4111-8111-111111111111';

async function mockCompany(page: Page, price: number | null, refuse = false, superDeepPrice: number | null = null) {
  await setupAdminMocks(page);
  const writes: { path: string; body: unknown }[] = [];
  await page.route('**/api/v1/admin/**', async route => {
    const request = route.request();
    if (request.method() === 'OPTIONS') return route.fulfill({ status: 200, headers });
    const path = new URL(request.url()).pathname;
    if (path === `/api/v1/admin/companies/${CUSTOMER}/deep-cleaning-price` && request.method() === 'PUT') {
      writes.push({ path, body: request.postDataJSON() });
      if (refuse) return route.fulfill({ status: 400, headers, json: { detail: 'The deep cleaning price must be between 0 and 10000 euros.' } });
      return route.fulfill({ headers, json: { id: CUSTOMER, name: 'Acme Oy', isActive: true, deepCleaningPriceNet: (request.postDataJSON() as { priceNet: number | null }).priceNet } });
    }
    if (path === `/api/v1/admin/companies/${CUSTOMER}/super-deep-cleaning-price` && request.method() === 'PUT') {
      writes.push({ path, body: request.postDataJSON() });
      return route.fulfill({ headers, json: { id: CUSTOMER, name: 'Acme Oy', isActive: true, superDeepCleaningPriceNet: (request.postDataJSON() as { priceNet: number | null }).priceNet } });
    }
    if (path === `/api/v1/admin/companies/${CUSTOMER}`) return route.fulfill({ headers, json: {
      company: { id: CUSTOMER, name: 'Acme Oy', businessId: '1234567-8', isActive: true, isPartnerEnabled: false, deepCleaningPriceNet: price, superDeepCleaningPriceNet: superDeepPrice }, branches: [] } });
    if (/\/api\/v1\/admin\/(agreements|shifts|invoices)$/.test(path)) return route.fulfill({ headers, json: [] });
    return route.fallback();
  });
  await page.goto(`/admin/companies/customer/?id=${CUSTOMER}`);
  return writes;
}

test('a company without a deep price says its visits cannot be Deep, and saving a price sends it', async ({ page }) => {
  const writes = await mockCompany(page, null);
  const form = page.getByRole('form', { name: 'Deep cleaning price', exact: true });
  const input = form.getByLabel('Deep cleaning price, excl. VAT (€)');
  await expect(input).toHaveValue('');
  await expect(form.getByText(/Not set: this customer's visits cannot be made Deep yet\./)).toBeVisible();
  await expect(form.getByText(/a €45\.00 visit with a €15\.00 deep price is billed €60\.00/)).toBeVisible();
  await input.fill('15');
  await form.getByRole('button', { name: 'Save deep price' }).click();
  await expect(page.getByText('Deep cleaning price saved: €15.00 excl. VAT is added to each visit made Deep from now on.')).toBeVisible();
  expect(writes).toEqual([{ path: `/api/v1/admin/companies/${CUSTOMER}/deep-cleaning-price`, body: { priceNet: 15 } }]);
});

test('a set deep price is shown and can be cleared', async ({ page }) => {
  const writes = await mockCompany(page, 20);
  const form = page.getByRole('form', { name: 'Deep cleaning price', exact: true });
  const input = form.getByLabel('Deep cleaning price, excl. VAT (€)');
  await expect(input).toHaveValue('20');
  await expect(form.getByText(/Not set/)).toHaveCount(0);
  await input.fill('');
  await form.getByRole('button', { name: 'Save deep price' }).click();
  await expect(page.getByText('Deep cleaning price removed. Visits cannot be made Deep until a price is set.')).toBeVisible();
  expect(writes.map(write => write.body)).toEqual([{ priceNet: null }]);
});

test('a refused deep price save shows the server reason', async ({ page }) => {
  await mockCompany(page, null, true);
  const form = page.getByRole('form', { name: 'Deep cleaning price', exact: true });
  await form.getByLabel('Deep cleaning price, excl. VAT (€)').fill('12.5');
  await form.getByRole('button', { name: 'Save deep price' }).click();
  await expect(page.getByText('The deep cleaning price must be between 0 and 10000 euros.')).toBeVisible();
});

// Super deep cleaning has its own company price beside the deep one, set and cleared the same way.
test('a company sets its super deep price apart from its deep price', async ({ page }) => {
  const writes = await mockCompany(page, 15, false, null);
  const deep = page.getByRole('form', { name: 'Deep cleaning price', exact: true });
  const superDeep = page.getByRole('form', { name: 'Super deep cleaning price', exact: true });
  await expect(deep.getByLabel('Deep cleaning price, excl. VAT (€)')).toHaveValue('15');
  const input = superDeep.getByLabel('Super deep cleaning price, excl. VAT (€)');
  await expect(input).toHaveValue('');
  await expect(superDeep.getByText(/Not set: this (customer|company)'s visits cannot be made Super deep yet\./)).toBeVisible();
  await input.fill('35');
  await superDeep.getByRole('button', { name: 'Save super deep price' }).click();
  await expect(page.getByText('Super deep cleaning price saved: €35.00 excl. VAT is added to each visit made Super deep from now on.')).toBeVisible();
  expect(writes).toEqual([{ path: `/api/v1/admin/companies/${CUSTOMER}/super-deep-cleaning-price`, body: { priceNet: 35 } }]);
});

test('a set super deep price is shown and can be cleared', async ({ page }) => {
  const writes = await mockCompany(page, null, false, 40);
  const superDeep = page.getByRole('form', { name: 'Super deep cleaning price', exact: true });
  const input = superDeep.getByLabel('Super deep cleaning price, excl. VAT (€)');
  await expect(input).toHaveValue('40');
  await input.fill('');
  await superDeep.getByRole('button', { name: 'Save super deep price' }).click();
  await expect(page.getByText('Super deep cleaning price removed. Visits cannot be made Super deep until a price is set.')).toBeVisible();
  expect(writes.map(write => write.body)).toEqual([{ priceNet: null }]);
});
