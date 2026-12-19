import { test, expect } from '@playwright/test';
import { setupAdminMocks } from './admin-helpers';
import { buildScaleData, installScaleRoutes } from './admin-scale-data';
import { openRowMenu, closeRowMenu } from './row-menu-helpers';

// Ledger, Expenses and Invoices polish: issued invoices can be searched, filtered by status and paged like every other
// office list; expenses open from the row's ⋯ menu; finance tables sit on the same white card as other lists.
// Runs on chromium-desktop and mobile-touch.

const headers = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*', 'Access-Control-Allow-Methods': 'GET,OPTIONS' };

test('issued invoices are paged and can be searched and filtered by status', async ({ page }, info) => {
  await setupAdminMocks(page);
  await installScaleRoutes(page, buildScaleData());
  await page.goto('/admin/invoices/');
  const table = page.getByRole('region', { name: 'Issued invoices table' });
  await expect(table.getByText('2026-0001', { exact: true })).toBeVisible({ timeout: 15000 });
  if (info.project.name !== 'chromium-desktop') await page.evaluate(() => document.getElementById('mock-test-style')?.remove());
  const rows = table.getByRole('row').filter({ has: page.getByRole('button', { name: /^Actions for invoice / }) });

  // 60 invoices: 25 on a page, with the shared pager.
  await expect(rows).toHaveCount(25);
  const pager = page.getByRole('navigation', { name: 'Invoice pages' });
  await expect(pager).toContainText('Showing 1–25 of 60');
  await pager.getByRole('button', { name: 'Next page' }).click();
  await expect(pager).toContainText('Showing 26–50 of 60');
  await expect(table.getByText('2026-0026', { exact: true })).toBeVisible();
  await expect(table.getByText('2026-0001', { exact: true })).toHaveCount(0);

  // Searching goes back to the first page and matches the number or the customer.
  const filters = page.getByRole('search', { name: 'Find invoices' });
  await filters.getByLabel('Search').fill('Company 07');
  await expect(rows).toHaveCount(1);
  await expect(table.getByText('2026-0007', { exact: true })).toBeVisible();
  await expect(pager).toHaveCount(0);
  await filters.getByLabel('Search').fill('2026-005');
  await expect(rows).toHaveCount(10);
  await filters.getByLabel('Search').fill('nothing like this');
  await expect(page.getByText('No invoices match the search.')).toBeVisible();
  await filters.getByLabel('Search').fill('');

  // Status narrows the list to that status only.
  await filters.getByRole('textbox', { name: 'Status' }).click();
  await page.getByRole('option', { name: 'Paid', exact: true }).click();
  await expect(rows).toHaveCount(20);
  const statuses = await table.locator('tbody td[data-label="Status"]').allTextContents();
  expect(statuses.length).toBeGreaterThan(0);
  expect(new Set(statuses)).toEqual(new Set(['Paid']));
  // The actions column has a name for screen readers but no visible header text.
  await expect(table.getByRole('columnheader', { name: 'Actions' })).toBeAttached();
});

test('an expense opens from its row menu, and finance tables sit on a card', async ({ page }, info) => {
  await page.clock.setFixedTime(new Date('2026-12-19T10:00:00Z'));
  await setupAdminMocks(page);
  await page.route(/\/api\/v1\/admin\/employees(\?.*)?$/, route => route.fulfill({ headers, json: [] }));
  await page.route(/\/api\/v1\/admin\/expenses(\?.*)?$/, route => route.request().method() === 'OPTIONS' ? route.fulfill({ status: 200, headers }) : route.fulfill({ headers, json: [{
    id: 'x1', employeeId: 'aino', employeeName: 'Aino Korhonen', paidOn: '2026-12-03', amountGross: 12.55, vatRatePercent: 25.5, vatAmount: 2.55, netAmount: 10,
    category: 'Supplies', description: 'Microfibre cloths', kind: 'Company', paidBy: 'Employee', companyId: null, branchId: null, receipts: [], status: 'Submitted',
    reimbursable: true, createdByName: 'Aino Korhonen', decisionNote: null, decidedByName: null, decidedUtc: null, reimbursedOn: null, history: [],
    createdUtc: '2026-12-04T08:00:00Z', version: 'v1' }] }));
  await page.goto('/admin/expenses/');
  const row = page.getByRole('row').filter({ hasText: 'Microfibre cloths' });
  await expect(row).toBeVisible({ timeout: 15000 });
  if (info.project.name !== 'chromium-desktop') await page.evaluate(() => document.getElementById('mock-test-style')?.remove());

  await expect(page.getByRole('search', { name: 'Filter expenses' }).getByRole('textbox', { name: 'Status' })).toBeVisible();
  const menu = await openRowMenu(row);
  expect(await menu.getByRole('menuitem').allTextContents()).toEqual(['Open']);
  await menu.getByRole('menuitem', { name: 'Open' }).click();
  await expect(page.getByRole('dialog')).toContainText('Microfibre cloths');
  await page.keyboard.press('Escape');
  await closeRowMenu(page);

  // On a wide screen the expenses table has the white card edge and soft shadow every office list has.
  if (info.project.name === 'chromium-desktop') {
    const card = page.locator('.mantine-TableScrollContainer-scrollContainer').filter({ has: page.getByRole('table', { name: /Expenses paid in/ }) });
    expect(await card.evaluate(el => getComputedStyle(el).borderTopLeftRadius)).toBe('14px');
    expect(await card.evaluate(el => getComputedStyle(el).boxShadow)).not.toBe('none');
  }
});
