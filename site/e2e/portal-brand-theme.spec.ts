import { test, expect, type Page, type Locator } from '@playwright/test';
import { setupAdminMocks } from './admin-helpers';
import { PartnerFlowBackend, prepareRolePage } from './partner-flow-backend';

// Every signed-in portal uses the one brand theme from BrandDocument (app/portal-theme.css, lib/adminTheme.ts):
// Navy #14214D, Gold #C9A24A, Cream #F7F4ED; Outfit headings, Work Sans text. Runs on chromium-desktop and mobile-touch.

const NAVY = 'rgb(20, 33, 77)';
const CREAM = 'rgb(247, 244, 237)';
const headers = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*', 'Access-Control-Allow-Methods': 'GET,POST,PUT,DELETE,OPTIONS' };
const css = (locator: Locator, property: string) => locator.evaluate((el, p) => getComputedStyle(el).getPropertyValue(p), property);

async function expectBrandType(heading: Locator, text: Locator) {
  expect(await css(heading, 'font-family')).toContain('Outfit');
  expect(await css(text, 'font-family')).toContain('Work Sans');
}

async function signInAs(page: Page, role: 'manager' | 'employee') {
  await setupAdminMocks(page);
  await page.addInitScript(r => { (window as any).__MOCK_ROLES__ = [r]; }, role);
  await page.route(/\/api\/v1\/me$/, route => route.fulfill({ headers, json: { realm: 'readysetsiivous', roles: [JSON.stringify({ roles: [role] })],
    employee: { id: `${role}-1`, firstName: 'Test', lastName: 'Staff', role, isActive: true } } }));
}

test('office portal: cream page, brand navy primary button, Outfit headings and Work Sans text', async ({ page }) => {
  await setupAdminMocks(page);
  await page.route('**/api/v1/admin/employees**', route => route.fulfill({ headers, json: [] }));
  await page.goto('/admin/employees/');
  const heading = page.getByRole('heading', { name: 'Employees', exact: true });
  await expect(heading).toBeVisible();
  await expect.poll(() => page.evaluate(() => getComputedStyle(document.body).backgroundColor)).toBe(CREAM);
  await expect(page.getByRole('button', { name: 'Add employee' })).toHaveCSS('background-color', NAVY);
  await expectBrandType(heading, page.getByText('No employees yet.'));
});

test('manager portal and its leads screen use the same brand theme as the office portal', async ({ page }) => {
  await signInAs(page, 'manager');
  await page.route(/\/api\/v1\/(admin|manager)\/leads(\?.*)?$/, route => route.fulfill({ headers, json: { items: [{ id: 'lead-1', version: 'v1', status: 'New', isActive: true, imageCount: 0, fields: { name: 'Acme Oy', branches: [] } }], total: 1 } }));
  await page.goto('/manager/leads/');
  const shell = page.locator('.manager-portal');
  await expect(shell).toBeVisible();
  await expect(shell).toHaveCSS('background-color', CREAM);
  await expect(shell).toHaveCSS('color', NAVY);
  await expect(page.getByRole('button', { name: 'View lead' })).toHaveCSS('background-color', NAVY);
  // The current portal in the switch stays readable: white text on the navy pill.
  const current = page.getByRole('navigation', { name: 'Switch portal' }).getByRole('link', { name: 'Manager', exact: true });
  await expect(current).toHaveCSS('color', 'rgb(255, 255, 255)');
  expect(await css(page.getByRole('heading', { name: 'Leads', exact: true }), 'font-family')).toContain('Outfit');
  await expectBrandType(page.getByRole('heading', { name: 'Tenant operations' }), page.getByRole('link', { name: 'Leads', exact: true }));
});

test('partner portal reads the brand tokens', async ({ page }) => {
  const backend = new PartnerFlowBackend({ priced: true });
  await prepareRolePage(page, backend, 'owner');
  await page.goto('/partner/');
  const portal = page.locator('.partner-portal').first();
  await expect(page.getByRole('heading', { name: 'Partner portal' })).toBeVisible();
  await expect(portal).toHaveCSS('background-color', CREAM);
  await expect(portal).toHaveCSS('color', NAVY);
  await expect(page.getByRole('tab', { selected: true }).first()).toHaveCSS('background-color', NAVY);
  await expectBrandType(page.getByRole('heading', { name: 'Partner portal' }), page.getByText('Owner company'));
});

test('employee portal light theme uses the brand cream and navy', async ({ page }) => {
  await signInAs(page, 'employee');
  await page.route(/\/api\/v1\/me\/shifts\/calendar(\?.*)?$/, route => route.fulfill({ headers, json: { occurrences: [], timeZoneId: 'Europe/Helsinki', fromLocalDate: '2026-11-24', toLocalDate: '2026-11-24' } }));
  await page.route(/\/api\/v1\/me\/(shifts|partner-offers)(\?.*)?$/, route => route.fulfill({ headers, json: [] }));
  await page.route(/\/api\/v1\/me\/work-preferences$/, route => route.fulfill({ headers, json: { autoAcceptWork: false } }));
  await page.goto('/me/shifts/');
  const portal = page.locator('.employee-portal').first();
  await expect(page.getByRole('heading', { name: 'My work orders', exact: true })).toBeVisible();
  await expect(portal).toHaveCSS('background-color', CREAM);
  await expectBrandType(page.getByRole('heading', { name: 'My work orders', exact: true }), portal);
});
