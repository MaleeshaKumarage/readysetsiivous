import { test, expect, type Locator } from '@playwright/test';
import { setupAdminMocks } from './admin-helpers';

// A failed load is said inline with its Retry, never also as a toast. Error toasts (for actions) can be dismissed by
// name and never cover the phone header or an open dialog's actions.
// Runs on chromium-desktop and every phone project.
const headers = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Methods': 'GET,POST,OPTIONS', 'Access-Control-Allow-Headers': 'Authorization,Content-Type' };

async function overlaps(a: Locator, b: Locator) {
  const [x, y] = [await a.boundingBox(), await b.boundingBox()];
  return x!.x < y!.x + y!.width && y!.x < x!.x + x!.width && x!.y < y!.y + y!.height && y!.y < x!.y + x!.height;
}

test('a failed chart load is said once, inline with Retry, without a toast, and retries in place', async ({ page }) => {
  await setupAdminMocks(page);
  await page.route(/\/api\/v1\/me\/inbox$/, route => route.fulfill({ headers, json: { unread: 0, items: [] } }));
  await page.route(/\/api\/v1\/admin\/work-queue/, route => route.fulfill({ headers, json: { view: 'needs-action', source: 'all', items: [], total: 0, counts: { 'needs-action': 0, scheduled: 0, 'in-progress': 0, completed: 0, cancelled: 0 } } }));
  await page.route(/\/api\/v1\/admin\/dashboard\/employee-hours/, route => route.fulfill({ headers, json: { weekStart: '2026-11-30', employees: [] } }));
  // Fails until Retry is pressed; development mode may run the first load twice.
  let recovered = false;
  let retried = false;
  await page.route(/\/api\/v1\/admin\/dashboard\/daily/, route => {
    if (!recovered) return route.fulfill({ status: 500, headers, json: { detail: 'down' } });
    retried = true;
    return route.fulfill({ headers, json: { month: '2026-12', days: [] } });
  });
  await page.goto('/admin/');

  // The failure is said once, where the charts would be, with its Retry beside it. A toast would only repeat it.
  const inline = page.getByRole('alert').filter({ hasText: 'Charts are not available right now.' });
  await expect(inline).toBeVisible({ timeout: 15000 });
  await expect(inline.getByRole('button', { name: 'Retry charts' })).toBeVisible();
  await expect(page.locator('.mantine-Notification-root')).toHaveCount(0);

  recovered = true;
  await page.getByRole('button', { name: 'Retry charts' }).click();
  await expect(page.getByRole('button', { name: 'Retry charts' })).toHaveCount(0);
  await expect(page.getByText(/^No visits in /)).toBeVisible();
  expect(retried).toBe(true);

});

test('a toast raised while a dialog is open stays clear of the dialog actions', async ({ page }, testInfo) => {
  await setupAdminMocks(page);
  await page.route(/\/api\/v1\/admin\/companies(?:\?.*)?$/, route => {
    if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 200, headers });
    if (route.request().method() === 'POST') return route.fulfill({ status: 500, headers, json: { detail: 'down' } });
    return route.fulfill({ headers, json: { items: [], total: 0 } });
  });
  await page.goto('/admin/companies/');
  await page.getByRole('button', { name: 'Add customer' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel(/Business ID/).fill('1234567-8');
  await dialog.getByLabel(/^Name/).fill('Toast Oy');
  const save = dialog.getByRole('button', { name: /^(Create|Save)/ });
  await save.click();
  const toast = page.locator('.mantine-Notification-root').filter({ hasText: 'Customer not saved' });
  await expect(toast).toBeVisible();
  await expect.poll(() => overlaps(toast, save)).toBe(false);
  await expect.poll(() => overlaps(toast, dialog.getByRole('button', { name: 'Cancel' }))).toBe(false);
  // On a phone the dialog's actions sit at the bottom, so the toast moves to the top while the dialog is open.
  if (testInfo.project.name !== 'chromium-desktop') {
    const viewport = page.viewportSize()!;
    await expect.poll(async () => (await toast.boundingBox())!.y).toBeLessThan(viewport.height / 2);
  }
  await toast.getByRole('button', { name: 'Dismiss notification' }).click();
  await expect(toast).toHaveCount(0);
  await expect(dialog.getByLabel(/^Name/)).toHaveValue('Toast Oy');
});
