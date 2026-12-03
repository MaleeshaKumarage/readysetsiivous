import { test, expect, type Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { setupAdminMocks } from './admin-helpers';

// An employee's agreements (freelancer contracts) live on the employee's own page, Agreements tab, opened from the
// Employees list. They work exactly like a company's: a PDF, signers, signing links, activity and cancellation.
// They never appear among customer agreements. Runs on chromium-desktop and mobile-touch.

const headers = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*', 'Access-Control-Allow-Methods': '*' };
const AINO = '6f1c2a8e-0000-4000-8000-0000000000a1';
const MIKA = '6f1c2a8e-0000-4000-8000-0000000000a2';
const LEA = '6f1c2a8e-0000-4000-8000-0000000000a3';
const GONE = '6f1c2a8e-0000-4000-8000-0000000000a4';
const employee = (id: string, firstName: string, lastName: string, isActive = true) =>
  ({ id, firstName, lastName, email: `${firstName.toLowerCase()}@example.fi`, phone: '', role: 'employee', isActive, payRate: 16.5, keycloakUserId: 'kc-' + id });
const EMPLOYEES = [employee(AINO, 'Aino', 'Korhonen'), employee(MIKA, 'Mika', 'Laine'), employee(LEA, 'Lea', 'Mäki', false)];
const signer = (id: string, name: string, status = 'Pending') => ({ id, name, email: `${id}@example.fi`, status, token: `token-${id}` });
const AINO_CONTRACT = { id: 'ea1', title: 'Freelancer contract 2026', code: 'K7Q2', status: 'PartiallySigned', isActive: true, signerCount: 2, signedCount: 1,
  createdUtc: '2026-11-01T08:00:00Z', hasSignedEvidence: true, companyId: '00000000-0000-0000-0000-000000000000', companyName: null, employeeId: AINO, employeeName: 'Aino Korhonen' };
const OLD_CONTRACT = { ...AINO_CONTRACT, id: 'ea2', title: 'Old contract', code: 'Z9X1', status: 'Draft', isActive: false, signedCount: 0, hasSignedEvidence: false,
  employeeId: GONE, employeeName: 'Removed employee' };
const COMPANY_AGREEMENT = { id: 'ca1', title: 'Service agreement', code: 'C1C1', status: 'Draft', isActive: true, signerCount: 1, signedCount: 0,
  createdUtc: '2026-10-01T08:00:00Z', hasSignedEvidence: false, companyId: 'company-a', companyName: 'Company A Oy' };

const personPage = (id: string) => `/admin/employees/person/?id=${id}&section=agreements`;
const heading = (page: Page, name: string) => page.getByRole('heading', { name, level: 1 });

async function setup(page: Page) {
  await setupAdminMocks(page);
  const lists: string[] = [];
  const created: { fields: Record<string, string> }[] = [];
  const moves: { id: string; body: unknown }[] = [];
  const move = { status: 200, json: {} as object };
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
    if (request.method() === 'POST' && url.pathname.endsWith('/move-to-employee')) {
      moves.push({ id: url.pathname.split('/').at(-2)!, body: request.postDataJSON() });
      return route.fulfill({ headers, status: move.status, json: move.json });
    }
    if (url.pathname.endsWith('/agreements/ea1')) return route.fulfill({ headers, json: { ...AINO_CONTRACT, completedUtc: null,
      signers: [signer('aino', 'Aino Korhonen', 'Signed'), signer('office', 'Office Manager')] } });
    if (url.pathname.endsWith('/agreements/ca1')) return route.fulfill({ headers, json: { ...COMPANY_AGREEMENT, status: 'Completed', signedCount: 1, completedUtc: '2026-10-02T08:00:00Z',
      signers: [signer('aino', 'Aino Korhonen', 'Signed')] } });
    lists.push(url.search);
    const employeeId = url.searchParams.get('employeeId');
    if (employeeId) return route.fulfill({ headers, json: [AINO_CONTRACT, OLD_CONTRACT].filter(a => a.employeeId === employeeId) });
    return route.fulfill({ headers, json: move.status === 200 && moves.length ? [] : [COMPANY_AGREEMENT] });
  });
  return { lists, created, moves, move };
}

test('an employee page lists only that employee\'s agreements, with the Agreements tab and no company repair panel', async ({ page }, info) => {
  const { lists } = await setup(page);
  await page.goto('/admin/');
  if (info.project.name !== 'chromium-desktop') {
    await page.evaluate(() => document.getElementById('mock-test-style')?.remove());
  }
  await page.goto(personPage(AINO));
  await expect(heading(page, 'Aino Korhonen')).toBeVisible({ timeout: 15000 });
  const table = page.getByRole('table');
  await expect(table.getByRole('row', { name: /Freelancer contract 2026/ })).toBeVisible();
  await expect(table).not.toContainText('Service agreement');
  await expect(page.getByText('Legacy agreements needing a company link')).toHaveCount(0);
  expect([...new Set(lists)]).toEqual([`?employeeId=${AINO}`]);
});

test('an employee row has an Open button like a company row, and the name is not a link', async ({ page }) => {
  await setup(page);
  await page.goto('/admin/employees/');
  await expect(page.getByRole('heading', { name: 'Employees', level: 1 })).toBeVisible({ timeout: 15000 });
  const row = page.getByRole('row', { name: /Aino Korhonen/ });
  await expect(row.getByRole('link', { name: 'Open Aino Korhonen' })).toBeVisible();
  await expect(row.getByRole('link', { name: 'Aino Korhonen', exact: true })).toHaveCount(0);
});

test('the Employee agreements menu item is gone; agreements open from the employee', async ({ page }) => {
  await setup(page);
  await page.goto('/admin/employees/');
  await expect(page.getByRole('heading', { name: 'Employees', level: 1 })).toBeVisible({ timeout: 15000 });
  await expect(page.getByRole('navigation', { name: 'Administration' }).getByRole('link', { name: 'Employee agreements' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Agreements', exact: true })).toHaveCount(0);
  await page.getByRole('link', { name: 'Open Aino Korhonen' }).click();
  await expect(page).toHaveURL(new RegExp(`/admin/employees/person/\\?id=${AINO}$`), { timeout: 15000 });
  await page.getByRole('tab', { name: 'Agreements' }).click();
  await expect(page.getByRole('row', { name: /Freelancer contract 2026/ })).toBeVisible();
});

test('a new agreement on an employee is with that employee, who is the first signer', async ({ page }) => {
  const { created } = await setup(page);
  await page.goto(personPage(AINO));
  await expect(heading(page, 'Aino Korhonen')).toBeVisible({ timeout: 15000 });
  await page.getByRole('button', { name: 'New employee agreement', exact: true }).click();
  const form = page.getByRole('dialog', { name: 'New employee agreement' });
  await expect(form.getByRole('textbox', { name: /^Employee/ })).toHaveCount(0);
  await expect(form.getByPlaceholder('Name', { exact: true })).toHaveValue('Aino Korhonen');
  await expect(form.getByPlaceholder('Email', { exact: true })).toHaveValue('aino@example.fi');
  await form.getByRole('textbox', { name: /^Title/ }).fill('Freelancer contract 2027');
  await form.getByRole('button', { name: 'Add signer' }).click();
  await form.getByPlaceholder('Name', { exact: true }).nth(1).fill('Office Manager');
  await form.getByPlaceholder('Email', { exact: true }).nth(1).fill('office@example.fi');
  await form.locator('input[type="file"]').setInputFiles({ name: 'contract.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4 synthetic') });
  await form.getByRole('button', { name: 'Create', exact: true }).click();

  const done = page.getByRole('dialog', { name: 'Agreement Created Successfully' });
  await expect(done).toContainText('Freelancer contract 2027');
  await expect(done.getByRole('button', { name: 'Copy link' })).toHaveCount(2);
  expect(created).toHaveLength(1);
  expect(created[0].fields.employeeId).toBe(AINO);
  expect(created[0].fields).not.toHaveProperty('companyId');
  expect(JSON.parse(created[0].fields.signersJson)).toEqual([{ name: 'Aino Korhonen', email: 'aino@example.fi' }, { name: 'Office Manager', email: 'office@example.fi' }]);
});

test('the signers dialog of an employee agreement offers the same signing links and changes', async ({ page }) => {
  await setup(page);
  await page.goto(personPage(AINO));
  await page.getByRole('row', { name: /Freelancer contract 2026/ }).getByRole('button', { name: 'Signers' }).click({ timeout: 15000 });
  const dialog = page.getByRole('dialog', { name: 'Freelancer contract 2026' });
  await expect(dialog).toContainText('Signers (1/2 signed)');
  await expect(dialog.getByRole('button', { name: 'Copy link' })).toHaveCount(2);
  await expect(dialog.getByRole('button', { name: 'Remove signer Office Manager' })).toBeVisible();
  await expect(dialog.getByRole('button', { name: 'Remove signer Aino Korhonen' })).toHaveCount(0);
  await expect(dialog.getByRole('button', { name: 'Cancel agreement' })).toBeVisible();
  await expect(dialog.getByRole('button', { name: 'Move to employee' })).toHaveCount(0);
});

const openCompanyAgreement = async (page: Page) => {
  await page.goto('/admin/agreements/');
  await page.getByRole('row', { name: /Service agreement/ }).getByRole('button', { name: 'Signers' }).click({ timeout: 15000 });
  return page.getByRole('dialog', { name: 'Service agreement' });
};

test('a signed company agreement moves to an employee and leaves the company list', async ({ page }) => {
  const { moves } = await setup(page);
  const dialog = await openCompanyAgreement(page);
  await expect(dialog).toContainText('Signers (1/1 signed)');
  await dialog.getByRole('textbox', { name: 'Employee email' }).fill('aino@example.fi');
  page.once('dialog', confirm => { expect(confirm.message()).toContain('Signed copies, signatures and links are kept'); void confirm.accept(); });
  await dialog.getByRole('button', { name: 'Move to employee' }).click();

  await expect(page.getByText('is now on the employee\'s Agreements tab')).toBeVisible();
  await expect(dialog).toBeHidden();
  expect(moves).toEqual([{ id: 'ca1', body: { employeeEmail: 'aino@example.fi' } }]);
  await expect(page.getByText('No agreements yet.')).toBeVisible();
});

test('a refused move keeps the agreement and explains why', async ({ page }) => {
  const { moves, move } = await setup(page);
  Object.assign(move, { status: 400, json: { title: 'Validation failed', errors: { EmployeeEmail: ['No active employee uses this email address.'] } } });
  const dialog = await openCompanyAgreement(page);
  await dialog.getByRole('textbox', { name: 'Employee email' }).fill('nobody@example.fi');
  page.once('dialog', confirm => void confirm.accept());
  await dialog.getByRole('button', { name: 'Move to employee' }).click();

  await expect(dialog.getByRole('alert')).toContainText('No active employee uses this email address.');
  await expect(dialog).toBeVisible();
  expect(moves).toHaveLength(1);
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  await expect(page.getByRole('row', { name: /Service agreement/ })).toBeVisible();
});

test('declining the move confirmation sends nothing', async ({ page }) => {
  const { moves } = await setup(page);
  const dialog = await openCompanyAgreement(page);
  await dialog.getByRole('textbox', { name: 'Employee email' }).fill('aino@example.fi');
  page.once('dialog', confirm => void confirm.dismiss());
  await dialog.getByRole('button', { name: 'Move to employee' }).click();
  await expect(dialog).toBeVisible();
  expect(moves).toHaveLength(0);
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

test('an employee page has no WCAG 2.2 A/AA violations', async ({ page }) => {
  await setup(page);
  await page.goto(personPage(AINO));
  await expect(page.getByRole('row', { name: /Freelancer contract 2026/ })).toBeVisible({ timeout: 15000 });
  const results = await new AxeBuilder({ page }).include('main').withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']).analyze();
  expect(results.violations.flatMap(v => v.nodes.map(n => `${v.id}: ${n.target.join(' ')}`))).toEqual([]);
});
