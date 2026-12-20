import { test, expect, type Page } from '@playwright/test';
import { setupAdminMocks } from './admin-helpers';
import { openRowMenu } from './row-menu-helpers';

const headers = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Methods': 'GET,POST,PUT,OPTIONS', 'Access-Control-Allow-Headers': 'Content-Type,Authorization' };
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64');

const employees = [
  { id: 'employee-a', firstName: 'Ana', lastName: 'Keeper', email: 'ana@example.test', role: 'employee', isActive: true, identitySyncPending: false, skills: [], serviceAreas: [], defaultHours: {} },
  { id: 'employee-b', firstName: 'Ben', lastName: 'Employee', email: 'ben@example.test', role: 'employee', isActive: true, identitySyncPending: false, skills: [], serviceAreas: [], defaultHours: {} },
];

const usageRows = [
  { id: 'usage-1', employeeId: 'employee-a', employeeName: 'Ana Keeper', locationId: 'loc-1', locationName: 'Main store', itemId: 'item-1', itemName: 'Keys', unit: 'pcs', quantity: 2, note: 'Spare set', takenUtc: '2026-11-03T08:30:00Z', photoIds: ['photo-1', 'photo-2'], photosPurged: false, version: 'v1' },
  { id: 'usage-2', employeeId: 'employee-b', employeeName: 'Ben Employee', locationId: 'loc-1', locationName: 'Main store', itemId: 'item-2', itemName: 'Bedsheets', unit: 'pcs', quantity: 4, note: '', takenUtc: '2026-05-02T08:30:00Z', photoIds: [], photosPurged: true, version: 'v1' },
];

async function setup(page: Page) {
  await setupAdminMocks(page, { authenticated: true });
  await page.route(/\/api\/v1\/admin\/employees(\?.*)?$/, route => route.fulfill({ headers, json: employees }));
  const state = { usageQueries: [] as string[], posts: [] as { url: string; body: any }[], locations: [{ id: 'loc-1', name: 'Main store', isActive: true, version: 'v1' }], items: [{ id: 'item-3', name: 'Mop heads', unit: 'pcs', isVerified: false, isActive: true, version: 'v7' }] as any[] };

  await page.route(/\/api\/v1\/admin\/inventory\/usage\/export(\?.*)?$/, route => route.fulfill({
    headers: { ...headers, 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': 'attachment; filename="inventory-2026-11-06.csv"' },
    body: '﻿"Taken (Helsinki)","Employee"\r\n"2026-11-03 10:30","Ana Keeper"\r\n',
  }));
  await page.route(/\/api\/v1\/admin\/inventory\/usage\/[^/]+\/photos\/[^/?]+(\?.*)?$/, route => route.fulfill({ headers, contentType: 'image/png', body: png }));
  await page.route(/\/api\/v1\/admin\/inventory\/usage(\?.*)?$/, route => {
    if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 200, headers });
    state.usageQueries.push(new URL(route.request().url()).search);
    return route.fulfill({ headers, json: usageRows });
  });
  await page.route(/\/api\/v1\/admin\/inventory\/locations(\?.*)?$/, async route => {
    if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 200, headers });
    if (route.request().method() === 'POST') {
      const body = route.request().postDataJSON();
      state.posts.push({ url: route.request().url(), body });
      if (String(body.name).toLowerCase() === 'main store') {
        return route.fulfill({ status: 409, headers, contentType: 'application/problem+json', json: { title: 'Inventory conflict', status: 409, detail: 'A location named "Main store" already exists. Choose another name, or reactivate the existing location.' } });
      }
      return route.fulfill({ headers, json: { id: 'loc-2', name: body.name, isActive: true, version: 'v1' } });
    }
    return route.fulfill({ headers, json: state.locations });
  });
  await page.route(/\/api\/v1\/admin\/inventory\/items\/[^/]+\/verify$/, async route => {
    if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 200, headers });
    state.posts.push({ url: route.request().url(), body: route.request().postDataJSON() });
    state.items = state.items.map(item => ({ ...item, isVerified: true }));
    return route.fulfill({ headers, json: state.items[0] });
  });
  await page.route(/\/api\/v1\/admin\/inventory\/items(\?.*)?$/, route => {
    if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 200, headers });
    return route.fulfill({ headers, json: state.items });
  });
  return state;
}


// Inventory and Agreements polish: the take log filters sit in the shared filter bar, each entry's photos and
// acknowledgment open from its ⋯ menu with the photo count shown as text, and the Actions column header is for screen
// readers only, as on every other list. Runs on chromium-desktop and mobile-touch.

test('inventory: filters in the filter bar, photos from the row menu, and a purged entry with no menu', async ({ page }, info) => {
  await setup(page);
  await page.goto('/admin/inventory/');
  const keys = page.getByRole('row').filter({ hasText: 'Keys' });
  await expect(keys).toBeVisible({ timeout: 15000 });
  if (info.project.name !== 'chromium-desktop') await page.evaluate(() => document.getElementById('mock-test-style')?.remove());

  const filters = page.getByRole('search', { name: 'Filter the take log' });
  for (const name of ['Employee', 'From', 'To']) await expect(filters.getByLabel(name, { exact: true }).first()).toBeVisible();
  await expect(filters.getByRole('button', { name: 'Apply' })).toBeVisible();
  await expect(filters.getByRole('button', { name: 'Export CSV' })).toBeVisible();

  await expect(keys.getByText('2 photos', { exact: true })).toBeVisible();
  await expect(keys.getByRole('button', { name: /^View/ })).toHaveCount(0);
  const menu = await openRowMenu(keys);
  expect(await menu.getByRole('menuitem').allTextContents()).toEqual(['View photos']);
  await menu.getByRole('menuitem', { name: 'View photos' }).click();
  await expect(page.getByRole('dialog').getByRole('img', { name: 'Keys photo 1' })).toBeVisible();
  await page.keyboard.press('Escape');

  const purged = page.getByRole('row').filter({ hasText: 'Bedsheets' });
  await expect(purged.getByText('Deleted', { exact: true })).toBeVisible();
  await expect(purged.getByRole('button', { name: /^Actions for / })).toHaveCount(0);
  await expect(page.getByRole('columnheader', { name: 'Actions' })).toBeAttached();
});

test('agreements: the Actions column header is for screen readers only', async ({ page }) => {
  await setupAdminMocks(page);
  await page.route('**/api/v1/admin/agreements**', route => route.fulfill({ headers, json: [{ id: 'agr-1', title: 'Cleaning contract', code: 'AG-1', status: 'Draft', isActive: true,
    signerCount: 1, signedCount: 0, createdUtc: '2026-10-01T00:00:00Z', hasSignedEvidence: false, companyId: 'company', companyName: 'Fixture Oy' }] }));
  await page.route('**/api/v1/admin/companies**', route => route.fulfill({ headers, json: { items: [{ id: 'company', name: 'Fixture Oy', isActive: true }], total: 1 } }));
  await page.goto('/admin/agreements/');
  await expect(page.getByRole('row').filter({ hasText: 'Cleaning contract' })).toBeVisible({ timeout: 15000 });
  const header = page.getByRole('columnheader', { name: 'Actions' });
  await expect(header).toBeAttached();
  expect(await header.locator('.admin-visually-hidden').count()).toBe(1);
});
