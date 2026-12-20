import { test, expect } from '@playwright/test';
import { rowAction, rowMenuItem, closeRowMenu } from './row-menu-helpers';
import { setupAdminMocks } from './admin-helpers';

const headers = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Methods': 'GET,POST,PUT,DELETE,OPTIONS', 'Access-Control-Allow-Headers': 'Authorization,Content-Type' };
const REASON = 'This company still has 2 active shift(s). Deactivate or move them first, then deactivate the company.';

test('deactivating a company with active shifts is refused with the reason and the company stays active', async ({ page }) => {
  await setupAdminMocks(page);
  const company = { id: 'company-a', businessId: '1234567-8', name: 'Busy Oy', contactName: '', contactEmail: '', contactPhone: '', notes: '', isActive: true, isPartnerEnabled: false };
  await page.route(/\/api\/v1\/admin\/companies\/company-a\/deactivate$/, route => {
    if (route.request().method() === 'OPTIONS') return route.fulfill({ headers, status: 200 });
    return route.fulfill({ headers, status: 409, json: { title: 'Work order conflict', detail: REASON } });
  });
  await page.route(/\/api\/v1\/admin\/companies(?:\?.*)?$/, route => {
    if (route.request().method() === 'OPTIONS') return route.fulfill({ headers, status: 200 });
    return route.fulfill({ headers, json: { items: [company], total: 1 } });
  });
  await page.goto('/admin/companies/');
  await rowAction(page, 'Deactivate');
  await expect(page.getByRole('alert').filter({ hasText: REASON }).first()).toBeVisible();
  // The refusal offers to clear the related shifts; skipping it leaves the company active, still offering Deactivate.
  await page.getByRole('dialog', { name: 'Clear related work orders and branches?' }).getByRole('button', { name: 'Skip deletion' }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(await rowMenuItem(page, 'Deactivate')).toBeVisible();
  await closeRowMenu(page);
});
