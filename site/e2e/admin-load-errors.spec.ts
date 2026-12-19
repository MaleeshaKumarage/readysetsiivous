import { test, expect } from '@playwright/test';
import { setupAdminMocks } from './admin-helpers';

// A page that cannot read its data says so once, in the page, in plain words with Retry: never only as a toast,
// never as a raw network error, and never as a spinner that keeps turning. Toasts stay clear of the header.

const headers = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*', 'Access-Control-Allow-Methods': 'GET,POST,OPTIONS' };
const toasts = '.mantine-Notification-root';

test('Agreements: the header names the page, and a failed list is said in the page with Retry, not a spinner', async ({ page }) => {
  await setupAdminMocks(page);
  let down = true;
  await page.route(/\/api\/v1\/admin\/agreements(\?.*)?$/, route => route.request().method() === 'OPTIONS' ? route.fulfill({ status: 200, headers })
    : down ? route.fulfill({ status: 503, headers, json: {} }) : route.fulfill({ headers, json: [] }));
  await page.route(/\/api\/v1\/admin\/agreements\/legacy-repairs/, route => route.fulfill({ status: 503, headers, json: {} }));
  await page.goto('/admin/agreements/');
  if (page.viewportSize()!.width > 900) await expect(page.getByRole('banner')).toContainText('Agreements');
  await expect(page.getByRole('banner')).not.toContainText('Workspace');
  const failed = page.getByRole('alert').filter({ hasText: 'Agreements could not be loaded.' });
  await expect(failed).toBeVisible();
  await expect(page.getByRole('alert').filter({ hasText: 'Legacy agreement links could not be loaded.' })).toBeVisible();
  await expect(page.getByLabel('Loading agreements')).toHaveCount(0);
  await expect(page.locator(toasts)).toHaveCount(0);
  down = false;
  await failed.getByRole('button', { name: 'Retry agreements' }).click();
  await expect(page.getByText('No agreements yet.')).toBeVisible();
  await expect(failed).toHaveCount(0);
});

test('Inventory: a log that cannot be read says so in plain words with Retry, not "Failed to fetch"', async ({ page }) => {
  await setupAdminMocks(page);
  let down = true;
  await page.route(/\/api\/v1\/admin\/employees/, route => route.fulfill({ headers, json: [] }));
  await page.route(/\/api\/v1\/admin\/inventory\/usage\?/, route => down ? route.abort('failed') : route.fulfill({ headers, json: [] }));
  await page.goto('/admin/inventory/');
  const failed = page.getByRole('alert').filter({ hasText: 'The inventory log could not be loaded.' });
  await expect(failed).toBeVisible({ timeout: 15000 });
  await expect(page.getByText('Failed to fetch')).toHaveCount(0);
  await expect(page.locator(toasts)).toHaveCount(0);
  down = false;
  await failed.getByRole('button', { name: 'Retry' }).click();
  await expect(page.getByText('No entries match these filters.')).toBeVisible();
  await expect(failed).toHaveCount(0);
});

test('Inventory: locations and items that cannot be read offer Retry in their tab', async ({ page }) => {
  await setupAdminMocks(page);
  await page.route(/\/api\/v1\/admin\/employees/, route => route.fulfill({ headers, json: [] }));
  await page.route(/\/api\/v1\/admin\/inventory\/usage\?/, route => route.fulfill({ headers, json: [] }));
  await page.route(/\/api\/v1\/admin\/inventory\/(locations|items)\?/, route => route.abort('failed'));
  await page.goto('/admin/inventory/');
  await page.getByRole('tab', { name: 'Locations' }).click();
  await expect(page.getByRole('alert').filter({ hasText: 'Locations could not be loaded.' }).getByRole('button', { name: 'Retry' })).toBeVisible();
  await page.getByRole('tab', { name: 'Items' }).click();
  await expect(page.getByRole('alert').filter({ hasText: 'Items could not be loaded.' }).getByRole('button', { name: 'Retry' })).toBeVisible();
  await expect(page.getByText('Failed to fetch')).toHaveCount(0);
});

test('Bookings: a failed list is said once, in the page, and Retry loads it', async ({ page }) => {
  await setupAdminMocks(page);
  let down = true;
  await page.route('**/api/v1/admin/employees**', route => route.fulfill({ headers, json: [] }));
  await page.route(/\/api\/v1\/admin\/bookings(\?.*)?$/, route => route.request().method() === 'OPTIONS' ? route.fulfill({ status: 200, headers })
    : down ? route.fulfill({ status: 500, headers, json: {} }) : route.fulfill({ headers, json: [] }));
  await page.goto('/admin/bookings/');
  const failed = page.getByRole('alert').filter({ hasText: 'Bookings could not be loaded.' });
  await expect(failed).toBeVisible({ timeout: 15000 });
  await expect(page.locator(toasts)).toHaveCount(0);
  down = false;
  await failed.getByRole('button', { name: 'Retry loading bookings' }).click();
  await expect(page.getByText('No bookings.')).toBeVisible();
});

test('a desktop toast sits bottom right, clear of the header buttons, and moves to the top while a dialog is open', async ({ page }, info) => {
  test.skip(info.project.name !== 'chromium-desktop', 'Phones keep toasts at the bottom centre (admin-error-toasts.spec).');
  await setupAdminMocks(page);
  await page.route('**/api/v1/admin/employees**', route => route.request().method() === 'OPTIONS' ? route.fulfill({ status: 200, headers }) : route.fulfill({ status: 500, headers, json: { message: 'Server error' } }));
  await page.goto('/admin/employees/');
  const toast = page.locator(toasts).first();
  await expect(toast).toBeVisible({ timeout: 15000 });
  const viewport = page.viewportSize()!;
  const box = (await toast.boundingBox())!;
  expect(box.y).toBeGreaterThan(viewport.height / 2);
  expect(box.x).toBeGreaterThan(viewport.width / 2);
  // It does not cover the account buttons in the header.
  const bell = (await page.getByRole('banner').getByRole('button').last().boundingBox())!;
  expect(box.y).toBeGreaterThan(bell.y + bell.height);
  await page.getByRole('button', { name: /Add employee/ }).click();
  await expect(page.getByRole('dialog')).toBeVisible();
  await expect.poll(async () => (await toast.boundingBox())?.y ?? 9999).toBeLessThan(viewport.height / 2);
});
