import { test, expect } from '@playwright/test';
import { setupAdminMocks } from './admin-helpers';
import { rowAction } from './row-menu-helpers';
import { confirmDialog } from './confirm-helpers';

// Changes that are hard to undo are confirmed in the office's own dialog, the same on every page: a title naming the
// action, the reason in plain words, Cancel, and a red button that names what it does. Nothing is sent until then.

const headers = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*', 'Access-Control-Allow-Methods': 'GET,POST,DELETE,OPTIONS' };
const service = { id: 'svc-1', slug: 'window-washing', category: 'Home', name: { values: { en: 'Window washing', fi: 'Ikkunanpesu' } },
  description: { values: { fi: 'Pesu' } }, additionalInfo: null, icon: 'sparkles', imageUrl: '', durationMinutes: 60, priceNet: 50,
  vatRatePercent: 25.5, isActive: false, isFeatured: false, sortOrder: 1 };

test('deleting an inactive service asks in the office dialog; Cancel and Escape send nothing, Delete sends it', async ({ page }) => {
  await setupAdminMocks(page);
  const deletes: string[] = [];
  let gone = false;
  await page.route(/\/api\/v1\/admin\/services(\/.*)?(\?.*)?$/, route => {
    const request = route.request();
    if (request.method() === 'OPTIONS') return route.fulfill({ status: 200, headers });
    if (request.method() === 'DELETE') { deletes.push(request.url()); gone = true; return route.fulfill({ status: 204, headers }); }
    return route.fulfill({ headers, json: gone ? [] : [service] });
  });
  await page.goto('/admin/services/');
  await page.getByRole('tab', { name: /^Inactive/ }).click();
  const remove = { click: () => rowAction(page, 'Delete') };

  await remove.click();
  const dialog = confirmDialog(page);
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole('heading', { name: 'Delete service' })).toBeVisible();
  await expect(dialog).toContainText('Permanently delete inactive service');
  const confirm = dialog.getByRole('button', { name: 'Delete service', exact: true });
  // The destructive button is red, and it has focus so Enter is a deliberate choice only after reading.
  expect(await confirm.evaluate(el => getComputedStyle(el).backgroundColor)).toMatch(/^rgb\((2[0-5]\d|1[5-9]\d), \d{1,2}, \d{1,2}\)$/);
  await dialog.getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(dialog).toHaveCount(0);

  await remove.click();
  await expect(dialog).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  expect(deletes).toHaveLength(0);

  await remove.click();
  await dialog.getByRole('button', { name: 'Delete service', exact: true }).click();
  await expect(dialog).toHaveCount(0);
  await expect.poll(() => deletes.length).toBe(1);
});
