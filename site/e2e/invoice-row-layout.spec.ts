import { test, expect } from '@playwright/test';
import { setupAdminMocks } from './admin-helpers';
import { buildScaleData, installScaleRoutes } from './admin-scale-data';

// Issued invoices: each date stays on one line, status is a label, Void sits in line with the other actions, and on a
// phone each invoice is a card with nothing to scroll sideways. Runs on chromium-desktop and every phone project.

test('an issued invoice row reads cleanly and keeps its actions in one line', async ({ page }) => {
  await setupAdminMocks(page);
  await installScaleRoutes(page, buildScaleData());
  await page.goto('/admin/invoices/');
  const region = page.getByRole('region', { name: 'Issued invoices table' });
  const row = region.getByRole('row').filter({ hasText: '2026-0001' });
  await expect(row).toBeVisible({ timeout: 15000 });

  for (const date of ['2026-10-01', 'due 2026-11-01']) {
    const box = (await row.getByText(date, { exact: true }).boundingBox())!;
    expect(box.height).toBeLessThan(26);
  }
  await expect(row.getByRole('cell', { name: 'Issued', exact: true })).toBeVisible();
  await expect(row.locator('.mantine-Badge-root').filter({ hasText: /^Issued$/ })).toBeVisible();
  await expect(region.getByRole('row').filter({ hasText: '2026-0002' }).locator('.mantine-Badge-root').filter({ hasText: /^Paid$/ })).toBeVisible();

  const markPaid = (await row.getByRole('button', { name: 'Mark paid', exact: true }).boundingBox())!;
  const voidButton = (await row.getByRole('button', { name: 'Void', exact: true }).boundingBox())!;
  expect(Math.abs(markPaid.y - voidButton.y)).toBeLessThan(2);
  expect(voidButton.x + voidButton.width).toBeLessThanOrEqual(page.viewportSize()!.width);

  // The sample label is dark text on a pale tint, not white on bright orange.
  const sample = row.getByText('Sample issuer details', { exact: true });
  await expect(sample).toBeVisible();
  expect(await sample.evaluate(el => getComputedStyle(el.closest('.mantine-Badge-root')!).color)).toBe('rgb(154, 58, 6)');

  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
});
