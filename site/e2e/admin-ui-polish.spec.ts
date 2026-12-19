import { test, expect, type Page } from '@playwright/test';
import { setupAdminMocks } from './admin-helpers';
import { buildScaleData, installScaleRoutes } from './admin-scale-data';

// Shared office polish: pages fade in, tables sit on a white card with a clear row highlight, dashboard tiles show an
// icon and mark waiting work, and an empty list is a calm card instead of a stray line.

const headers = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*', 'Access-Control-Allow-Methods': 'GET,OPTIONS' };
const animations = (page: Page, selector: string) => page.locator(selector).first()
  .evaluate(el => el.getAnimations().map(a => (a as CSSAnimation).animationName));

test('each office page fades in when it opens, and not at all with reduce motion', async ({ page }) => {
  await setupAdminMocks(page);
  await page.goto('/admin/');
  await expect(page.locator('.admin-page')).toHaveCount(1);
  // The fade is short; it has either just run or is running.
  const names = await animations(page, '.admin-page');
  expect(names.length === 0 || names.includes('admin-page-in')).toBe(true);
  expect(await page.locator('.admin-page').evaluate(el => getComputedStyle(el).animationName)).toBe('admin-page-in');

  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.reload();
  await expect(page.locator('.admin-page')).toHaveCount(1);
  expect(await page.locator('.admin-page').evaluate(el => getComputedStyle(el).animationName)).toBe('none');
});

test('a desktop table is a white card without stripes, and the row under the pointer is highlighted', async ({ page }, info) => {
  test.skip(info.project.name !== 'chromium-desktop', 'Phones show each row as a card instead.');
  await setupAdminMocks(page); await installScaleRoutes(page, buildScaleData());
  await page.goto('/admin/companies/');
  const table = page.locator('table').first();
  await expect(table.locator('tbody tr').nth(2)).toBeVisible({ timeout: 15000 });
  const card = page.locator('.mantine-TableScrollContainer-scrollContainer').first();
  const style = await card.evaluate(el => { const s = getComputedStyle(el); return { bg: s.backgroundColor, radius: s.borderTopLeftRadius, shadow: s.boxShadow }; });
  expect(style.bg).toBe('rgb(255, 255, 255)');
  expect(style.radius).toBe('14px');
  expect(style.shadow).not.toBe('none');
  const rowBg = (n: number) => table.locator('tbody tr').nth(n).evaluate(el => getComputedStyle(el).backgroundColor);
  // No zebra stripes: neighbouring rows look the same.
  expect(await rowBg(0)).toBe(await rowBg(1));
  await table.locator('tbody tr').nth(1).hover();
  await expect.poll(() => rowBg(1)).not.toBe(await rowBg(2));
});

test('dashboard tiles have an icon, and a tile with work waiting is marked; loading counts shimmer', async ({ page }) => {
  await setupAdminMocks(page);
  let release!: () => void;
  const held = new Promise<void>(resolve => { release = resolve; });
  await page.route(/\/api\/v1\/admin\/work-queue\?/, async route => { await held; await route.fulfill({ headers, json: { items: [], total: 0, counts: { 'needs-action': 4, scheduled: 18 } } }); });
  await page.route(/\/api\/v1\/me\/inbox/, route => route.fulfill({ headers, json: { unread: 0, items: [] } }));
  await page.goto('/admin/');
  const tile = (label: string) => page.locator('.admin-stat').filter({ hasText: label });
  await expect(tile('Visits needing action').locator('.admin-stat-value')).toHaveAttribute('data-loading', 'true');
  release();
  await expect(tile('Visits needing action').locator('.admin-stat-value')).toHaveText('4');
  await expect(tile('Visits needing action')).toHaveAttribute('data-attention', 'true');
  // Scheduled visits are not waiting on the office, and nothing unread waits either.
  await expect(tile('Scheduled visits')).not.toHaveAttribute('data-attention', 'true');
  await expect(tile('Unread notifications')).not.toHaveAttribute('data-attention', 'true');
  await expect(page.locator('.admin-stat .admin-stat-icon')).toHaveCount(4);
});

test('an empty list is a card with an icon and its message', async ({ page }) => {
  await setupAdminMocks(page);
  await page.route('**/api/v1/admin/leads**', route => route.fulfill({ headers, json: { items: [], total: 0 } }));
  await page.goto('/admin/leads/');
  const empty = page.locator('.admin-empty');
  await expect(empty).toContainText('No leads in this view.');
  await expect(empty.locator('svg')).toHaveCount(1);
  expect(await empty.evaluate(el => getComputedStyle(el).borderTopStyle)).toBe('dashed');
});
