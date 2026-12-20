import { test, expect, type Page } from '@playwright/test';
import { setupAdminMocks, setNavOpen } from './admin-helpers';

// Owner withdraw/edit/declined-quote paths and staff rejection, plus banner counts limited to partner-enabled companies.
const headers = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Methods': 'GET,POST,PUT,OPTIONS', 'Access-Control-Allow-Headers': 'Authorization,Content-Type' };
const ownerCompanyId = 'lifecycle-company';
const otherCompanyId = 'lifecycle-disabled';
const priced = { id: 'lake-branch', companyId: ownerCompanyId, name: 'Lake apartment', street: 'Lake road 1', postalCode: '33100', city: 'Tampere', country: 'FI', contactPhone: '+358 40 000', contactEmail: 'owner@example.test', roomCount: 2, bedCount: 3, isActive: true, pricingReady: true, priceNet: 70, vatRatePercent: 25.5, estimatedDurationMinutes: 120, pricingVersion: 1, quoteRequestedUtc: null, quoteRejectedUtc: null, quoteRejectionReason: null };
const pendingQuote = { ...priced, id: 'cabin-branch', name: 'Cabin', city: 'Oulu', pricingReady: false, priceNet: null, vatRatePercent: null, estimatedDurationMinutes: null, quoteRequestedUtc: '2026-11-01T10:00:00Z' };
const declinedQuote = { ...pendingQuote, id: 'remote-branch', name: 'Remote cabin', quoteRequestedUtc: null, quoteRejectedUtc: '2026-11-02T09:00:00Z', quoteRejectionReason: 'Outside the service area' };
const enabledStaffQuote = { ...pendingQuote, id: 'staff-quote', name: 'Lake apartment', companyId: ownerCompanyId };
const disabledStaffQuote = { ...pendingQuote, id: 'disabled-quote', name: 'Disabled flat', companyId: otherCompanyId };
const ownerCompany = { id: ownerCompanyId, name: 'Owner company', businessId: '1234567-8', isActive: true, isPartnerEnabled: true };
const otherCompany = { id: otherCompanyId, name: 'Other company', businessId: '7654321-0', isActive: true, isPartnerEnabled: false };

interface Write { path: string; method: string; body: Record<string, unknown> | null }

async function owner(page: Page, branches: Record<string, unknown>[]) {
  await setupAdminMocks(page);
  await page.addInitScript(() => { (window as unknown as { __MOCK_ROLES__: string[] }).__MOCK_ROLES__ = ['partner']; });
  const identity = { realm: 'readysetsiivous', person: { id: 'owner-profile', firstName: 'Test', lastName: 'Owner', role: 'partner', isActive: true }, company: { id: ownerCompanyId, name: 'Owner company', isActive: true, isPartnerEnabled: true }, timeZoneId: 'Europe/Helsinki' };
  const state = { branches, writes: [] as Write[] };
  await page.route(/\/api\/v1\/partner\//, route => {
    const req = route.request(), path = new URL(req.url()).pathname.split('/partner')[1];
    if (req.method() === 'OPTIONS') return route.fulfill({ headers });
    if (req.method() === 'GET') return route.fulfill({ headers, json: path === '/me' ? identity : path === '/branches' ? state.branches : [] });
    const body = req.postData() ? req.postDataJSON() as Record<string, unknown> : null;
    state.writes.push({ path, method: req.method(), body });
    const id = path.split('/')[2];
    if (req.method() === 'PUT' && path === `/branches/${id}`) {
      state.branches = state.branches.map(branch => branch.id === id ? { ...branch, ...body } : branch);
      return route.fulfill({ headers, json: state.branches.find(branch => branch.id === id) });
    }
    if (path === `/branches/${id}/quote-request/withdraw`) {
      state.branches = state.branches.map(branch => branch.id === id ? { ...branch, quoteRequestedUtc: null } : branch);
      return route.fulfill({ headers, json: state.branches.find(branch => branch.id === id) });
    }
    if (path === `/branches/${id}/quote-request`) {
      state.branches = state.branches.map(branch => branch.id === id ? { ...branch, quoteRequestedUtc: '2026-11-03T08:00:00Z', quoteRejectedUtc: null, quoteRejectionReason: null } : branch);
      return route.fulfill({ headers, json: state.branches.find(branch => branch.id === id) });
    }
    return route.fulfill({ status: 404, headers });
  });
  return state;
}

test('owner edits property details from the card; the price and active state are left alone', async ({ page }) => {
  const state = await owner(page, [priced]);
  await page.goto('/partner/');
  const card = page.getByRole('article', { name: 'Lake apartment', exact: true });
  await card.getByRole('button', { name: 'Edit branch', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Edit branch', exact: true });
  await expect(dialog.getByLabel('Branch name', { exact: true })).toHaveValue('Lake apartment');
  await expect(dialog.getByLabel('City', { exact: true })).toHaveValue('Tampere');
  await dialog.getByLabel('Branch name', { exact: true }).fill('Lake cottage');
  await dialog.getByLabel('City', { exact: true }).fill('Espoo');
  await dialog.getByRole('button', { name: 'Save branch', exact: true }).click();
  await expect(page.getByText('Branch details saved.', { exact: true })).toBeVisible();
  await expect(page.getByRole('article', { name: 'Lake cottage', exact: true })).toBeVisible();
  const write = state.writes.find(item => item.method === 'PUT');
  expect(write?.path).toBe('/branches/lake-branch');
  expect(write?.body).toMatchObject({ name: 'Lake cottage', city: 'Espoo', roomCount: 2 });
  expect(write?.body).not.toHaveProperty('priceNet');
  expect(write?.body).not.toHaveProperty('isActive');
  expect(write?.body).not.toHaveProperty('companyId');
});

test('an inactive property cannot be edited from the owner portal', async ({ page }) => {
  await owner(page, [{ ...priced, id: 'old-branch', name: 'Old flat', isActive: false }]);
  await page.goto('/partner/');
  await expect(page.getByRole('article', { name: 'Old flat', exact: true }).getByRole('button', { name: 'Edit branch', exact: true })).toBeDisabled();
});

test('owner withdraws a pending quote request and the quote badge goes away', async ({ page }) => {
  const state = await owner(page, [pendingQuote]);
  await page.goto('/partner/');
  const card = page.getByRole('article', { name: 'Cabin', exact: true });
  await expect(card.getByText('Quote requested — awaiting office pricing', { exact: true })).toBeVisible();
  await card.getByRole('button', { name: 'Withdraw quote request', exact: true }).click();
  await expect(page.getByText('Quote request withdrawn.', { exact: true })).toBeVisible();
  await expect(card.getByRole('button', { name: 'Withdraw quote request', exact: true })).toHaveCount(0);
  await expect(card.getByRole('button', { name: 'Request quote', exact: true })).toBeEnabled();
  expect(state.writes).toContainEqual(expect.objectContaining({ path: '/branches/cabin-branch/quote-request/withdraw', method: 'POST' }));
});

test('owner sees the staff reason for a declined quote and can request a quote again', async ({ page }) => {
  const state = await owner(page, [declinedQuote]);
  await page.goto('/partner/');
  const card = page.getByRole('article', { name: 'Remote cabin', exact: true });
  await expect(card.getByRole('status')).toHaveText('The office could not quote this branch: Outside the service area');
  await card.getByRole('button', { name: 'Request quote', exact: true }).click();
  await expect(page.getByText('Quote requested.', { exact: true })).toBeVisible();
  await expect(card.getByRole('status')).toHaveCount(0);
  await expect(card.getByRole('button', { name: 'Withdraw quote request', exact: true })).toBeVisible();
  expect(state.writes.some(item => item.path === '/branches/remote-branch/quote-request' && item.method === 'POST')).toBe(true);
});

test('Finnish owner labels cover property edit, quote withdrawal and a declined quote', async ({ page }) => {
  await owner(page, [pendingQuote, declinedQuote]);
  await page.goto('/partner/');
  await page.getByRole('button', { name: 'Suomi', exact: true }).click();
  await expect(page.getByRole('main')).toHaveAttribute('lang', 'fi');
  const cabin = page.getByRole('article', { name: 'Cabin', exact: true });
  await expect(cabin.getByRole('button', { name: 'Peruuta tarjouspyyntö', exact: true })).toBeVisible();
  await expect(cabin.getByRole('button', { name: 'Muokkaa toimipistettä', exact: true })).toBeEnabled();
  const remote = page.getByRole('article', { name: 'Remote cabin', exact: true });
  await expect(remote.getByRole('status')).toHaveText('Toimisto ei voinut hinnoitella tätä toimipistettä: Outside the service area');
  await cabin.getByRole('button', { name: 'Muokkaa toimipistettä', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Muokkaa toimipistettä', exact: true });
  await expect(dialog.getByRole('button', { name: 'Tallenna toimipiste', exact: true })).toBeVisible();
  await dialog.getByRole('button', { name: 'Peruuta', exact: true }).click();
  await cabin.getByRole('button', { name: 'Peruuta tarjouspyyntö', exact: true }).click();
  await expect(page.getByText('Tarjouspyyntö peruutettu.', { exact: true })).toBeVisible();
});

// ----- staff side -----

async function staff(page: Page, quotes: Record<string, unknown>[], work: Record<string, unknown>[] = [], changes: Record<string, unknown>[] = []) {
  await setupAdminMocks(page);
  const state = { quotes, work, changes, writes: [] as Write[] };
  await page.route(/\/api\/v1\/admin\//, route => {
    const req = route.request(), path = new URL(req.url()).pathname;
    if (req.method() === 'OPTIONS') return route.fulfill({ headers });
    if (req.method() === 'POST' && path.endsWith('/quote-rejection')) {
      const body = req.postDataJSON() as Record<string, unknown>;
      const id = path.split('/')[path.split('/').length - 2];
      state.writes.push({ path, method: 'POST', body });
      state.quotes = state.quotes.filter(branch => branch.id !== id);
      return route.fulfill({ headers, json: { ...enabledStaffQuote, id, quoteRequestedUtc: null, quoteRejectedUtc: '2026-11-03T09:00:00Z', quoteRejectionReason: body.reason } });
    }
    const json = path.endsWith('/partner/quotes') ? state.quotes
      : path.endsWith('/partner/requests') ? state.work
      : path.endsWith('/partner/change-requests') ? state.changes
      : path.endsWith('/partner/branches') ? state.quotes
      : path.endsWith('/work-queue') ? { view: new URL(req.url()).searchParams.get('view'), source: new URL(req.url()).searchParams.get('source'), items: [], total: 0, counts: {} }
      : path.endsWith('/companies') ? { items: [ownerCompany, otherCompany], total: 2 }
      : [];
    return route.fulfill({ headers, json });
  });
  return state;
}

test('changes from companies without partner access stay out of the Changes list and the pending count', async ({ page }) => {
  await staff(page, [enabledStaffQuote], [], [
    { id: 'change-on', companyId: ownerCompanyId, branchId: 'lake-branch', requestId: null, kind: 'Property', message: 'Enable the sauna', createdUtc: '2026-11-01T10:00:00Z', resolvedUtc: null, resolution: null },
    { id: 'change-off', companyId: otherCompanyId, branchId: 'other-branch', requestId: null, kind: 'Property', message: 'Not partner company', createdUtc: '2026-11-01T10:00:00Z', resolvedUtc: null, resolution: null },
  ]);
  await page.goto('/admin/work-queue/?type=change');
  await expect(page.getByRole('listitem')).toHaveCount(1);
  await page.getByRole('listitem').getByRole('button').click();
  await expect(page.getByRole('dialog').getByText('Enable the sauna', { exact: true })).toBeVisible();
  await page.getByRole('dialog').getByRole('button', { name: 'Close' }).click();
  await expect(page.getByText('Not partner company', { exact: true })).toHaveCount(0);
  // One quote and one enabled change; the disabled company's change is not counted.
  await setNavOpen(page, true); await expect(page.getByLabel('2 pending partner actions')).toHaveCount(1, { timeout: 20000 }); await setNavOpen(page, false);
});

test('owner edit and quote withdrawal work from the keyboard, and Escape returns focus to Edit branch', async ({ page }) => {
  const state = await owner(page, [pendingQuote]);
  await page.goto('/partner/');
  const card = page.getByRole('article', { name: 'Cabin', exact: true });
  const edit = card.getByRole('button', { name: 'Edit branch', exact: true });
  await edit.focus(); await page.keyboard.press('Enter');
  const dialog = page.getByRole('dialog', { name: 'Edit branch', exact: true });
  await expect(dialog).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await expect(edit).toBeFocused();
  const withdraw = card.getByRole('button', { name: 'Withdraw quote request', exact: true });
  await withdraw.focus(); await page.keyboard.press('Enter');
  await expect(page.getByText('Quote request withdrawn.', { exact: true })).toBeVisible();
  expect(state.writes.some(item => item.path === '/branches/cabin-branch/quote-request/withdraw')).toBe(true);
});

test('the pending partner actions badge counts only partner-enabled Requested requests', async ({ page }) => {
  const requested = (id: string, companyId: string) => ({ id, companyId, branchId: 'b-' + id, branchName: 'Flat ' + id, fromDate: '2026-12-01', toDate: '2026-12-01', status: 'Requested', firstAcceptedAtUtc: null, linkedShiftId: null, plannedStartUtc: null, plannedEndUtc: null, acceptedCleanerName: null, offeredEmployeeId: null, version: 1, notes: null, priceNet: 70, vatRatePercent: 25.5, estimatedDurationMinutes: 120 });
  // One enabled quote and one enabled Requested request count; the disabled company's quote and request do not.
  await staff(page, [enabledStaffQuote, disabledStaffQuote], [requested('on-request', ownerCompanyId), requested('off-request', otherCompanyId)]);
  await page.goto('/admin/companies/');
  await setNavOpen(page, true); await expect(page.getByLabel('2 pending partner actions')).toHaveCount(1, { timeout: 20000 }); await setNavOpen(page, false);
  await setNavOpen(page, true); await expect(page.getByLabel('3 pending partner actions')).toHaveCount(0, { timeout: 20000 }); await setNavOpen(page, false);
});


test('a failed quote request explains the problem in the card and the request can be retried', async ({ page }) => {
  await owner(page, [declinedQuote]);
  const MESSAGE = 'The quote service is unavailable right now. Wait a few minutes, then request the quote again.';
  let attempts = 0;
  await page.route(/\/branches\/remote-branch\/quote-request$/, route => {
    if (route.request().method() === 'OPTIONS') return route.fulfill({ headers, status: 200 });
    attempts++;
    return route.fulfill({ headers, status: 503, json: { detail: MESSAGE } });
  });
  await page.goto('/partner/');
  const card = page.getByRole('article', { name: 'Remote cabin', exact: true });
  await card.getByRole('button', { name: 'Request quote', exact: true }).click();
  await expect(page.getByText(MESSAGE).first()).toBeVisible();
  await expect(card.getByRole('button', { name: 'Request quote', exact: true })).toBeEnabled();
  expect(attempts).toBe(1);
});
