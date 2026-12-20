import { test, expect, type Page } from '@playwright/test';
import { setupAdminMocks } from './admin-helpers';

// Employees and Services polish: people get an initials avatar and a readable role, the employee page opens with a
// profile header and a list of facts, and each service shows its icon. Runs on chromium-desktop and mobile-touch.

const headers = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*', 'Access-Control-Allow-Methods': '*' };
const AINO = { id: '6f1c2a8e-0000-4000-8000-0000000000a1', firstName: 'Aino', lastName: 'Korhonen', email: 'aino@example.fi', phone: '',
  role: 'employee', isActive: true, payRate: 16.5, businessId: '1234567-8', keycloakUserId: 'kc-a1' };

async function mockEmployees(page: Page) {
  await page.route('**/api/v1/admin/employees**', route => {
    if (route.request().method() === 'OPTIONS') return route.fulfill({ headers, status: 200 });
    return route.fulfill({ headers, json: [AINO] });
  });
}

const service = (id: string, name: string, icon: string) => ({ id, slug: id, category: 'Home', name: { values: { en: name, fi: name } },
  description: { values: { en: 'Regular cleaning', fi: 'Siivous' } }, additionalInfo: null, icon, imageUrl: '', durationMinutes: 120, priceNet: 80,
  vatRatePercent: 25.5, isActive: true, isFeatured: false, sortOrder: 1 });

async function showAll(page: Page, projectName: string) {
  if (projectName !== 'chromium-desktop') await page.evaluate(() => document.getElementById('mock-test-style')?.remove());
}

test('employee rows show an initials avatar and a readable role', async ({ page }, info) => {
  await setupAdminMocks(page);
  await mockEmployees(page);
  await page.goto('/admin/employees/');
  await expect(page.getByRole('heading', { name: 'Employees', level: 1 })).toBeVisible({ timeout: 15000 });
  await showAll(page, info.project.name);
  const row = page.getByRole('row').filter({ hasText: 'Aino Korhonen' }).first();
  const avatar = row.locator('.admin-person-avatar');
  await expect(avatar).toBeVisible();
  await expect(avatar).toHaveText('AK');
  // The avatar repeats the name, so screen readers skip it.
  await expect(avatar).toHaveAttribute('aria-hidden', 'true');
  await expect(row.getByText('Employee', { exact: true })).toBeVisible();
  await expect(row.getByText('employee', { exact: true })).toHaveCount(0);
});

test('the employee page opens with a profile header and a list of facts', async ({ page }, info) => {
  await setupAdminMocks(page);
  await mockEmployees(page);
  await page.goto(`/admin/employees/person/?id=${AINO.id}`);
  await expect(page.getByRole('heading', { name: 'Aino Korhonen', level: 1 })).toBeVisible({ timeout: 15000 });
  await showAll(page, info.project.name);
  const head = page.locator('.admin-profile-head');
  await expect(head).toBeVisible();
  await expect(head.locator('.admin-person-avatar')).toHaveText('AK');
  await expect(head).toContainText('aino@example.fi');
  await expect(head).toContainText('Employee');
  await expect(head.getByText('Active', { exact: true })).toBeVisible();
  const fact = (term: string) => page.locator('.admin-fact').filter({ has: page.getByRole('term').filter({ hasText: term }) }).getByRole('definition');
  await expect(fact('Name')).toHaveText('Aino Korhonen');
  await expect(fact('Email')).toHaveText('aino@example.fi');
  await expect(fact('Role')).toHaveText('Employee');
  await expect(fact('Status')).toHaveText('Active');
});

test('each service row shows its icon next to the name', async ({ page }, info) => {
  await setupAdminMocks(page);
  await page.route(/\/api\/v1\/admin\/services(\?.*)?$/, route => route.request().method() === 'OPTIONS'
    ? route.fulfill({ headers, status: 200 })
    : route.fulfill({ headers, json: [service('s1', 'Home cleaning', 'sparkles'), service('s2', 'Window washing', 'droplets'), service('s3', 'Unknown', '')] }));
  await page.goto('/admin/services/');
  await expect(page.getByRole('heading', { name: 'Services', level: 1 })).toBeVisible({ timeout: 15000 });
  await showAll(page, info.project.name);
  const rows = page.getByRole('row').filter({ has: page.getByRole('button', { name: /^Actions for / }) });
  await expect(rows.first()).toBeVisible();
  const count = await rows.count();
  expect(count).toBe(3);
  for (let i = 0; i < count; i++) await expect(rows.nth(i).locator('.admin-service-icon svg')).toBeVisible();
});
