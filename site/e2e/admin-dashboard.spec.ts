import { test, expect } from '@playwright/test';
import { setupAdminMocks } from './admin-helpers';

// The Dashboard shows what needs attention before the menu. A failed read offers a retry instead of a zero.
const headers = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Methods': 'GET,OPTIONS', 'Access-Control-Allow-Headers': 'Authorization,Content-Type' };

test('the dashboard shows the attention counts and links each one to its list', async ({ page }, testInfo) => {
  await setupAdminMocks(page);
  await page.route(/\/api\/v1\/admin\/work-queue/, route => route.fulfill({ headers, json: { view: 'needs-action', source: 'all', items: [], total: 0, counts: { 'needs-action': 3, scheduled: 5, 'in-progress': 0, completed: 0, cancelled: 0 } } }));
  await page.route(/\/api\/v1\/me\/inbox$/, route => route.fulfill({ headers, json: { unread: 2, items: [] } }));
  await page.route(/\/api\/v1\/admin\/dashboard\/monthly/, route => route.fulfill({ headers, json: [
    { month: '2026-10', customers: [
      { companyId: 'c2', customerName: 'Beta Ltd', scheduledVisits: 2, completedVisits: 1, scheduledHours: 4, actualHours: 3.5 },
      { companyId: 'c1', customerName: 'Alpha Oy', scheduledVisits: 5, completedVisits: 5, scheduledHours: 10, actualHours: 9 } ] },
    { month: '2026-11', customers: [{ companyId: 'c1', customerName: 'Alpha Oy', scheduledVisits: 3, completedVisits: 1, scheduledHours: 6, actualHours: 2 }] } ] }));
  await page.goto('/admin/');
  await expect(page.getByRole('heading', { name: 'What needs attention' })).toBeVisible();
  await expect(page.getByLabel('Visits needing action: 3')).toBeVisible();
  await expect(page.getByLabel('Scheduled visits: 5')).toBeVisible();
  await expect(page.getByLabel('Unread notifications: 2')).toBeVisible();
  await expect(page.getByRole('link', { name: /Unread notifications/ })).toHaveAttribute('href', '/account/');
  await expect(page.getByRole('link', { name: /Partner actions/ })).toHaveAttribute('href', '/admin/work-queue/?source=partner');
  const shot = process.env.DASHBOARD_SHOT_DIR;
  if (shot) await page.screenshot({ path: `${shot}/dashboard-after-${testInfo.project.name}.png`, fullPage: testInfo.project.name !== 'chromium-desktop' });
});

test('a failed status read shows a retry instead of zero counts', async ({ page }) => {
  await setupAdminMocks(page);
  await page.route(/\/api\/v1\/admin\/work-queue/, route => route.fulfill({ status: 500, headers, json: { detail: 'down' } }));
  await page.route(/\/api\/v1\/me\/inbox$/, route => route.fulfill({ headers, json: { unread: 0, items: [] } }));
  await page.goto('/admin/');
  await expect(page.getByRole('button', { name: 'Retry status' })).toBeVisible();
  await expect(page.getByLabel('Visits needing action: unavailable')).toBeVisible();
  await expect(page.getByLabel('Visits needing action: 0')).toHaveCount(0);
});

// Unslop pass: the dashboard title names the context (today's Helsinki date) instead of a logo card, and the
// destinations are quiet link lists, one per section, rather than equal cards with icon tiles.
test('the dashboard title shows today and the destinations are quiet link lists', async ({ page }) => {
  await setupAdminMocks(page);
  await page.route(/\/api\/v1\/admin\/work-queue/, route => route.fulfill({ headers, json: { view: 'needs-action', source: 'all', items: [], total: 0, counts: { 'needs-action': 0, scheduled: 0, 'in-progress': 0, completed: 0, cancelled: 0 } } }));
  await page.route(/\/api\/v1\/me\/inbox$/, route => route.fulfill({ headers, json: { unread: 0, items: [] } }));
  await page.clock.setFixedTime(new Date('2026-12-04T21:30:00Z')); // 23:30 in Helsinki
  await page.goto('/admin/');
  const title = page.getByRole('heading', { name: 'Office portal', level: 1 });
  await expect(title).toBeVisible({ timeout: 15000 });
  await expect(page.getByText('Friday, 4 December 2026', { exact: true })).toBeVisible();
  await expect(page.getByRole('main').getByRole('img', { name: 'ReadySetSiivous' })).toHaveCount(0);

  for (const [section, links] of [
    ['Operations', ['Work orders', 'Quality cycle']],
    ['Customers', ['Leads', 'Companies']],
    ['Business administration', ['Employees', 'Invoices', 'Services']],
  ] as const) {
    const region = page.getByRole('region', { name: section, exact: true });
    await expect(region.getByRole('list')).toHaveCount(1);
    await expect(region.getByRole('listitem')).toHaveCount(links.length);
    for (const name of links) {
      const link = region.getByRole('link', { name: new RegExp(`^${name} `) });
      await expect(link).toBeVisible();
      expect((await link.boundingBox())!.height, name).toBeGreaterThanOrEqual(44);
    }
  }
  await page.getByRole('region', { name: 'Operations', exact: true }).getByRole('link', { name: /^Work orders / }).click();
  // The dev server builds the Work orders route on its first client navigation, which can take several seconds in CI;
  // allow the same 15 seconds the other navigation specs give.
  await expect(page).toHaveURL(/\/admin\/shifts\/$/, { timeout: 15_000 });
});
