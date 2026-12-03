import { test, expect } from '@playwright/test';
import { setupAdminMocks } from './admin-helpers';
import { buildScaleData, installScaleRoutes } from './admin-scale-data';

// Work orders: missing details read as amber warnings (not brand gold), the column has a visible header, and a work
// order with no visits says so instead of drawing an empty ring. Runs on chromium-desktop and mobile-touch.

test('missing details are warnings under a named column, and an empty visit count is spelled out', async ({ page }) => {
  await setupAdminMocks(page);
  await installScaleRoutes(page, buildScaleData());
  // No visits yet for any work order.
  await page.route(/\/api\/v1\/admin\/shifts\/[^/]+\/occurrences/, route => route.fulfill({ headers: { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*' }, json: [] }));
  await page.goto('/admin/shifts/');
  const region = page.getByRole('region', { name: 'Work orders table' });
  await expect(region.getByRole('columnheader', { name: 'Missing details' })).toHaveText('Missing details', { timeout: 15000 });

  const warning = region.getByText('Missing price', { exact: true }).first();
  await expect(warning).toBeVisible();
  // Amber text (Tailwind amber-800), not the navy-on-gold of the table header.
  expect(await warning.evaluate(el => getComputedStyle(el).color)).toBe('rgb(146, 64, 14)');
  await expect(warning.locator('svg')).toHaveAttribute('aria-hidden', 'true');
  await expect(region.getByText('No visits yet').first()).toBeVisible();
});
