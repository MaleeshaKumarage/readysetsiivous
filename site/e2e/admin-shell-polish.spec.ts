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

// Unslop pass on the shell: the whole navigation fits a laptop-height window on a mouse screen (36px rows, brand in
// the header), touch keeps 44px rows, and labels and headings are quiet (sentence case, weight 600, no gold eyebrow).
test('the whole office navigation is reachable without scrolling and keeps touch-size rows on phones', async ({ page }, testInfo) => {
  const desktop = testInfo.project.name === 'chromium-desktop';
  if (desktop) await page.setViewportSize({ width: 1280, height: 800 });
  await setupAdminMocks(page);
  await installScaleRoutes(page, buildScaleData());
  await page.goto('/admin/companies/');
  await expect(page.getByLabel('Search companies')).toBeVisible({ timeout: 15000 });
  if (!desktop) {
    await page.evaluate(() => document.getElementById('mock-test-style')?.remove());
    await page.getByRole('button', { name: 'Toggle navigation' }).click();
  }
  const sidebar = desktop ? page.getByRole('navigation', { name: 'Administration' }) : page.getByRole('dialog', { name: 'Administration' });
  const labels = ['Dashboard', 'Work orders', 'Bookings', 'Scheduler', 'Work queue', 'Quality cycle', 'Leads', 'Companies', 'Employees', 'Ledger', 'Expenses', 'Invoices', 'Services', 'Inventory'];
  await expect(sidebar.getByRole('link', { name: 'Inventory', exact: true })).toBeVisible();
  for (const label of labels) {
    const box = (await sidebar.getByRole('link', { name: label, exact: true }).boundingBox())!;
    if (desktop) expect(box.height, label).toBe(36);
    else expect(box.height, label).toBeGreaterThanOrEqual(44);
  }
  if (desktop) {
    // The last row ends above the footer, so no row hides behind it or needs the sidebar to scroll.
    const last = (await sidebar.getByRole('link', { name: 'Inventory', exact: true }).boundingBox())!;
    const footer = (await sidebar.getByRole('button', { name: /^Install App: / }).boundingBox())!;
    expect(last.y + last.height).toBeLessThanOrEqual(footer.y);
    expect(footer.y + footer.height).toBeLessThanOrEqual(800);
    expect(await sidebar.locator('.admin-nav-scroll').evaluate(el => el.scrollHeight <= el.clientHeight)).toBe(true);
    // The brand moved to the header, above the sidebar, and still returns home.
    await expect(page.getByRole('banner').getByRole('link', { name: 'ReadySetSiivous', exact: true })).toHaveAttribute('href', '/admin/');
  }
  await expect(sidebar.getByRole('button', { name: /^Install App: / })).toBeVisible();
  // One notifications entry per page: the header bell. The sidebar has no second Notifications link.
  await expect(sidebar.getByRole('link', { name: 'Notifications', exact: true })).toHaveCount(0);
  await expect(page.getByRole('banner').getByRole('button', { name: /^Notifications/ })).toHaveCount(1);
});

test('shell labels and headings are sentence case at a quiet weight', async ({ page }, testInfo) => {
  await setupAdminMocks(page);
  await installScaleRoutes(page, buildScaleData());
  await page.goto('/admin/companies/');
  const heading = page.getByRole('heading', { name: 'Companies', level: 1 });
  await expect(heading).toBeVisible({ timeout: 15000 });
  expect(await heading.evaluate(el => getComputedStyle(el).fontWeight)).toBe('600');
  const eyebrow = page.getByText('Tenant administration', { exact: true });
  if (testInfo.project.name === 'chromium-desktop') {
    expect(await eyebrow.evaluate(el => getComputedStyle(el).color)).toBe('rgb(90, 99, 131)');
    expect(await eyebrow.evaluate(el => getComputedStyle(el).fontWeight)).toBe('400');
  } else {
    // Phones show the page name once, in the page's large heading, so the header has no eyebrow.
    await expect(eyebrow).toHaveCount(0);
  }
  if (testInfo.project.name !== 'chromium-desktop') {
    await page.evaluate(() => document.getElementById('mock-test-style')?.remove());
    await page.getByRole('button', { name: 'Toggle navigation' }).click();
  }
  const label = page.locator('.admin-nav-label', { hasText: 'Operations' });
  await expect(label).toBeVisible();
  expect(await label.evaluate(el => getComputedStyle(el).textTransform)).toBe('none');
  expect(await label.evaluate(el => getComputedStyle(el).letterSpacing)).toMatch(/^(normal|0px)$/);
});
