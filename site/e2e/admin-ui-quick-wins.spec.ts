import { test, expect } from '@playwright/test';
import { setupAdminMocks } from './admin-helpers';
import { buildScaleData, installScaleRoutes } from './admin-scale-data';

// Office app polish: the page name appears once on a phone, motion follows the device's reduce-motion setting, a sidebar
// with more items below says so, and a failed load is said inline rather than as a toast. Runs on desktop and phones.
const headers = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*', 'Access-Control-Allow-Methods': 'GET,OPTIONS' };

test('the page name shows once: in the header on a desktop, and on a phone only after the large heading scrolls away', async ({ page }, info) => {
  await setupAdminMocks(page); await installScaleRoutes(page, buildScaleData());
  await page.goto('/admin/companies/');
  const header = page.getByRole('banner');
  await expect(page.getByRole('heading', { name: 'Customers', level: 1 })).toBeVisible({ timeout: 15000 });
  if (info.project.name === 'chromium-desktop') {
    await expect(header.getByText('Tenant administration', { exact: true })).toBeVisible();
    await expect(header.getByText('Customers', { exact: true })).toBeVisible();
    return;
  }
  await expect(header.getByText('Tenant administration', { exact: true })).toHaveCount(0);
  await expect(header.getByText('Customers', { exact: true })).toHaveCount(0);
  await page.evaluate(() => window.scrollTo(0, 800));
  await expect(header.getByText('Customers', { exact: true })).toBeVisible();
  // It never pushes the header actions off the screen.
  await expect(header.getByRole('button', { name: 'Sign out' })).toBeInViewport();
  await page.evaluate(() => window.scrollTo(0, 0));
  await expect(header.getByText('Customers', { exact: true })).toHaveCount(0);
});

test('with reduce motion on, dialogs appear without moving', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await setupAdminMocks(page);
  await page.route(/\/api\/v1\/admin\/expenses(\?.*)?$/, route => route.fulfill({ headers, json: [] }));
  await page.goto('/admin/expenses/');
  await page.getByRole('button', { name: 'Add expense' }).click();
  const content = page.locator('.mantine-Modal-content');
  await expect(content).toBeVisible();
  // Mantine animates with inline transitions; with reduce motion they are gone, so the dialog is simply there.
  const motion = await content.evaluate(el => ({ transition: getComputedStyle(el).transitionDuration, transform: getComputedStyle(el).transform }));
  expect(motion.transition.split(',').every(d => parseFloat(d) <= 0.001)).toBe(true);
  expect(['none', 'matrix(1, 0, 0, 1, 0, 0)']).toContain(motion.transform);
});

test('a sidebar with more items below fades at its lower edge until it is scrolled to the end', async ({ page }, info) => {
  test.skip(info.project.name !== 'chromium-desktop', 'The phone menu is a drawer; the fixed sidebar is desktop only.');
  await page.setViewportSize({ width: 1280, height: 640 });
  await setupAdminMocks(page); await installScaleRoutes(page, buildScaleData());
  await page.goto('/admin/companies/');
  const list = page.getByRole('navigation', { name: 'Administration' }).locator('.admin-nav-scroll');
  await expect(list).toHaveAttribute('data-more', 'true', { timeout: 15000 });
  await list.evaluate(el => { el.scrollTop = el.scrollHeight; el.dispatchEvent(new Event('scroll')); });
  await expect(list).toHaveAttribute('data-more', 'false');
  await page.setViewportSize({ width: 1280, height: 1000 });
  await expect(list).toHaveAttribute('data-more', 'false');
});

test('a failed load is said inline with Retry, not also as a toast', async ({ page }) => {
  await setupAdminMocks(page);
  let fail = true;
  await page.route(/\/api\/v1\/admin\/expenses(\?.*)?$/, route => fail ? route.fulfill({ status: 503, headers, json: {} }) : route.fulfill({ headers, json: [] }));
  await page.goto('/admin/expenses/');
  const alert = page.getByRole('alert').filter({ hasText: 'Expenses could not be loaded.' });
  await expect(alert).toBeVisible({ timeout: 15000 });
  await expect(page.locator('.mantine-Notification-root')).toHaveCount(0);
  fail = false;
  await alert.getByRole('button', { name: 'Retry' }).click();
  await expect(alert).toHaveCount(0);
});
