import { test, expect } from '@playwright/test';
import { setupAdminMocks } from './admin-helpers';
import { buildScaleData, installScaleRoutes } from './admin-scale-data';

// Office portal shell: branded sign-in, a 44px phone menu button, navy active tabs, an install button whose spoken name
// starts with its visible text, and a top-level Inventory heading.
// Runs on chromium-desktop and every phone project.

test('the sign-in card shows the brand logo', async ({ page }) => {
  await setupAdminMocks(page, { authenticated: false });
  await page.goto('/admin/');
  await expect(page.getByText('Sign in with your ReadySetSiivous admin account.')).toBeVisible({ timeout: 15000 });
  await expect(page.getByRole('img', { name: 'ReadySetSiivous' })).toBeVisible();
});

test('the shell uses brand tabs, a full-size menu button and a named install button', async ({ page }, testInfo) => {
  await setupAdminMocks(page);
  await installScaleRoutes(page, buildScaleData());
  await page.goto('/admin/companies/');
  // The page's main content has rendered once its search field is visible; the tab strip follows.
  await expect(page.getByLabel('Search companies')).toBeVisible({ timeout: 15000 });
  const active = page.getByRole('tab', { name: /^Active/ }).first();
  await expect(active).toBeVisible();
  expect(await active.evaluate(el => getComputedStyle(el).borderBottomColor)).toBe('rgb(20, 33, 77)');
  expect(await active.evaluate(el => getComputedStyle(el).color)).toBe('rgb(20, 33, 77)');

  if (testInfo.project.name !== 'chromium-desktop') {
    const burger = page.getByRole('button', { name: 'Toggle navigation' });
    const box = (await burger.boundingBox())!;
    expect(box.width).toBeGreaterThanOrEqual(44);
    expect(box.height).toBeGreaterThanOrEqual(44);
    await burger.click();
  }
  const sidebar = testInfo.project.name !== 'chromium-desktop'
    ? page.getByRole('dialog', { name: 'Administration' })
    : page.getByRole('navigation', { name: 'Administration' });
  await expect(sidebar.getByRole('link', { name: 'Companies' })).toBeVisible();
  await expect(sidebar.getByRole('button', { name: /^Install App: / })).toBeVisible();
});

test('Inventory has a top-level heading', async ({ page }) => {
  await setupAdminMocks(page);
  await page.goto('/admin/inventory/');
  await expect(page.getByRole('heading', { name: 'Inventory', level: 1 })).toBeVisible({ timeout: 15000 });
});
