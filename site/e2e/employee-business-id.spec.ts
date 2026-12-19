import { test, expect, type Page } from '@playwright/test';
import { setupAdminMocks } from './admin-helpers';

// A freelancer employee can carry a Finnish business ID (1234567-8). It is optional, is checked before saving, is sent with
// the employee, and shows on the employee's page. Runs on chromium-desktop and mobile-touch.

const headers = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*', 'Access-Control-Allow-Methods': '*' };
const FREELANCER = { id: '6f1c2a8e-0000-4000-8000-0000000000f1', firstName: 'Niroshan', lastName: 'Nanayakkara', email: 'niroplus@example.fi', phone: '',
  role: 'employee', isActive: true, payRate: 16.5, businessId: '1234567-8', keycloakUserId: 'kc-f1' };

async function setup(page: Page) {
  await setupAdminMocks(page);
  const saved: Record<string, unknown>[] = [];
  await page.route('**/api/v1/admin/employees**', route => {
    const request = route.request();
    if (request.method() === 'OPTIONS') return route.fulfill({ headers, status: 200 });
    if (request.method() === 'POST') {
      saved.push(JSON.parse(request.postData() ?? '{}').fields);
      return route.fulfill({ headers, json: {} });
    }
    return route.fulfill({ headers, json: [FREELANCER] });
  });
  return saved;
}

async function openNew(page: Page) {
  await page.goto('/admin/employees/');
  await expect(page.getByRole('heading', { name: 'Employees', level: 1 })).toBeVisible({ timeout: 15000 });
  await page.getByRole('button', { name: 'Add employee', exact: true }).click();
  const form = page.getByRole('dialog', { name: 'Add employee' });
  await form.getByLabel(/^Email/).fill('new.freelancer@example.fi');
  await form.getByLabel(/^First name/).fill('Maria');
  await form.getByLabel(/^Last name/).fill('Virtanen');
  return form;
}

test('a freelancer business ID is saved with the employee, trimmed', async ({ page }) => {
  const saved = await setup(page);
  const form = await openNew(page);
  await form.getByLabel(/Business ID/).fill(' 1234567-8 ');
  await form.getByRole('button', { name: 'Create employee', exact: true }).click();
  await expect.poll(() => saved.length).toBe(1);
  expect(saved[0]).toMatchObject({ email: 'new.freelancer@example.fi', businessId: '1234567-8' });
});

test('an employee without a business ID saves with none', async ({ page }) => {
  const saved = await setup(page);
  const form = await openNew(page);
  await form.getByRole('button', { name: 'Create employee', exact: true }).click();
  await expect.poll(() => saved.length).toBe(1);
  expect(saved[0].businessId).toBeNull();
});

test('a business ID that is not in the Finnish format is refused before anything is saved', async ({ page }) => {
  const saved = await setup(page);
  const form = await openNew(page);
  await form.getByLabel(/Business ID/).fill('12345678');
  await form.getByRole('button', { name: 'Create employee', exact: true }).click();
  await expect(form.getByText('Business ID must look like 1234567-8: seven digits, a dash and one check digit.')).toBeVisible();
  expect(saved).toHaveLength(0);
});

test('the employee page shows the business ID under Overview', async ({ page }, info) => {
  await setup(page);
  await page.goto(`/admin/employees/person/?id=${FREELANCER.id}`);
  await expect(page.getByRole('heading', { name: 'Niroshan Nanayakkara', level: 1 })).toBeVisible({ timeout: 15000 });
  if (info.project.name !== 'chromium-desktop') await page.evaluate(() => document.getElementById('mock-test-style')?.remove());
  // The overview is a list of label and value pairs.
  await expect(page.locator('.admin-fact').filter({ has: page.getByRole('term').filter({ hasText: 'Business ID' }) }).getByRole('definition')).toHaveText('1234567-8');
});
