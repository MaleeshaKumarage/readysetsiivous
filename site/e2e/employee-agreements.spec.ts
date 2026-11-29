import { test, expect, type Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { setupAdminMocks } from './admin-helpers';

// Employee agreements (People → Employee agreements) work exactly like company agreements: a PDF, signers, signing
// links, signers dialog, activity and cancellation. They are with an employee instead of a company, are listed apart,
// and never appear among customer agreements. Runs on chromium-desktop and mobile-touch.

const headers = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*', 'Access-Control-Allow-Methods': '*' };
const employee = (id: string, firstName: string, lastName: string, isActive = true) =>
  ({ id, firstName, lastName, email: `${id}@example.fi`, phone: '', role: 'employee', isActive, keycloakUserId: 'kc-' + id });
const EMPLOYEES = [employee('aino', 'Aino', 'Korhonen'), employee('mika', 'Mika', 'Laine'), employee('lea', 'Lea', 'Mäki', false)];
const signer = (id: string, name: string, status = 'Pending') => ({ id, name, email: `${id}@example.fi`, status, token: `token-${id}` });
const AINO_CONTRACT = { id: 'ea1', title: 'Freelancer contract 2026', code: 'K7Q2', status: 'PartiallySigned', isActive: true, signerCount: 2, signedCount: 1,
  createdUtc: '2026-11-01T08:00:00Z', hasSignedEvidence: true, companyId: '00000000-0000-0000-0000-000000000000', companyName: null, employeeId: 'aino', employeeName: 'Aino Korhonen' };
const OLD_CONTRACT = { ...AINO_CONTRACT, id: 'ea2', title: 'Old contract', code: 'Z9X1', status: 'Draft', isActive: false, signedCount: 0, hasSignedEvidence: false,
  employeeId: 'gone', employeeName: 'Removed employee' };
const COMPANY_AGREEMENT = { id: 'ca1', title: 'Service agreement', code: 'C1C1', status: 'Draft', isActive: true, signerCount: 1, signedCount: 0,
  createdUtc: '2026-10-01T08:00:00Z', hasSignedEvidence: false, companyId: 'company-a', companyName: 'Company A Oy' };

type Created = { fields: Record<string, string> };

async function setup(page: Page) {
  await setupAdminMocks(page);
  const lists: string[] = [];
  const created: Created[] = [];
  await page.route('**/api/v1/admin/employees**', route => route.fulfill({ headers, json: EMPLOYEES }));
  await page.route('**/api/v1/admin/agreements**', route => {
    const request = route.request();
    const url = new URL(request.url());
    if (request.method() === 'OPTIONS') return route.fulfill({ headers, status: 200 });
    if (url.pathname.endsWith('/legacy-repairs')) return route.fulfill({ headers, json: { agreements: [], companies: [] } });
    if (request.method() === 'POST' && url.pathname.endsWith('/agreements')) {
      const body = request.postDataBuffer()?.toString('latin1') ?? '';
      const fields = Object.fromEntries([...body.matchAll(/name="([^"]+)"\r\n\r\n([^\r]*)\r\n/g)].map(m => [m[1], m[2]]));
      created.push({ fields });
      return route.fulfill({ headers, json: { id: 'ea3', title: fields.title, code: 'N3W1', status: 'Draft', isActive: true, createdUtc: '2026-11-29T10:00:00Z', completedUtc: null,
        signers: JSON.parse(fields.signersJson).map((s: { name: string; email: string }, i: number) => ({ id: `s${i}`, name: s.name, email: s.email, status: 'Pending', token: `new-${i}` })) } });
    }
    if (url.pathname.endsWith('/agreements/ea1')) return route.fulfill({ headers, json: { ...AINO_CONTRACT, completedUtc: null,
      signers: [signer('aino', 'Aino Korhonen', 'Signed'), signer('office', 'Office Manager')] } });
    lists.push(url.search);
    return route.fulfill({ headers, json: url.searchParams.get('party') === 'employee' ? [AINO_CONTRACT, OLD_CONTRACT] : [COMPANY_AGREEMENT] });
  });
  return { lists, created };
}

const heading = (page: Page) => page.getByRole('heading', { name: 'Employee agreements', level: 1 });

test('People → Employee agreements lists only employee agreements, with the employee, and no company repair panel', async ({ page }, info) => {
  const { lists } = await setup(page);
  await page.goto('/admin/');
  if (info.project.name === 'mobile-touch') {
    await page.evaluate(() => document.getElementById('mock-test-style')?.remove());
    await page.getByRole('button', { name: 'Toggle navigation' }).click();
  }
  await page.getByRole('navigation', { name: 'Administration' }).getByRole('link', { name: 'Employee agreements', exact: true }).click();
  await expect(page).toHaveURL(/\/admin\/employee-agreements\/$/, { timeout: 15000 });
  await expect(heading(page)).toBeVisible({ timeout: 15000 });
  const table = page.getByRole('table');
  await expect(table.getByRole('columnheader', { name: 'Employee' })).toBeVisible();
  await expect(table.getByRole('row', { name: /Freelancer contract 2026/ })).toContainText('Aino Korhonen');
  await expect(table).not.toContainText('Service agreement');
  await expect(page.getByText('Legacy agreements needing a company link')).toHaveCount(0);
  await page.getByRole('tab', { name: /Inactive/ }).click();
  await expect(page.getByRole('row', { name: /Old contract/ })).toContainText('Removed employee');
  expect([...new Set(lists)]).toEqual(['?party=employee']);
});

test('creating an employee agreement suggests the employee as signer and sends the employee, never a company', async ({ page }) => {
  const { created } = await setup(page);
  await page.goto('/admin/employee-agreements/');
  await expect(heading(page)).toBeVisible({ timeout: 15000 });
  await page.getByRole('button', { name: 'New agreement', exact: true }).click();
  const form = page.getByRole('dialog', { name: 'New employee agreement' });
  await form.getByRole('button', { name: 'Create', exact: true }).click();
  await expect(form.getByText('Employee, title and PDF are required.')).toBeVisible();

  await form.getByRole('textbox', { name: /^Employee/ }).click();
  await expect(page.getByRole('option', { name: 'Lea Mäki (lea@example.fi) · inactive' })).toBeVisible();
  await page.getByRole('option', { name: 'Mika Laine (mika@example.fi)' }).click();
  await expect(form.getByPlaceholder('Name', { exact: true })).toHaveValue('Mika Laine');
  await expect(form.getByPlaceholder('Email', { exact: true })).toHaveValue('mika@example.fi');
  await form.getByRole('textbox', { name: /^Title/ }).fill('Freelancer contract');
  await form.getByRole('button', { name: 'Add signer' }).click();
  await form.getByPlaceholder('Name', { exact: true }).nth(1).fill('Office Manager');
  await form.getByPlaceholder('Email', { exact: true }).nth(1).fill('office@example.fi');
  await form.locator('input[type="file"]').setInputFiles({ name: 'contract.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4 synthetic') });
  await form.getByRole('button', { name: 'Create', exact: true }).click();

  const done = page.getByRole('dialog', { name: 'Agreement Created Successfully' });
  await expect(done).toContainText('Freelancer contract');
  await expect(done.getByRole('button', { name: 'Copy link' })).toHaveCount(2);
  expect(created).toHaveLength(1);
  expect(created[0].fields.employeeId).toBe('mika');
  expect(created[0].fields).not.toHaveProperty('companyId');
  expect(JSON.parse(created[0].fields.signersJson)).toEqual([{ name: 'Mika Laine', email: 'mika@example.fi' }, { name: 'Office Manager', email: 'office@example.fi' }]);
});

test('an employee row opens a new agreement with that employee already chosen', async ({ page }) => {
  await setup(page);
  await page.goto('/admin/employees/');
  await page.getByRole('link', { name: 'New agreement with Aino Korhonen' }).click();
  await expect(page).toHaveURL(/\/admin\/employee-agreements\/\?employee=aino/, { timeout: 15000 });
  const form = page.getByRole('dialog', { name: 'New employee agreement' });
  await expect(form.getByRole('textbox', { name: /^Employee/ })).toHaveValue('Aino Korhonen (aino@example.fi)');
  await expect(form.getByPlaceholder('Email', { exact: true })).toHaveValue('aino@example.fi');
  await expect(page.getByRole('link', { name: 'New agreement with Lea Mäki' })).toHaveCount(0);
});

test('the signers dialog of an employee agreement offers the same signing links and changes', async ({ page }) => {
  await setup(page);
  await page.goto('/admin/employee-agreements/');
  await page.getByRole('row', { name: /Freelancer contract 2026/ }).getByRole('button', { name: 'Signers' }).click({ timeout: 15000 });
  const dialog = page.getByRole('dialog', { name: 'Freelancer contract 2026' });
  await expect(dialog).toContainText('Signers (1/2 signed)');
  await expect(dialog.getByRole('button', { name: 'Copy link' })).toHaveCount(2);
  await expect(dialog.getByRole('button', { name: 'Remove signer Office Manager' })).toBeVisible();
  await expect(dialog.getByRole('button', { name: 'Remove signer Aino Korhonen' })).toHaveCount(0);
  await expect(dialog.getByRole('button', { name: 'Cancel agreement' })).toBeVisible();
});

test('customer Agreements never list employee agreements and still create with a company', async ({ page }) => {
  const { lists } = await setup(page);
  await page.goto('/admin/agreements/');
  await expect(page.getByRole('heading', { name: 'Agreements', level: 1 })).toBeVisible({ timeout: 15000 });
  await expect(page.getByRole('row', { name: /Service agreement/ })).toContainText('Company A Oy');
  await expect(page.getByRole('table')).not.toContainText('Freelancer contract');
  await page.getByRole('button', { name: 'New agreement', exact: true }).click();
  await expect(page.getByRole('dialog', { name: 'New agreement' }).getByRole('textbox', { name: /^Company/ })).toBeVisible();
  expect([...new Set(lists)]).toEqual(['']);
});

test('the employee agreements page has no WCAG 2.2 A/AA violations', async ({ page }) => {
  await setup(page);
  await page.goto('/admin/employee-agreements/');
  await expect(page.getByRole('row', { name: /Freelancer contract 2026/ })).toBeVisible({ timeout: 15000 });
  const results = await new AxeBuilder({ page }).include('main').withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']).analyze();
  expect(results.violations.flatMap(v => v.nodes.map(n => `${v.id}: ${n.target.join(' ')}`))).toEqual([]);
});
