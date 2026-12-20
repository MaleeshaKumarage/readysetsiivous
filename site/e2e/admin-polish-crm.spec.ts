import { test, expect, type Page } from '@playwright/test';
import { setupAdminMocks } from './admin-helpers';
import { openRowMenu } from './row-menu-helpers';

// Bookings, Quality cycle and Leads polish: bookings open from the row's ⋯ menu and filter in the shared filter bar,
// the view switch sits in the page header and is never cut short on a phone, and Quality cycle keeps New template on its
// templates card with the shared empty state. Runs on chromium-desktop and mobile-touch.

const headers = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*', 'Access-Control-Allow-Methods': 'GET,OPTIONS' };
const booking = (id: string, bookingNumber: string, status: string, employeeName: string | null) => ({
  id, bookingNumber, status, employeeName, customer: { name: `Customer ${bookingNumber}`, phone: '+358 40 000 0000', email: `${id}@example.invalid` },
  service: { nameFi: 'Kotisiivous', durationMinutes: 120, priceNet: 50 }, startLocalDate: '2026-11-10', startLocalTime: '09:00' });
const BOOKINGS = [booking('b1', 'BK-1001', 'New', null), booking('b2', 'BK-1002', 'Confirmed', 'Test Employee')];

async function showAll(page: Page, projectName: string) {
  if (projectName !== 'chromium-desktop') await page.evaluate(() => document.getElementById('mock-test-style')?.remove());
}

/** No label in the switch is cut short with an ellipsis. */
async function labelsFit(page: Page) {
  return page.locator('.admin-page-header-actions .mantine-SegmentedControl-label').evaluateAll(labels => labels.every(el => el.scrollWidth <= el.clientWidth + 1));
}

test('bookings: the view switch is in the header, status filters in the filter bar, and Details opens from the row menu', async ({ page }, info) => {
  await setupAdminMocks(page);
  await page.route(/\/api\/v1\/admin\/bookings\/([^/?]+)$/, route => route.fulfill({ headers, json: { ...BOOKINGS[0], history: [] } }));
  await page.route(/\/api\/v1\/admin\/bookings(\?.*)?$/, route => route.fulfill({ headers, json: BOOKINGS }));
  await page.route(/\/api\/v1\/admin\/employees(\?.*)?$/, route => route.fulfill({ headers, json: [] }));
  await page.goto('/admin/bookings/');
  const row = page.getByRole('row').filter({ hasText: 'BK-1001' });
  await expect(row).toBeVisible({ timeout: 15000 });
  await showAll(page, info.project.name);

  const header = page.locator('.admin-page-header');
  await expect(header.getByText('Day view', { exact: true })).toBeVisible();
  expect(await labelsFit(page)).toBe(true);
  await expect(page.getByRole('search', { name: 'Filter bookings' }).getByRole('textbox', { name: 'Filter by status' })).toBeVisible();
  await expect(row.getByText('Unassigned', { exact: true })).toBeVisible();

  const menu = await openRowMenu(row);
  expect(await menu.getByRole('menuitem').allTextContents()).toEqual(['Details']);
  await menu.getByRole('menuitem', { name: 'Details' }).click();
  await expect(page.getByRole('dialog')).toContainText('BK-1001');
  await page.keyboard.press('Escape');

  // The day view puts its day and employee pickers in the same filter bar; the status filter belongs to the list only.
  await header.getByText('Day view', { exact: true }).click();
  const dayFilters = page.getByRole('search', { name: 'Choose day and employee' });
  await expect(dayFilters.getByLabel('Day')).toBeVisible();
  await expect(page.getByRole('search', { name: 'Filter bookings' })).toHaveCount(0);
});

test('quality cycle: New template sits on the templates card, and an empty list is the shared empty card', async ({ page }, info) => {
  await setupAdminMocks(page);
  await page.goto('/admin/quality-cycle/');
  const card = page.locator('.mantine-Paper-root').filter({ hasText: 'Existing templates' });
  await expect(card).toBeVisible({ timeout: 15000 });
  await showAll(page, info.project.name);
  await expect(card.getByRole('button', { name: 'New template' })).toBeVisible();
  await expect(card.locator('.admin-empty')).toContainText('No quality cycle templates created yet.');
  expect(await labelsFit(page)).toBe(true);
});
