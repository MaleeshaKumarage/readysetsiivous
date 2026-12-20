import { test, expect } from '@playwright/test';
import { setupAdminMocks } from './admin-helpers';
import { rowMenuButton, openRowMenu, closeRowMenu } from './row-menu-helpers';
import { buildScaleData, installScaleRoutes } from './admin-scale-data';

// Companies: Deactivate is a quiet text button rather than the loudest control in the row, and on a phone each
// row is a card whose actions stay on screen with no sideways scrolling. Runs on chromium-desktop and every phone project.

test('each company row keeps its actions in a ⋯ menu that stays on screen, with Deactivate last and in red', async ({ page }, testInfo) => {
  await setupAdminMocks(page);
  await installScaleRoutes(page, buildScaleData());
  await page.goto('/admin/companies/');
  const region = page.getByRole('region', { name: 'Companies table' });
  await expect(region.getByText('Company 02 Ltd')).toBeVisible({ timeout: 15000 });

  const row = region.getByRole('row').filter({ hasText: 'Company 02 Ltd' });
  const viewport = page.viewportSize()!;
  // The row's actions sit behind its ⋯ button, which stays on screen; Deactivate is last and set apart in red.
  const button = rowMenuButton(row);
  await button.scrollIntoViewIfNeeded();
  const box = (await button.boundingBox())!;
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width).toBeLessThanOrEqual(viewport.width);
  const menu = await openRowMenu(row);
  expect(await menu.getByRole('menuitem').allTextContents()).toEqual(['Open', 'Edit', 'Deactivate']);
  await expect(menu.getByRole('menuitem', { name: 'Deactivate', exact: true })).toHaveAttribute('data-danger', 'true');
  await closeRowMenu(page);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await expect(page.getByText('Scroll sideways to see all columns.')).toHaveCount(0);

  const businessId = row.getByText('1000001-1', { exact: true });
  // One line of text, not split at the dash.
  expect(await businessId.evaluate(el => { const range = document.createRange(); range.selectNodeContents(el); return new Set([...range.getClientRects()].map(r => Math.round(r.top))).size; })).toBe(1);

  if (testInfo.project.name !== 'chromium-desktop') {
    // The column name travels with each value, so a card still says what each value is.
    const label = await businessId.evaluate(el => getComputedStyle(el, '::before').content);
    expect(label).toContain('"Business ID"');
    // The label is visual only: the cell is still announced by its value alone.
    await expect(region.getByRole('cell', { name: '1000001-1', exact: true })).toBeVisible();
    // The header row stays for screen readers but takes no space on screen.
    expect(await region.locator('thead').evaluate(el => el.getBoundingClientRect().width)).toBeLessThanOrEqual(1);
  } else {
    await expect(region.getByRole('columnheader', { name: 'Business ID' })).toBeVisible();
  }
});

// Unslop pass: table headers are a quiet cream step with muted text instead of solid brand gold.
test('table headers are quiet, so the rows carry the attention', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'chromium-desktop' && testInfo.project.name !== 'mobile-touch', 'header style is shared; checked on the two required projects');
  await setupAdminMocks(page);
  await installScaleRoutes(page, buildScaleData());
  await page.goto('/admin/shifts/');
  const header = page.getByRole('region', { name: 'Work orders table' }).getByRole('columnheader', { name: 'Missing details' });
  await expect(header).toBeVisible({ timeout: 15000 });
  const style = await header.evaluate(el => { const s = getComputedStyle(el); return { bg: s.backgroundColor, color: s.color, weight: s.fontWeight }; });
  expect(style).toEqual({ bg: 'rgb(247, 244, 237)', color: 'rgb(90, 99, 131)', weight: '500' });
});
