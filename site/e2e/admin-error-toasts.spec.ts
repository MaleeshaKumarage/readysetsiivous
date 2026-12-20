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

test('a failed shifts load on a customer shows a toast and keeps Retry work orders', async ({ page }) => {
  await setupAdminMocks(page);
  await page.route('**/api/v1/admin/companies/summary**', route => route.fulfill({ status: 200, headers, json: { all: 1, active: 1, inactive: 0 } }));
  await page.route(`**/api/v1/admin/companies/${CUSTOMER}`, route => route.fulfill({ status: 200, headers, json: { company: { id: CUSTOMER, name: 'Acme Oy', businessId: '1234567-8', contactName: 'Anna', contactEmail: 'anna@example.test', contactPhone: '+358 40 000', isActive: true, isPartnerEnabled: false }, branches: [] } }));
  await page.route('**/api/v1/admin/shifts**', route => {
    if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 200, headers });
    return route.fulfill({ status: 500, headers, json: { message: 'Server error' } });
  });
  await page.goto(`/admin/companies/customer/?id=${CUSTOMER}&section=work`);
  await expect(page.getByText('Work orders could not be loaded.').first()).toBeVisible({ timeout: 15000 });
  await expect(page.getByRole('button', { name: 'Retry work orders' })).toBeVisible();
  await expect(page.getByText('Work orders could not be loaded.')).toHaveCount(1);
});

test('a failed employee list keeps a neutral line and a Retry button, and Retry loads the list', async ({ page }) => {
  await setupAdminMocks(page);
  // The page may request the list more than once while it starts, so every request fails until the test asks for a retry.
  let failing = true;
  let calls = 0;
  await page.route('**/api/v1/admin/employees**', route => {
    if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 200, headers });
    if (failing) return route.fulfill({ status: 500, headers, json: { message: 'Server error' } });
    calls += 1;
    return route.fulfill({ status: 200, headers, json: [{ id: 'emp-1', firstName: 'Aino', lastName: 'Korhonen', email: 'aino@example.fi', phone: '', role: 'employee', isActive: true, payRate: 16.5, keycloakUserId: 'kc-1' }] });
  });
  await page.goto('/admin/employees/');
  await expect(page.getByText('Employees are not available right now.')).toBeVisible({ timeout: 15000 });
  failing = false;
  await page.getByRole('button', { name: 'Retry loading employees' }).click();
  await expect(page.getByText('Aino Korhonen', { exact: true })).toBeVisible({ timeout: 15000 });
  expect(calls).toBeGreaterThan(0);
});

test('a customer shifts failure explains itself in a neutral line above Retry work orders', async ({ page }) => {
  await setupAdminMocks(page);
  await page.route('**/api/v1/admin/companies/summary**', route => route.fulfill({ status: 200, headers, json: { all: 1, active: 1, inactive: 0 } }));
  await page.route(`**/api/v1/admin/companies/${CUSTOMER}`, route => route.fulfill({ status: 200, headers, json: { company: { id: CUSTOMER, name: 'Acme Oy', businessId: '1234567-8', contactName: 'Anna', contactEmail: 'anna@example.test', contactPhone: '+358 40 000', isActive: true, isPartnerEnabled: false }, branches: [] } }));
  await page.route('**/api/v1/admin/shifts**', route => route.request().method() === 'OPTIONS' ? route.fulfill({ status: 200, headers }) : route.fulfill({ status: 500, headers, json: { message: 'Server error' } }));
  await page.goto(`/admin/companies/customer/?id=${CUSTOMER}&section=work`);
  await expect(page.getByText('Work orders are not available right now.')).toBeVisible({ timeout: 15000 });
  await expect(page.getByRole('button', { name: 'Retry work orders' })).toBeVisible();
});

test('an error toast stays on screen until it is closed', async ({ page }) => {
  await setupAdminMocks(page);
  await page.route('**/api/v1/admin/employees**', route => route.request().method() === 'OPTIONS' ? route.fulfill({ status: 200, headers }) : route.fulfill({ status: 500, headers, json: { message: 'Server error' } }));
  await page.goto('/admin/employees/');
  const toast = page.locator('.mantine-Notification-root').filter({ hasText: 'Employees could not be loaded. Reload and retry.' });
  await expect(toast).toBeVisible({ timeout: 15000 });
  await page.waitForTimeout(8000);
  await expect(toast).toBeVisible();
  await toast.getByRole('button').first().click();
  await expect(toast).toHaveCount(0);
});

test('error toasts appear bottom right on desktop and bottom centre on phones, clear of the header', async ({ page }, info) => {
  await setupAdminMocks(page);
  await page.route('**/api/v1/admin/employees**', route => route.request().method() === 'OPTIONS' ? route.fulfill({ status: 200, headers }) : route.fulfill({ status: 500, headers, json: { message: 'Server error' } }));
  await page.goto('/admin/employees/');
  const toast = page.locator('.mantine-Notification-root').filter({ hasText: 'Employees could not be loaded. Reload and retry.' });
  await expect(toast).toBeVisible({ timeout: 15000 });
  const box = await toast.boundingBox();
  const viewport = page.viewportSize();
  expect(box && viewport).toBeTruthy();
  // On phones the toast sits at the bottom, clear of the header and the page's Retry button (a dialog moves it to the top).
  if (info.project.name !== 'chromium-desktop') { expect(box!.y).toBeGreaterThan(viewport!.height / 2); expect(box!.x + box!.width / 2).toBeGreaterThan(viewport!.width * 0.4); expect(box!.x + box!.width / 2).toBeLessThan(viewport!.width * 0.6); }
  else {
    // Bottom right on a desktop, so it covers neither the header's bell and account buttons nor the page's main button.
    expect(box!.y).toBeGreaterThan(viewport!.height / 2);
    expect(box!.x).toBeGreaterThan(viewport!.width / 2);
  }
});

test('a repeated identical failure replaces its toast instead of stacking a copy', async ({ page }) => {
  await setupAdminMocks(page);
  await page.route('**/api/v1/admin/employees**', route => route.request().method() === 'OPTIONS' ? route.fulfill({ status: 200, headers }) : route.fulfill({ status: 500, headers, json: { message: 'Service unavailable' } }));
  await page.goto('/admin/employees/');
  const toast = page.locator('.mantine-Notification-root').filter({ hasText: 'Employees could not be loaded. Reload and retry.' });
  await expect(toast).toHaveCount(1, { timeout: 15000 });
  await page.getByRole('button', { name: 'Retry loading employees', exact: true }).click();
  await expect(toast).toHaveCount(1);
});


test('a failed employee list hides the tab counts instead of showing zero', async ({ page }) => {
  await setupAdminMocks(page);
  await page.route('**/api/v1/admin/employees**', route => route.request().method() === 'OPTIONS' ? route.fulfill({ status: 200, headers }) : route.fulfill({ status: 500, headers, json: { message: 'Server error' } }));
  await page.goto('/admin/employees/');
  await expect(page.getByRole('button', { name: 'Retry loading employees' })).toBeVisible({ timeout: 15000 });
  await expect(page.getByRole('tab', { name: 'Active', exact: true })).toBeVisible();
  await expect(page.getByRole('tab', { name: /\(0\)/ })).toHaveCount(0);
});

test('a failed bookings list says so once, in the page with Retry (no toast), and Retry loads the list', async ({ page }) => {
  await setupAdminMocks(page);
  await page.route('**/api/v1/admin/employees**', route => route.fulfill({ status: 200, headers, json: [] }));
  let recovered = false;
  await page.route(/\/api\/v1\/admin\/bookings(\?.*)?$/, route => {
    if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 200, headers });
    if (!recovered) return route.fulfill({ status: 500, headers, json: { message: 'Server error' } });
    return route.fulfill({ status: 200, headers, json: [] });
  });
  await page.goto('/admin/bookings/');
  const retry = page.getByRole('button', { name: 'Retry loading bookings' });
  await expect(retry).toBeVisible({ timeout: 15000 });
  await expect(page.getByRole('alert').filter({ hasText: 'Bookings could not be loaded.' })).toBeVisible();
  await expect(page.locator('.mantine-Notification-root')).toHaveCount(0);
  recovered = true;
  await retry.click();
  await expect(page.getByText('No bookings.')).toBeVisible();
  await expect(retry).toHaveCount(0);
});
