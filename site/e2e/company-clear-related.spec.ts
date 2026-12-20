import { test, expect, type Page, type Route } from '@playwright/test';
import { answerConfirm } from './confirm-helpers';
import { setupAdminMocks } from './admin-helpers';

const headers = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Methods': 'GET,POST,PUT,DELETE,OPTIONS', 'Access-Control-Allow-Headers': 'Authorization,Content-Type' };
const SHIFT_REASON = 'This company still has 2 active shift(s). Deactivate or move them first, then deactivate the company.';
const HISTORY_REASON = 'This company has paid invoices. Paid invoices are kept as the record of what was paid; issue a credit note for any correction, then clear again.';
const BRANCH_REASON = "Delete or move the company's branches before deleting it.";
const CLEAR_BUTTON = 'Delete related work orders, unassign employees and clear all places';
const DIALOG = 'Clear related work orders and places?';
const PARTNER_REASON = 'This company has partner request history and must be retained.';

const activeCompany = { id: 'company-a', businessId: '1234567-8', name: 'Busy Oy', contactName: '', contactEmail: '', contactPhone: '', notes: '', isActive: true, isPartnerEnabled: false };
const inactiveCompany = { ...activeCompany, isActive: false };

async function routeCompanies(page: Page, company: typeof activeCompany) {
  await page.route(/\/api\/v1\/admin\/companies(?:\?.*)?$/, route => {
    if (route.request().method() === 'OPTIONS') return route.fulfill({ headers, status: 200 });
    return route.fulfill({ headers, json: { items: [company], total: 1 } });
  });
}

test('clearing a refused deactivation deletes the shifts and places, then deactivates the company', async ({ page }) => {
  await setupAdminMocks(page);
  const clearCalls: string[] = [];
  const clearUrls: string[] = [];
  let deactivateCalls = 0;
  await page.route(/\/api\/v1\/admin\/companies\/company-a\/deactivate$/, route => {
    if (route.request().method() === 'OPTIONS') return route.fulfill({ headers, status: 200 });
    deactivateCalls++;
    if (deactivateCalls === 1) return route.fulfill({ headers, status: 409, json: { title: 'Shift conflict', detail: SHIFT_REASON } });
    return route.fulfill({ headers, status: 204 });
  });
  await page.route(/\/api\/v1\/admin\/companies\/company-a\/clear-related(?:\?.*)?$/, route => {
    if (route.request().method() === 'OPTIONS') return route.fulfill({ headers, status: 200 });
    clearCalls.push(route.request().method());
    clearUrls.push(route.request().url());
    return route.fulfill({ headers, json: { shiftsDeleted: 2, employeesUnassigned: 3, branchesDeleted: 1 } });
  });
  await routeCompanies(page, activeCompany);
  await page.goto('/admin/companies/');
  await page.getByRole('button', { name: 'Deactivate', exact: true }).first().click();

  const dialog = page.getByRole('dialog', { name: DIALOG });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByText(SHIFT_REASON)).toBeVisible();
  await dialog.getByRole('button', { name: CLEAR_BUTTON }).click();
  await expect(dialog).toBeHidden();
  expect(clearCalls).toEqual(['POST']);
  expect(clearUrls).toHaveLength(1);
  expect(deactivateCalls).toBe(2);
});

test('skip deletion leaves the shifts, places and the company untouched', async ({ page }) => {
  await setupAdminMocks(page);
  const clearCalls: string[] = [];
  let deactivateCalls = 0;
  await page.route(/\/api\/v1\/admin\/companies\/company-a\/deactivate$/, route => {
    if (route.request().method() === 'OPTIONS') return route.fulfill({ headers, status: 200 });
    deactivateCalls++;
    return route.fulfill({ headers, status: 409, json: { title: 'Shift conflict', detail: SHIFT_REASON } });
  });
  await page.route(/\/api\/v1\/admin\/companies\/company-a\/clear-related(?:\?.*)?$/, route => {
    if (route.request().method() === 'OPTIONS') return route.fulfill({ headers, status: 200 });
    clearCalls.push(route.request().method());
    return route.fulfill({ headers, json: { shiftsDeleted: 0, employeesUnassigned: 0, branchesDeleted: 0 } });
  });
  await routeCompanies(page, activeCompany);
  await page.goto('/admin/companies/');
  await page.getByRole('button', { name: 'Deactivate', exact: true }).first().click();

  const dialog = page.getByRole('dialog', { name: DIALOG });
  await expect(dialog).toBeVisible();
  await dialog.getByRole('button', { name: 'Skip deletion' }).click();
  await expect(dialog).toBeHidden();
  expect(clearCalls).toEqual([]);
  expect(deactivateCalls).toBe(1);
  await expect(page.getByRole('button', { name: 'Deactivate', exact: true }).first()).toBeVisible();
});

test('when the clear is refused for paid invoices nothing changes and the reason is shown', async ({ page }) => {
  await setupAdminMocks(page);
  let deactivateCalls = 0;
  await page.route(/\/api\/v1\/admin\/companies\/company-a\/deactivate$/, route => {
    if (route.request().method() === 'OPTIONS') return route.fulfill({ headers, status: 200 });
    deactivateCalls++;
    return route.fulfill({ headers, status: 409, json: { title: 'Shift conflict', detail: SHIFT_REASON } });
  });
  await page.route(/\/api\/v1\/admin\/companies\/company-a\/clear-related(?:\?.*)?$/, route => {
    if (route.request().method() === 'OPTIONS') return route.fulfill({ headers, status: 200 });
    return route.fulfill({ headers, status: 409, json: { title: 'Delete conflict', detail: HISTORY_REASON } });
  });
  await routeCompanies(page, activeCompany);
  await page.goto('/admin/companies/');
  await page.getByRole('button', { name: 'Deactivate', exact: true }).first().click();

  const dialog = page.getByRole('dialog', { name: DIALOG });
  await dialog.getByRole('button', { name: CLEAR_BUTTON }).click();
  await expect(page.locator('.mantine-Notification-root').filter({ hasText: HISTORY_REASON })).toBeVisible();
  await expect(dialog).toBeVisible();
  expect(deactivateCalls).toBe(1);
});

const SUMMARY = { branches: 1, shifts: 2, shiftsWithChecklists: 1, invoices: 3, paidInvoices: 1, agreements: 1, checklistSubmissions: 4, partnerRequests: 2, partnerAccounts: 1, templates: 1, leads: 1 };
const REMOVED = { shiftsRemoved: 2, placesRemoved: 1, invoicesRemoved: 0, companyRemoved: false };

// Routes the removal summary and the removal request. `bodies` collects each removal request body.
async function routeRemoval(page: Page, bodies: unknown[], removeResponse?: (route: Route) => unknown) {
  await page.route(/\/api\/v1\/admin\/companies\/company-a\/removal-summary(?:\?.*)?$/, route => {
    if (route.request().method() === 'OPTIONS') return route.fulfill({ headers, status: 200 });
    return route.fulfill({ headers, json: SUMMARY });
  });
  await page.route(/\/api\/v1\/admin\/companies\/company-a\/remove$/, route => {
    if (route.request().method() === 'OPTIONS') return route.fulfill({ headers, status: 200 });
    bodies.push(route.request().postDataJSON());
    if (removeResponse) return removeResponse(route);
    return route.fulfill({ headers, json: REMOVED });
  });
}

// Routes a delete that is refused with `reason`, so the removal dialog opens.
async function routeRefusedDelete(page: Page, reason: string) {
  let deleteCalls = 0;
  await page.route(/\/api\/v1\/admin\/companies\/company-a$/, route => {
    if (route.request().method() === 'OPTIONS') return route.fulfill({ headers, status: 200 });
    if (route.request().method() !== 'DELETE') return route.fallback();
    deleteCalls++;
    return route.fulfill({ headers, status: 409, json: { title: 'Record cannot be deleted', detail: reason } });
  });
  return () => deleteCalls;
}

async function openRemovalFromDelete(page: Page) {
  await page.getByRole('tab', { name: /inactive/i }).click();
  await page.getByRole('button', { name: 'Delete', exact: true }).first().click();
  await answerConfirm(page, true);
  const dialog = page.getByRole('dialog', { name: 'Remove company' });
  await expect(dialog).toBeVisible();
  return dialog;
}

test('a refused delete opens the removal dialog with what it will remove', async ({ page }) => {
  await setupAdminMocks(page);
  await routeCompanies(page, inactiveCompany);
  const bodies: unknown[] = [];
  await routeRemoval(page, bodies);
  await routeRefusedDelete(page, BRANCH_REASON);
  await page.goto('/admin/companies/');

  const dialog = await openRemovalFromDelete(page);
  await expect(dialog.getByText(BRANCH_REASON)).toBeVisible();
  await expect(dialog.getByRole('checkbox', { name: /^Places \(1\)/ })).toBeVisible();
  await expect(dialog.getByRole('checkbox', { name: /^Work orders \(2, 1 with completed checklists\)/ })).toBeVisible();
  await expect(dialog.getByRole('checkbox', { name: /^Invoices \(3, 1 paid\)/ })).toBeVisible();
  expect(bodies).toEqual([]);
});

test('places need their shifts: ticking places ticks shifts, unticking shifts unticks places', async ({ page }) => {
  await setupAdminMocks(page);
  await routeCompanies(page, inactiveCompany);
  await routeRemoval(page, []);
  await routeRefusedDelete(page, BRANCH_REASON);
  await page.goto('/admin/companies/');

  const dialog = await openRemovalFromDelete(page);
  const places = dialog.getByRole('checkbox', { name: /^Places/ });
  const shifts = dialog.getByRole('checkbox', { name: /^Work orders/ });
  await places.check();
  await expect(shifts).toBeChecked();
  await shifts.uncheck();
  await expect(places).not.toBeChecked();
});

test('ticking places and shifts removes those and keeps the company and its invoices', async ({ page }) => {
  await setupAdminMocks(page);
  await routeCompanies(page, inactiveCompany);
  const bodies: unknown[] = [];
  await routeRemoval(page, bodies);
  await routeRefusedDelete(page, BRANCH_REASON);
  await page.goto('/admin/companies/');

  const dialog = await openRemovalFromDelete(page);
  await dialog.getByRole('checkbox', { name: /^Places/ }).check();
  await dialog.getByRole('button', { name: 'Remove selected' }).click();
  await expect(dialog).toBeHidden();
  expect(bodies).toEqual([{ branches: true, shifts: true, invoices: false, confirmPaidInvoices: false }]);
});

test('ticking all three shows what else goes, and paid invoices need the company name typed first', async ({ page }) => {
  await setupAdminMocks(page);
  await routeCompanies(page, inactiveCompany);
  const bodies: unknown[] = [];
  await routeRemoval(page, bodies);
  await routeRefusedDelete(page, BRANCH_REASON);
  await page.goto('/admin/companies/');

  const dialog = await openRemovalFromDelete(page);
  await dialog.getByRole('checkbox', { name: /^Places/ }).check();
  await dialog.getByRole('checkbox', { name: /^Invoices/ }).check();
  await expect(dialog.getByText(/also removes the company record/)).toBeVisible();
  await expect(dialog.getByText(/1 signed agreement/)).toBeVisible();
  const remove = dialog.getByRole('button', { name: 'Remove selected' });
  const name = dialog.getByLabel(/Type “Busy Oy” to confirm removing 1 paid invoice/);
  await expect(remove).toBeDisabled();
  await name.fill('Busy');
  await expect(remove).toBeDisabled();
  await name.fill('Busy Oy');
  await expect(remove).toBeEnabled();
  await remove.click();
  await expect(dialog).toBeHidden();
  expect(bodies).toEqual([{ branches: true, shifts: true, invoices: true, confirmPaidInvoices: true }]);
});

test('skip on a refused delete changes nothing and the company stays', async ({ page }) => {
  await setupAdminMocks(page);
  await routeCompanies(page, inactiveCompany);
  const bodies: unknown[] = [];
  await routeRemoval(page, bodies);
  const deleteCalls = await routeRefusedDelete(page, BRANCH_REASON);
  await page.goto('/admin/companies/');

  const dialog = await openRemovalFromDelete(page);
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await expect(dialog).toBeHidden();
  expect(bodies).toEqual([]);
  expect(deleteCalls()).toBe(1);
  await expect(page.getByRole('button', { name: 'Delete', exact: true }).first()).toBeVisible();
});

test('a refused removal shows the reason and keeps the dialog open', async ({ page }) => {
  await setupAdminMocks(page);
  await routeCompanies(page, inactiveCompany);
  const bodies: unknown[] = [];
  await routeRemoval(page, bodies, route => route.fulfill({ headers, status: 409, json: { title: 'Record cannot be deleted', detail: HISTORY_REASON } }));
  await routeRefusedDelete(page, BRANCH_REASON);
  await page.goto('/admin/companies/');

  const dialog = await openRemovalFromDelete(page);
  await dialog.getByRole('checkbox', { name: /^Places/ }).check();
  await dialog.getByRole('button', { name: 'Remove selected' }).click();
  await expect(dialog.getByRole('alert').filter({ hasText: HISTORY_REASON })).toBeVisible();
  await expect(dialog).toBeVisible();
  expect(bodies).toHaveLength(1);
});

test('a partner refusal on delete also opens the removal dialog, which names the partner accounts', async ({ page }) => {
  await setupAdminMocks(page);
  await routeCompanies(page, inactiveCompany);
  await routeRemoval(page, []);
  await routeRefusedDelete(page, PARTNER_REASON);
  await page.goto('/admin/companies/');

  const dialog = await openRemovalFromDelete(page);
  await expect(dialog.getByText(PARTNER_REASON)).toBeVisible();
  await dialog.getByRole('checkbox', { name: /^Places/ }).check();
  await dialog.getByRole('checkbox', { name: /^Invoices/ }).check();
  await expect(dialog.getByText(/1 partner account\(s\) are deactivated and their login is disabled/)).toBeVisible();
});

test('a successful removal of the whole company shows the summary lines and drops the company from the list', async ({ page }) => {
  await setupAdminMocks(page);
  let removed = false;
  await page.route(/\/api\/v1\/admin\/companies(?:\?.*)?$/, route => {
    if (route.request().method() === 'OPTIONS') return route.fulfill({ headers, status: 200 });
    return route.fulfill({ headers, json: { items: removed ? [] : [inactiveCompany], total: removed ? 0 : 1 } });
  });
  const bodies: unknown[] = [];
  await routeRemoval(page, bodies, route => {
    removed = true;
    return route.fulfill({ headers, json: { ...REMOVED, companyRemoved: true } });
  });
  await routeRefusedDelete(page, BRANCH_REASON);
  await page.goto('/admin/companies/');

  const dialog = await openRemovalFromDelete(page);
  await dialog.getByRole('checkbox', { name: /^Places/ }).check();
  await dialog.getByRole('checkbox', { name: /^Invoices/ }).check();
  await expect(dialog.getByText(/4 checklist submission\(s\) and 2 partner request\(s\)/)).toBeVisible();
  await expect(dialog.getByText(/1 template\(s\) and 1 lead\(s\) are kept and unlinked/)).toBeVisible();
  await dialog.getByLabel(/Type “Busy Oy” to confirm removing 1 paid invoice/).fill('Busy Oy');
  await dialog.getByRole('button', { name: 'Remove selected' }).click();

  await expect(dialog).toBeHidden();
  expect(bodies).toEqual([{ branches: true, shifts: true, invoices: true, confirmPaidInvoices: true }]);
  await expect(page.getByRole('button', { name: 'Open Busy Oy' })).toHaveCount(0);
});

test('while a removal is running, Cancel is disabled and Escape does not close the dialog', async ({ page }) => {
  await setupAdminMocks(page);
  await routeCompanies(page, inactiveCompany);
  let release: () => void = () => {};
  const gate = new Promise<void>(resolve => { release = resolve; });
  const bodies: unknown[] = [];
  await routeRemoval(page, bodies, async route => {
    await gate;
    return route.fulfill({ headers, json: REMOVED });
  });
  await routeRefusedDelete(page, BRANCH_REASON);
  await page.goto('/admin/companies/');

  const dialog = await openRemovalFromDelete(page);
  await dialog.getByRole('checkbox', { name: /^Places/ }).check();
  await dialog.getByRole('button', { name: 'Remove selected' }).click();
  await expect(dialog.getByRole('button', { name: 'Cancel' })).toBeDisabled();
  await page.keyboard.press('Escape');
  await expect(dialog).toBeVisible();
  release();
  await expect(dialog).toBeHidden();
  expect(bodies).toHaveLength(1);
});

test('when the removal summary cannot be loaded, the page says so and no dialog opens', async ({ page }) => {
  await setupAdminMocks(page);
  await routeCompanies(page, inactiveCompany);
  await page.route(/\/api\/v1\/admin\/companies\/company-a\/removal-summary(?:\?.*)?$/, route => {
    if (route.request().method() === 'OPTIONS') return route.fulfill({ headers, status: 200 });
    return route.fulfill({ headers, status: 500, json: { title: 'Server error', detail: 'Summary failed' } });
  });
  await routeRefusedDelete(page, BRANCH_REASON);
  await page.goto('/admin/companies/');

  await page.getByRole('tab', { name: /inactive/i }).click();
  await page.getByRole('button', { name: 'Delete', exact: true }).first().click();
  await answerConfirm(page, true);

  await expect(page.getByText('Could not load what would be removed. Please retry.')).toBeVisible();
  await expect(page.getByRole('dialog', { name: 'Remove company' })).toBeHidden();
});

test('the name input for paid invoices appears only while invoices is ticked', async ({ page }) => {
  await setupAdminMocks(page);
  await routeCompanies(page, inactiveCompany);
  await routeRemoval(page, []);
  await routeRefusedDelete(page, BRANCH_REASON);
  await page.goto('/admin/companies/');

  const dialog = await openRemovalFromDelete(page);
  const name = dialog.getByLabel(/Type “Busy Oy” to confirm removing 1 paid invoice/);
  await expect(name).toBeHidden();
  await dialog.getByRole('checkbox', { name: /^Invoices/ }).check();
  await expect(name).toBeVisible();
  await dialog.getByRole('checkbox', { name: /^Invoices/ }).uncheck();
  await expect(name).toBeHidden();
});

test('ticking only invoices sends an invoices-only removal', async ({ page }) => {
  await setupAdminMocks(page);
  await routeCompanies(page, inactiveCompany);
  const bodies: unknown[] = [];
  await routeRemoval(page, bodies);
  await routeRefusedDelete(page, BRANCH_REASON);
  await page.goto('/admin/companies/');

  const dialog = await openRemovalFromDelete(page);
  await dialog.getByRole('checkbox', { name: /^Invoices/ }).check();
  await dialog.getByLabel(/Type “Busy Oy” to confirm removing 1 paid invoice/).fill('Busy Oy');
  await dialog.getByRole('button', { name: 'Remove selected' }).click();

  await expect(dialog).toBeHidden();
  expect(bodies).toEqual([{ branches: false, shifts: false, invoices: true, confirmPaidInvoices: true }]);
});

test('with no paid invoices, ticking invoices needs no name and sends no paid confirmation', async ({ page }) => {
  await setupAdminMocks(page);
  await routeCompanies(page, inactiveCompany);
  const bodies: unknown[] = [];
  await routeRemoval(page, bodies);
  // Registered after routeRemoval, so this route takes precedence: the summary reports no paid invoices.
  await page.route(/\/api\/v1\/admin\/companies\/company-a\/removal-summary(?:\?.*)?$/, route => {
    if (route.request().method() === 'OPTIONS') return route.fulfill({ headers, status: 200 });
    return route.fulfill({ headers, json: { ...SUMMARY, paidInvoices: 0 } });
  });
  await routeRefusedDelete(page, BRANCH_REASON);
  await page.goto('/admin/companies/');

  const dialog = await openRemovalFromDelete(page);
  await dialog.getByRole('checkbox', { name: /^Invoices \(3, 0 paid\)/ }).check();
  await expect(dialog.getByLabel(/to confirm removing/)).toBeHidden();
  await dialog.getByRole('button', { name: 'Remove selected' }).click();

  await expect(dialog).toBeHidden();
  expect(bodies).toEqual([{ branches: false, shifts: false, invoices: true, confirmPaidInvoices: false }]);
});

test('the signed-agreements box is off by default and sends its choice with the clear', async ({ page }) => {
  await setupAdminMocks(page);
  const clearUrls: string[] = [];
  await page.route(/\/api\/v1\/admin\/companies\/company-a\/deactivate$/, route => {
    if (route.request().method() === 'OPTIONS') return route.fulfill({ headers, status: 200 });
    return route.fulfill({ headers, status: 409, json: { title: 'Shift conflict', detail: SHIFT_REASON } });
  });
  await page.route(/\/api\/v1\/admin\/companies\/company-a\/clear-related(?:\?.*)?$/, route => {
    if (route.request().method() === 'OPTIONS') return route.fulfill({ headers, status: 200 });
    clearUrls.push(route.request().url());
    return route.fulfill({ headers, json: { shiftsDeleted: 1, employeesUnassigned: 0, branchesDeleted: 0, invoicesVoided: 0, partnerRecordsDeleted: 0, agreementsDeleted: 0 } });
  });
  await routeCompanies(page, activeCompany);
  await page.goto('/admin/companies/');
  await page.getByRole('button', { name: 'Deactivate', exact: true }).first().click();

  const dialog = page.getByRole('dialog', { name: DIALOG });
  await expect(dialog.getByRole('checkbox', { name: 'Also delete this company\'s signed agreements' })).not.toBeChecked();
  await dialog.getByRole('checkbox', { name: 'Also delete this company\'s signed agreements' }).check();
  await dialog.getByRole('button', { name: CLEAR_BUTTON }).click();
  await expect(dialog).toBeHidden();
  expect(clearUrls).toHaveLength(1);
  expect(new URL(clearUrls[0]).searchParams.get('deleteSignedAgreements')).toBe('true');
});
