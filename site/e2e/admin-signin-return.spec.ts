import { test, expect } from '@playwright/test';
import { setupAdminMocks } from './admin-helpers';

// Opening an office link while signed out signs in and comes back to that link, not to the portal screen.

test('signing in from a deep admin link returns to that page with its query', async ({ page }) => {
  await setupAdminMocks(page, { authenticated: false });
  await page.goto('/admin/work-queue/?booking=b1');
  await expect(page.getByText('Sign in with your ReadySetSiivous admin account.')).toBeVisible();
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect.poll(() => page.evaluate(() => sessionStorage.getItem('__MOCK_LOGIN_RETURN__'))).toBe('/admin/work-queue/?booking=b1');
  await expect(page).toHaveURL(/\/admin\/work-queue\/\?booking=b1$/);
});

test('signing in from the office home returns to the office home', async ({ page }) => {
  await setupAdminMocks(page, { authenticated: false });
  await page.goto('/admin/');
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect.poll(() => page.evaluate(() => sessionStorage.getItem('__MOCK_LOGIN_RETURN__'))).toBe('/admin/');
});
