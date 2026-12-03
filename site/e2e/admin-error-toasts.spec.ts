import { test, expect, type Page } from '@playwright/test';
import { setupAdminMocks } from './admin-helpers';

// Admin load and action failures are shown as toast pop-ups. A failed load keeps its retry button, and
// the message is not repeated inline. Runs on chromium-desktop and mobile-touch.

const headers = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Methods': 'GET, POST, PUT, OPTIONS', 'Access-Control-Allow-Headers': 'Content-Type, Authorization' };
const CUSTOMER = '11111111-1111-4111-8111-111111111111';

async function failRoutes(page: Page, pattern: string) {
  await page.route(pattern, route => {
    if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 200, headers });
    return route.fulfill({ status: 500, headers, json: { message: 'Server error' } });
  });
}

test('a failed employee list shows its message as a toast, not inline', async ({ page }) => {
  await setupAdminMocks(page);
  await failRoutes(page, '**/api/v1/admin/employees**');
  await page.goto('/admin/employees/');
  await expect(page.getByRole('heading', { name: 'Employees', level: 1 })).toBeVisible({ timeout: 15000 });
  await expect(page.getByText('Employees could not be loaded. Reload and retry.').first()).toBeVisible({ timeout: 15000 });
  await expect(page.getByText('Employees could not be loaded. Reload and retry.')).toHaveCount(1);
});

test('a failed shifts load on a customer shows a toast and keeps Retry shifts', async ({ page }) => {
  await setupAdminMocks(page);
  await page.route('**/api/v1/admin/companies/summary**', route => route.fulfill({ status: 200, headers, json: { all: 1, active: 1, inactive: 0 } }));
  await page.route(`**/api/v1/admin/companies/${CUSTOMER}`, route => route.fulfill({ status: 200, headers, json: { company: { id: CUSTOMER, name: 'Acme Oy', businessId: '1234567-8', contactName: 'Anna', contactEmail: 'anna@example.test', contactPhone: '+358 40 000', isActive: true, isPartnerEnabled: false }, branches: [] } }));
  await page.route('**/api/v1/admin/shifts**', route => {
    if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 200, headers });
    return route.fulfill({ status: 500, headers, json: { message: 'Server error' } });
  });
  await page.goto(`/admin/companies/customer/?id=${CUSTOMER}&section=work`);
  await expect(page.getByText('Shifts could not be loaded.').first()).toBeVisible({ timeout: 15000 });
  await expect(page.getByRole('button', { name: 'Retry shifts' })).toBeVisible();
  await expect(page.getByText('Shifts could not be loaded.')).toHaveCount(1);
});
