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

test('a failed employee list hides the tab counts and recovers with Retry employees', async ({ page }) => {
  await setupAdminMocks(page);
  let recovered = false;
  await page.route('**/api/v1/admin/employees**', route => {
    if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 200, headers });
    if (!recovered) return route.fulfill({ status: 500, headers, json: { message: 'Server error' } });
    return route.fulfill({ status: 200, headers, json: [{ id: 'e1', email: 'aino@example.test', firstName: 'Aino', lastName: 'Virta', phone: '', role: 'employee', isActive: true, skills: [], serviceAreas: [], certifications: [], defaultHours: {} }] });
  });
  await page.goto('/admin/employees/');
  const retry = page.getByRole('button', { name: 'Retry employees' });
  await expect(retry).toBeVisible({ timeout: 15000 });
  await expect(page.getByRole('tab', { name: 'Active', exact: true })).toBeVisible();
  await expect(page.getByRole('tab', { name: /\(0\)/ })).toHaveCount(0);
  recovered = true;
  await retry.click();
  await expect(page.getByRole('tab', { name: 'Active (1)' })).toBeVisible();
  await expect(page.getByText('Aino Virta').first()).toBeVisible();
  await expect(retry).toHaveCount(0);
});

test('a failed bookings list offers Retry bookings instead of an empty page', async ({ page }) => {
  await setupAdminMocks(page);
  await page.route('**/api/v1/admin/employees**', route => route.fulfill({ status: 200, headers, json: [] }));
  let recovered = false;
  await page.route(/\/api\/v1\/admin\/bookings(\?.*)?$/, route => {
    if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 200, headers });
    if (!recovered) return route.fulfill({ status: 500, headers, json: { message: 'Server error' } });
    return route.fulfill({ status: 200, headers, json: [] });
  });
  await page.goto('/admin/bookings/');
  const retry = page.getByRole('button', { name: 'Retry bookings' });
  await expect(retry).toBeVisible({ timeout: 15000 });
  await expect(page.getByText('Bookings could not be loaded. Reload and retry.')).toHaveCount(1);
  recovered = true;
  await retry.click();
  await expect(page.getByText('No bookings.')).toBeVisible();
  await expect(retry).toHaveCount(0);
});
