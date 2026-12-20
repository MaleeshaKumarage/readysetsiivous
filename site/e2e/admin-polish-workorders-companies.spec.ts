import { test, expect } from '@playwright/test';
import { setupAdminMocks } from './admin-helpers';
import { buildScaleData, installScaleRoutes } from './admin-scale-data';

// Work orders and Companies: the shared page header, search and filters together on one white bar, and the Visits
// panel's drop-downs styled like the other office fields.

test('Work orders has the shared header and its search and filters on one bar; the count lives in the pager', async ({ page }) => {
  await setupAdminMocks(page); await installScaleRoutes(page, buildScaleData());
  await page.goto('/admin/shifts/');
  await expect(page.locator('.admin-page-header h1')).toHaveText('Work orders');
  await expect(page.locator('.admin-page-header')).not.toContainText('shown');
  const bar = page.getByRole('search', { name: 'Find work orders' });
  for (const name of ['Search work orders', 'Filter by customer', 'Filter by type']) await expect(bar.getByRole('textbox', { name, exact: true })).toBeVisible();
  await expect(page.getByRole('navigation', { name: 'Work orders pages' })).toContainText('Showing 1–25 of');
  // The search covers the address and the company, as its placeholder says.
  await bar.getByRole('textbox', { name: 'Search work orders', exact: true }).fill('00020');
  await expect(page.locator('tbody tr').first()).toContainText('00020');
  await bar.getByRole('textbox', { name: 'Search work orders', exact: true }).fill('Company 02');
  await expect(page.locator('tbody tr').first()).toContainText('Company 02');
});

test('Companies and Leads put their search on the same bar', async ({ page }) => {
  await setupAdminMocks(page); await installScaleRoutes(page, buildScaleData());
  await page.goto('/admin/companies/');
  await expect(page.getByRole('search', { name: 'Find customers' }).getByRole('textbox', { name: 'Search customers' })).toBeVisible();
  await page.route('**/api/v1/admin/leads**', route => route.fulfill({ headers: { 'Access-Control-Allow-Origin': '*' }, json: { items: [], total: 0 } }));
  await page.goto('/admin/leads/');
  const bar = page.getByRole('search', { name: 'Find leads' });
  await expect(bar.getByRole('textbox', { name: 'Search leads' })).toBeVisible();
  expect(await bar.evaluate(el => getComputedStyle(el).backgroundColor)).toBe('rgb(255, 255, 255)');
});

test('on a phone each filter takes the full width of the bar', async ({ page }, info) => {
  test.skip(info.project.name === 'chromium-desktop', 'Desktop shows the filters side by side.');
  await setupAdminMocks(page); await installScaleRoutes(page, buildScaleData());
  await page.goto('/admin/shifts/');
  const bar = page.getByRole('search', { name: 'Find work orders' });
  const barBox = (await bar.boundingBox())!;
  for (const name of ['Search work orders', 'Filter by customer', 'Filter by type']) {
    const box = (await bar.getByRole('textbox', { name, exact: true }).boundingBox())!;
    expect(box.width).toBeGreaterThan(barBox.width * 0.8);
  }
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});
