import { test, expect } from '@playwright/test';
import { setupAdminMocks } from './admin-helpers';

// A list read that returns something other than a list counts as a failed load: each office page shows its own
// "could not load" state and never crashes with a runtime error. Runs on chromium-desktop and mobile-touch.

const headers = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*', 'Access-Control-Allow-Methods': 'GET,POST,PUT,DELETE,OPTIONS' };
const pages: [string, string][] = [
  ['/admin/agreements/', 'Agreements'], ['/admin/bookings/', 'Bookings'], ['/admin/employees/', 'Employees'],
  ['/admin/invoices/', 'Invoices'], ['/admin/services/', 'Services'], ['/admin/shifts/', 'Work orders'],
  ['/admin/quality-cycle/', 'Quality Cycle Management'], ['/admin/work-queue/', 'Work queue'],
];

for (const [url, heading] of pages) test(`${url} survives a list response in an unexpected shape`, async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await setupAdminMocks(page);
  await page.route(/\/api\/v1\/admin\/(?!tenant$|companies|partner|inventory\/ack).*/, route => route.fulfill({ headers, json: { items: [], total: 0 } }));
  await page.goto(url);
  await expect(page.getByRole('heading', { name: heading, exact: true }).first()).toBeVisible();
  await page.waitForTimeout(1500);
  expect(errors).toEqual([]);
});
