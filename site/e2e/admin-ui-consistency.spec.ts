import { test, expect, type Page } from '@playwright/test';
import { openRowMenu, rowMenuButton } from './row-menu-helpers';
import { setupAdminMocks } from './admin-helpers';

// The office pages behave and look alike: status labels in sentence case and never cut short, a row's actions in one
// place (one ⋯ menu per row, destructive actions last and in red),
// the same numbered pager on every list, and the same month switcher and status filter on Ledger and Expenses.

const headers = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*', 'Access-Control-Allow-Methods': 'GET,POST,PUT,DELETE,OPTIONS' };
const employees = Array.from({ length: 30 }, (_, i) => ({ id: `e-${i}`, firstName: `Person${String(i).padStart(2, '0')}`, lastName: 'Employee',
  email: `p${i}@example.test`, role: i === 1 ? 'admin' : 'employee', keycloakUserId: i === 1 ? 'kc-1' : undefined,
  isActive: true, identitySyncPending: false, skills: [], serviceAreas: [], defaultHours: {} }));

async function employeesPage(page: Page) {
  await setupAdminMocks(page);
  await page.route('**/api/v1/admin/employees**', route => route.request().method() === 'OPTIONS' ? route.fulfill({ status: 200, headers }) : route.fulfill({ headers, json: employees }));
  await page.goto('/admin/employees/');
  await expect(page.getByText('Person00', { exact: false }).first()).toBeVisible({ timeout: 15000 });
}

test('status labels read in sentence case, not capitals', async ({ page }) => {
  await employeesPage(page);
  const badge = page.locator('.mantine-Badge-root').filter({ hasText: 'Not invited' }).first();
  await expect(badge).toBeVisible();
  expect(await badge.evaluate(el => getComputedStyle(el).textTransform)).toBe('none');
});

test('every row keeps its actions behind one ⋯ button: ordinary ones first, then a divider and the red ones', async ({ page }) => {
  await employeesPage(page);
  const row = page.getByRole('row').filter({ hasText: 'Person00' });
  // The row shows no action buttons of its own, only the menu button.
  await expect(row.getByRole('button')).toHaveCount(1);
  await expect(row.getByRole('button', { name: 'Actions for Person00 Employee', exact: true })).toBeVisible();
  const menu = await openRowMenu(row);
  const items = await menu.getByRole('menuitem').allTextContents();
  expect(items).toEqual(['Open', 'Edit', 'Activity', 'Invite', 'Deactivate']);
  await expect(menu.locator('.mantine-Menu-divider')).toHaveCount(1);
  const red = await menu.getByRole('menuitem', { name: 'Deactivate', exact: true }).evaluate(el => getComputedStyle(el).color);
  const plain = await menu.getByRole('menuitem', { name: 'Edit', exact: true }).evaluate(el => getComputedStyle(el).color);
  expect(red).not.toBe(plain);
  expect(Number(red.match(/\d+/)![0])).toBeGreaterThan(150);
});

test('lists share one numbered pager that names the current page', async ({ page }) => {
  await employeesPage(page);
  const pager = page.getByRole('navigation', { name: 'Employee pages' });
  await expect(pager).toContainText('Showing 1–25 of 30');
  await expect(pager.getByRole('button', { name: '1', exact: true })).toHaveAttribute('aria-current', 'page');
  await pager.getByRole('button', { name: '2', exact: true }).click();
  await expect(pager).toContainText('Showing 26–30 of 30');
  await expect(pager.getByRole('button', { name: 'Next page', exact: true })).toBeDisabled();
});

test('a list that fits on one page shows no pager', async ({ page }) => {
  await setupAdminMocks(page);
  await page.route('**/api/v1/admin/leads**', route => route.fulfill({ headers, json: { items: [], total: 0 } }));
  await page.goto('/admin/leads/');
  await expect(page.getByText('No leads in this view.')).toBeVisible();
  await expect(page.getByRole('navigation', { name: 'Lead pages' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Previous', exact: true })).toHaveCount(0);
});

test('Ledger and Expenses use the same month switcher, and Expenses filters status with a drop-down', async ({ page }) => {
  await setupAdminMocks(page);
  await page.route(/\/api\/v1\/admin\/expenses/, route => route.fulfill({ headers, json: [] }));
  await page.goto('/admin/expenses/');
  const expensesMonth = page.getByRole('group', { name: 'Payment month' });
  await expect(expensesMonth).toHaveClass(/admin-month-switcher/);
  await expect(page.getByRole('textbox', { name: 'Status', exact: true })).toHaveValue('All');
  await page.goto('/admin/finance/');
  await expect(page.getByRole('group', { name: 'Month' })).toHaveClass(/admin-month-switcher/);
});

test('status labels are never cut short and a row with many actions keeps them all in its menu', async ({ page }, info) => {
  test.skip(info.project.name !== 'chromium-desktop', 'Phones show each row as a card.');
  await employeesPage(page);
  const clipped = await page.locator('tbody .mantine-Badge-label').evaluateAll(els => els.filter(el => el.scrollWidth > el.clientWidth + 1).map(el => el.textContent));
  expect(clipped).toEqual([]);
  // The admin row has more actions (shift calendar and setup email as well); they are all in its menu, and the menu
  // button stays inside the table.
  const admin = page.getByRole('row').filter({ hasText: 'Person01' });
  const container = (await page.locator('.mantine-TableScrollContainer-scrollContainer').first().boundingBox())!;
  const button = (await rowMenuButton(admin).boundingBox())!;
  expect(button.x + button.width).toBeLessThanOrEqual(container.x + container.width + 1);
  const menu = await openRowMenu(admin);
  for (const name of ['Resend setup email', 'Enable work order calendar']) await expect(menu.getByRole('menuitem', { name, exact: true })).toBeVisible();
});
