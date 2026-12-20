import { selectDailyScheduleIfEmpty } from './admin-helpers';
import { test, expect } from '@playwright/test';
import { shiftAction, confirmShiftPopup } from './shift-actions';
import { setupAdminMocks, shiftsResponse } from './admin-helpers';
import { autoShiftName } from '../src/lib/shiftName';
const AAMUVUORO_NAME = autoShiftName({ street: null, city: null, roomCount: null, bedCount: null });

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization',
};

function getBody(route: any) {
  try {
    return route.request().postDataJSON() || {};
  } catch {
    return {};
  }
}

test.describe('Admin Panel - Auth & Dashboard Navigation', () => {
  test('unauthenticated user sees login prompt', async ({ page }) => {
    await setupAdminMocks(page, { authenticated: false });
    await page.goto('/admin/');
    await expect(page.getByText('Sign in with your ReadySetSiivous admin account.')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Sign in' })).toBeVisible();
  });

  test('authenticated user sees dashboard and can navigate to all sections', async ({ page }) => {
    // This smoke visits six routes that Next's development server compiles on demand.
    test.setTimeout(90_000);
    await setupAdminMocks(page, { authenticated: true });
    await page.goto('/admin/');

    // Dashboard heading and navigation cards
    await expect(page.getByRole('heading', { name: 'Office portal' })).toBeVisible();
    await expect(page.getByText('Manage cleaning services, prices and descriptions.')).toBeVisible();
    // Agreements are no longer a menu or dashboard item: they live inside each company and employee.
    await expect(page.getByText('Upload agreements and collect e-signatures.')).toHaveCount(0);
    await expect(page.getByText('Manage staff profiles, availability, skills and certifications.')).toBeVisible();
    await expect(page.getByText('Manage customer companies and branch locations.')).toBeVisible();
    await expect(page.getByText('Create and assign recurring work orders across company branches.')).toBeVisible();

    // Direct navigation checks
    await page.goto('/admin/services/');
    await expect(page.getByRole('heading', { name: 'Services' })).toBeVisible();

    await page.goto('/admin/agreements/');
    await expect(page.getByRole('heading', { name: 'Agreements' })).toBeVisible();

    await page.goto('/admin/employees/');
    await expect(page.getByRole('heading', { name: 'Employees' })).toBeVisible();

    await page.goto('/admin/companies/');
    await expect(page.getByRole('heading', { name: 'Companies' })).toBeVisible();

    await page.goto('/admin/shifts/');
    await expect(page.getByRole('heading', { name: 'Work orders' })).toBeVisible();
  });

  test('sign-out completes when removing the push device stalls', async ({ page, isMobile }) => {
    if (isMobile) await page.setViewportSize({ width: 375, height: 1000 });
    await page.addInitScript(() => localStorage.setItem('readyset-push-device-v1', JSON.stringify({ identity: 'readysetsiivous:mock-subject', id: 'device-1' })));
    // The removal request never gets a response, so only the sign-out time limit can let sign-out finish.
    await page.route(/\/api\/v1\/me\/notifications\/subscription\/device-1$/, () => new Promise<void>(() => {}));
    await setupAdminMocks(page, { authenticated: true });
    await page.goto('/admin/');

    await expect(page.getByRole('heading', { name: 'Office portal' })).toBeVisible();
    await page.getByRole('banner').getByRole('button', { name: 'Sign out', exact: true }).click();
    await expect(page.getByText('Sign in with your ReadySetSiivous admin account.')).toBeVisible({ timeout: 20_000 });
    await expect.poll(() => page.evaluate(() => sessionStorage.getItem('__MOCK_LOGGED_OUT__'))).toBe('true');
  });

  test('a failed sign-out says so and keeps the user signed in', async ({ page, isMobile }) => {
    if (isMobile) await page.setViewportSize({ width: 375, height: 1000 });
    // A saved push device makes sign-out try to remove it first; refusing that removal makes sign-out fail.
    await page.addInitScript(() => localStorage.setItem('readyset-push-device-v1', JSON.stringify({ identity: 'readysetsiivous:mock-subject', id: 'device-1' })));
    await page.route(/\/api\/v1\/me\/notifications\/subscription\/device-1$/, route => route.fulfill({ status: 500, headers: CORS_HEADERS, json: { title: 'Unavailable' } }));
    await setupAdminMocks(page, { authenticated: true });
    await page.goto('/admin/');

    await expect(page.getByRole('heading', { name: 'Office portal' })).toBeVisible();
    await page.getByRole('banner').getByRole('button', { name: 'Sign out', exact: true }).click();
    await expect(page.getByText('Sign-out failed. Please retry.', { exact: true })).toBeVisible({ timeout: 15_000 });
    await expect(page.getByRole('heading', { name: 'Office portal' })).toBeVisible();
    await expect.poll(() => page.evaluate(() => sessionStorage.getItem('__MOCK_LOGGED_OUT__'))).toBeNull();
  });

  test('sign out button returns user to unauthenticated login view', async ({ page, isMobile }) => {
    if (isMobile) await page.setViewportSize({ width: 375, height: 1000 });
    await setupAdminMocks(page, { authenticated: true });
    // The office dashboard also loads its daily charts; answer them locally so no request leaves the test.
    await page.route(/\/api\/v1\/admin\/dashboard\/daily/, route => route.fulfill({ status: 200, headers: CORS_HEADERS, json: { month: '2026-11', days: [] } }));
    await page.goto('/admin/');

    await expect(page.getByRole('heading', { name: 'Office portal' })).toBeVisible();
    // A header wider than the phone makes mobile emulation zoom out, which moves the Sign out target.
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    const signOut = page.getByRole('banner').getByRole('button', { name: 'Sign out', exact: true });
    await expect(signOut).toBeVisible();
    await expect(signOut).toBeInViewport();
    // Diagnostic: record what the page receives during the click, and any console or page errors.
    const trace: string[] = [];
    page.on('console', message => { if (message.type() === 'error' || message.type() === 'warning') trace.push('console.' + message.type() + ': ' + message.text().slice(0, 160)); });
    page.on('pageerror', error => trace.push('pageerror: ' + error.message.slice(0, 160)));
    await page.evaluate(() => { (window as unknown as { __CLICKS__: string[] }).__CLICKS__ = []; document.addEventListener('click', event => { const target = event.target as HTMLElement; (window as unknown as { __CLICKS__: string[] }).__CLICKS__.push(`${target.tagName} aria-label=${target.getAttribute('aria-label')} default=${event.defaultPrevented}`); }, true); });
    const box = await signOut.boundingBox();
    trace.push('button box: ' + JSON.stringify(box));
    // The first click can land before the page has attached its click handler on a loaded runner, so the click is retried
    // until the login view appears. Each attempt is a plain click on the same button.
    await expect(async () => {
      await signOut.click();
      await expect(page.getByText('Sign in with your ReadySetSiivous admin account.')).toBeVisible({ timeout: 5_000 });
    }).toPass({ timeout: 30_000 });
    // Sign-out ends with a redirect that can take longer than the default 5 s on a loaded runner.
    await expect(page.getByText('Sign in with your ReadySetSiivous admin account.')).toBeVisible({ timeout: 15_000 }).catch(async failure => {
      // Diagnostic for a CI-only sign-out failure: record what the page shows and which mock flags are set.
      trace.push('clicks: ' + JSON.stringify(await page.evaluate(() => (window as unknown as { __CLICKS__?: string[] }).__CLICKS__ ?? null).catch(() => 'unreadable during navigation')));
      const state = await page.evaluate(() => ({
        url: location.href,
        loggedOutFlag: sessionStorage.getItem('__MOCK_LOGGED_OUT__'),
        mockAuthed: (window as unknown as { __MOCK_AUTHED__?: boolean }).__MOCK_AUTHED__ ?? null,
        bodyText: document.body.innerText.slice(0, 300),
      })).catch(() => null);
      console.log('SIGNOUT_STATE ' + JSON.stringify(state));
      console.log('SIGNOUT_TRACE ' + JSON.stringify(trace));
      throw failure;
    });
    console.log('SIGNOUT_TRACE_OK ' + JSON.stringify(trace));
    // Sign-out reloads the page. Wait for that reload to finish before reading the page's state.
    await page.waitForLoadState('load');
    await expect.poll(() => page.evaluate(() => sessionStorage.getItem('__MOCK_LOGGED_OUT__')), { timeout: 15_000 }).toBe('true');
    await expect.poll(() => page.evaluate(() => (window as unknown as { __MOCK_AUTHED__: boolean }).__MOCK_AUTHED__), { timeout: 15_000 }).toBe(false);
    await expect(page.getByText('Sign in with your ReadySetSiivous admin account.')).toBeVisible({ timeout: 15_000 });
    await page.reload();
    await expect(page.getByText('Sign in with your ReadySetSiivous admin account.')).toBeVisible();
    expect(await page.evaluate(() => sessionStorage.getItem('__MOCK_LOGGED_OUT__'))).toBe('true');
    expect(await page.evaluate(() => (window as unknown as { __MOCK_AUTHED__: boolean }).__MOCK_AUTHED__)).toBe(false);
  });
});

test.describe('Admin Panel - Services Page', () => {
  test('happy path: create service and view list', async ({ page }) => {
    await setupAdminMocks(page, { authenticated: true });

    let services: any[] = [];
    let capturedFields: any = null;
    await page.route('**/api/v1/admin/services**', async (route) => {
      const method = route.request().method();
      if (method === 'OPTIONS') return route.fulfill({ status: 200, headers: CORS_HEADERS });
      if (method === 'GET') {
        return route.fulfill({ status: 200, json: services, headers: CORS_HEADERS });
      }
      if (method === 'POST') {
        const body = getBody(route);
        const fields = body.fields || body || {};
        capturedFields = fields;
        const newService = {
          id: 'srv-1',
          slug: fields.slug,
          category: fields.category,
          name: { values: fields.name || { fi: fields.name } },
          description: { values: fields.description || { fi: fields.description } },
          durationMinutes: fields.durationMinutes,
          priceNet: fields.priceNet,
          vatRatePercent: fields.vatRatePercent,
          icon: fields.icon,
          isActive: true,
          isFeatured: false,
          sortOrder: 0,
        };
        services.push(newService);
        return route.fulfill({ status: 200, json: true, headers: CORS_HEADERS });
      }
      return route.continue();
    });

    await page.goto('/admin/services/');

    // Initial empty state
    await expect(page.getByText('No services yet.')).toBeVisible();

    // Open Add service modal
    await page.getByRole('button', { name: 'Add service' }).click();
    await expect(page.getByRole('dialog', { name: 'Add service' })).toBeVisible();

    // Fill form
    await page.getByLabel('Slug').fill('deep-cleaning');
    await page.getByLabel('Name (Finnish)').fill('Syväsiivous');
    await page.getByLabel('Name (English)').fill('Deep cleaning');
    await page.getByLabel('Name (Swedish)').fill('Djupstädning');
    await page.getByLabel('Description (Finnish)').fill('Perusteellinen siivous kotiin');
    await page.getByLabel('Description (English)').fill('Thorough home cleaning');
    await page.getByLabel('Description (Swedish)').fill('Grundlig hemstädning');
    await page.getByLabel('Price (€)').fill('120');
    await page.getByLabel('VAT %').fill('25.5');
    await page.getByLabel('Duration (min)').fill('180');

    // Submit form
    await page.getByRole('button', { name: 'Create service' }).click();

    // Verify payload carries all three languages
    await expect.poll(() => capturedFields?.name?.en).toBe('Deep cleaning');
    await expect.poll(() => capturedFields?.name?.sv).toBe('Djupstädning');
    await expect.poll(() => capturedFields?.description?.en).toBe('Thorough home cleaning');
    await expect.poll(() => capturedFields?.description?.sv).toBe('Grundlig hemstädning');

    // Verify modal closes and service appears in table
    await expect(page.getByRole('dialog', { name: 'Add service' })).not.toBeVisible();
    await expect(page.getByRole('cell', { name: 'Syväsiivous' })).toBeVisible();
    await expect(page.getByRole('cell', { name: '120.00 €' })).toBeVisible();
    await expect(page.getByRole('cell', { name: '180 min' })).toBeVisible();
    await expect(page.getByRole('cell', { name: 'Active', exact: true })).toBeVisible();
  });

  test('worst path: form validation errors and creation failure', async ({ page }) => {
    await setupAdminMocks(page, { authenticated: true });

    await page.route('**/api/v1/admin/services**', async (route) => {
      const method = route.request().method();
      if (method === 'OPTIONS') return route.fulfill({ status: 200, headers: CORS_HEADERS });
      if (method === 'GET') return route.fulfill({ status: 200, json: [], headers: CORS_HEADERS });
      if (method === 'POST') return route.fulfill({ status: 400, json: false, headers: CORS_HEADERS });
      return route.continue();
    });

    await page.goto('/admin/services/');
    await page.getByRole('button', { name: 'Add service' }).click();

    // Submit empty required fields -> client validation error
    await page.getByRole('button', { name: 'Create service' }).click();
    await expect(page.getByText('Slug and Finnish name are required.')).toBeVisible();

    // Fill required fields but simulate API failure
    await page.getByLabel('Slug').fill('test-slug');
    await page.getByLabel('Name (Finnish)').fill('Test Name');
    await page.getByRole('button', { name: 'Create service' }).click();
    await expect(page.getByText('The change was not saved (error 400). Check the fields, then save again.').first()).toBeVisible();
  });

  test('edit service prefills and saves all three languages', async ({ page }) => {
    await setupAdminMocks(page, { authenticated: true });

    const existing = {
      id: 'srv-edit', slug: 'deep-cleaning', category: 'cleaning',
      name: { values: { fi: 'Syväsiivous', en: 'Deep cleaning', sv: 'Djupstädning' } },
      description: { values: { fi: 'Perusteellinen', en: 'Thorough', sv: 'Grundlig' } },
      icon: 'Sparkles', imageUrl: '', durationMinutes: 180, priceNet: 120,
      vatRatePercent: 25.5, isActive: true, isFeatured: false, sortOrder: 0,
    };

    let updateBody: any = null;
    await page.route('**/api/v1/admin/services**', async (route) => {
      const method = route.request().method();
      if (method === 'OPTIONS') return route.fulfill({ status: 200, headers: CORS_HEADERS });
      if (method === 'GET') return route.fulfill({ status: 200, json: [existing], headers: CORS_HEADERS });
      if (method === 'PUT') {
        updateBody = getBody(route);
        return route.fulfill({ status: 200, json: true, headers: CORS_HEADERS });
      }
      return route.continue();
    });

    await page.goto('/admin/services/');
    await page.getByRole('button', { name: 'Edit' }).click();

    // Prefilled from each language
    await expect(page.getByLabel('Name (Finnish)')).toHaveValue('Syväsiivous');
    await expect(page.getByLabel('Name (English)')).toHaveValue('Deep cleaning');
    await expect(page.getByLabel('Name (Swedish)')).toHaveValue('Djupstädning');
    await expect(page.getByLabel('Description (English)')).toHaveValue('Thorough');

    // Change non-Finnish values, save
    await page.getByLabel('Name (English)').fill('Deep clean X');
    await page.getByLabel('Description (Swedish)').fill('Grundlig X');
    await page.getByRole('button', { name: 'Save changes' }).click();

    await expect.poll(() => updateBody?.fields?.name?.fi).toBe('Syväsiivous');
    await expect.poll(() => updateBody?.fields?.name?.en).toBe('Deep clean X');
    await expect.poll(() => updateBody?.fields?.description?.sv).toBe('Grundlig X');
  });

  test('create with only Finnish omits empty translations', async ({ page }) => {
    await setupAdminMocks(page, { authenticated: true });

    let createBody: any = null;
    await page.route('**/api/v1/admin/services**', async (route) => {
      const method = route.request().method();
      if (method === 'OPTIONS') return route.fulfill({ status: 200, headers: CORS_HEADERS });
      if (method === 'GET') return route.fulfill({ status: 200, json: [], headers: CORS_HEADERS });
      if (method === 'POST') {
        createBody = getBody(route);
        return route.fulfill({ status: 200, json: true, headers: CORS_HEADERS });
      }
      return route.continue();
    });

    await page.goto('/admin/services/');
    await page.getByRole('button', { name: 'Add service' }).click();
    await page.getByLabel('Slug').fill('basic-cleaning');
    await page.getByLabel('Name (Finnish)').fill('Perussiivous');
    await page.getByRole('button', { name: 'Create service' }).click();

    await expect.poll(() => createBody?.fields?.name?.fi).toBe('Perussiivous');
    await expect.poll(() => createBody?.fields?.name?.en).toBe(undefined);
    await expect.poll(() => createBody?.fields?.name?.sv).toBe(undefined);
  });

  test('clearing an English translation omits that key on save', async ({ page }) => {
    await setupAdminMocks(page, { authenticated: true });

    const existing = {
      id: 'srv-edit', slug: 'deep-cleaning', category: 'cleaning',
      name: { values: { fi: 'Syväsiivous', en: 'Deep cleaning' } },
      description: { values: { fi: 'Perusteellinen', en: 'Thorough' } },
      icon: 'Sparkles', imageUrl: '', durationMinutes: 180, priceNet: 120,
      vatRatePercent: 25.5, isActive: true, isFeatured: false, sortOrder: 0,
    };

    let updateBody: any = null;
    await page.route('**/api/v1/admin/services**', async (route) => {
      const method = route.request().method();
      if (method === 'OPTIONS') return route.fulfill({ status: 200, headers: CORS_HEADERS });
      if (method === 'GET') return route.fulfill({ status: 200, json: [existing], headers: CORS_HEADERS });
      if (method === 'PUT') {
        updateBody = getBody(route);
        return route.fulfill({ status: 200, json: true, headers: CORS_HEADERS });
      }
      return route.continue();
    });

    await page.goto('/admin/services/');
    await page.getByRole('button', { name: 'Edit' }).click();

    await page.getByLabel('Name (English)').fill('');
    await page.getByRole('button', { name: 'Save changes' }).click();

    await expect.poll(() => updateBody?.fields?.name?.en).toBe(undefined);
    await expect.poll(() => updateBody?.fields?.name?.fi).toBe('Syväsiivous');
  });
});

test.describe('Admin Panel - Agreements Page', () => {
  test('happy path: create agreement with signers and PDF', async ({ page }) => {
    await setupAdminMocks(page, { authenticated: true });

    let agreements: any[] = [];
    const mockCompanies = [
      { id: 'comp-1', name: 'Acme Oy', businessId: '1234567-8', isActive: true },
    ];

    await page.route('**/api/v1/admin/companies**', async (route) => {
      if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 200, headers: CORS_HEADERS });
      return route.fulfill({ status: 200, json: { items: mockCompanies, total: 1 }, headers: CORS_HEADERS });
    });

    await page.route('**/api/v1/admin/agreements**', async (route) => {
      if (new URL(route.request().url()).pathname.endsWith('/legacy-repairs')) return route.fulfill({ status: 200, headers: CORS_HEADERS, json: { agreements: [], companies: [] } });
      const method = route.request().method();
      if (method === 'OPTIONS') return route.fulfill({ status: 200, headers: CORS_HEADERS });
      if (method === 'GET') return route.fulfill({ status: 200, json: agreements, headers: CORS_HEADERS });
      if (method === 'POST') {
        const newAgreement = {
          id: 'agr-1',
          title: 'Siivoussopimus 2025',
          code: 'AGR-2025-001',
          status: 'Pending',
          isActive: true,
          signerCount: 1,
          signedCount: 0,
          createdUtc: new Date().toISOString(),
          signers: [{ id: 's-1', name: 'Matti Meikäläinen', email: 'matti@acme.fi', status: 'Pending', token: 'tok-1' }]
        };
        agreements.push(newAgreement);
        return route.fulfill({ status: 200, json: newAgreement, headers: CORS_HEADERS });
      }
      return route.continue();
    });

    await page.goto('/admin/agreements/');
    await expect(page.getByText('No agreements yet.')).toBeVisible();

    await page.getByRole('button', { name: 'New agreement' }).click();
    const modal = page.getByRole('dialog', { name: 'New agreement' });
    await expect(modal).toBeVisible();

    await page.waitForTimeout(300);

    // Select company from Mantine Select input
    await modal.getByLabel('Company').click();
    await page.getByRole('option', { name: 'Acme Oy' }).click();

    await page.getByLabel('Title').fill('Siivoussopimus 2025');

    // Attach PDF file
    await page.locator('input[type="file"]').setInputFiles({
      name: 'agreement.pdf',
      mimeType: 'application/pdf',
      buffer: Buffer.from('%PDF-1.4 test pdf content'),
    });

    // Fill signers details
    await page.getByPlaceholder('Name', { exact: true }).fill('Matti Meikäläinen');
    await page.getByPlaceholder('Email', { exact: true }).fill('matti@acme.fi');

    // Submit form
    await page.getByRole('button', { name: 'Create' }).click();

    await expect(modal).not.toBeVisible();
    await expect(page.getByRole('cell', { name: 'Siivoussopimus 2025' })).toBeVisible();
    await expect(page.getByRole('cell', { name: 'AGR-2025-001' })).toBeVisible();
    await expect(page.getByText('Pending').first()).toBeVisible();
  });

  test('worst path: form validation and add/remove signer inputs', async ({ page }) => {
    await setupAdminMocks(page, { authenticated: true });

    await page.route('**/api/v1/admin/companies**', async (route) => {
      if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 200, headers: CORS_HEADERS });
      return route.fulfill({ status: 200, json: { items: [], total: 0 }, headers: CORS_HEADERS });
    });
    await page.route('**/api/v1/admin/agreements**', async (route) => {
      if (new URL(route.request().url()).pathname.endsWith('/legacy-repairs')) return route.fulfill({ status: 200, headers: CORS_HEADERS, json: { agreements: [], companies: [] } });
      if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 200, headers: CORS_HEADERS });
      return route.fulfill({ status: 200, json: shiftsResponse([], route.request().url()), headers: CORS_HEADERS });
    });

    await page.goto('/admin/agreements/');
    await page.getByRole('button', { name: 'New agreement' }).click();

    // Submit without required PDF/Company/Title
    await page.getByRole('button', { name: 'Create' }).click();
    await expect(page.getByText('Company, title and PDF are required.')).toBeVisible();

    // Test adding and removing signer dynamic row
    await page.getByRole('button', { name: 'Add signer' }).click();
    const nameInputs = page.getByPlaceholder('Name', { exact: true });
    await expect(nameInputs).toHaveCount(2);

    // Remove a signer row
    const modal = page.getByRole('dialog', { name: 'New agreement' });
    await modal.locator('.mantine-ActionIcon-root').first().click();
    await expect(page.getByPlaceholder('Name', { exact: true })).toHaveCount(1);
  });
});

test.describe('Admin Panel - Employees Page', () => {
  test('happy path: add employee and deactivate', async ({ page }) => {
    await setupAdminMocks(page, { authenticated: true });

    let employees: any[] = [];

    await page.route('**/api/v1/admin/employees**', async (route) => {
      const method = route.request().method();
      const url = route.request().url();

      if (method === 'OPTIONS') return route.fulfill({ status: 200, headers: CORS_HEADERS });

      if (url.includes('/deactivate') && method === 'POST') {
        if (employees.length > 0) employees[0].isActive = false;
        return route.fulfill({ status: 200, json: true, headers: CORS_HEADERS });
      }

      if (method === 'GET') return route.fulfill({ status: 200, json: employees, headers: CORS_HEADERS });
      if (method === 'POST') {
        const body = getBody(route);
        const fields = body.fields || body || {};
        const newEmp = {
          id: 'emp-1',
          email: fields.email,
          firstName: fields.firstName,
          lastName: fields.lastName,
          phone: fields.phone,
          role: fields.role,
          isActive: true,
          skills: [],
          serviceAreas: [],
          certifications: [],
          defaultHours: {},
        };
        employees.push(newEmp);
        return route.fulfill({ status: 200, json: true, headers: CORS_HEADERS });
      }
      return route.continue();
    });

    await page.goto('/admin/employees/');
    await expect(page.getByText('No employees yet.')).toBeVisible();

    await page.getByRole('button', { name: 'Add employee' }).click();
    await page.getByLabel('Email').fill('lauri@siivous.fi');
    await page.getByLabel('First name').fill('Lauri');
    await page.getByLabel('Last name').fill('Siivooja');
    await page.getByLabel('Phone').fill('0401234567');

    await page.getByRole('button', { name: 'Create employee' }).click();

    await expect(page.getByRole('dialog', { name: 'Add employee' })).not.toBeVisible();
    await expect(page.getByRole('cell', { name: 'Lauri Siivooja', exact: true })).toBeVisible();
    await expect(page.getByRole('cell', { name: 'lauri@siivous.fi' })).toBeVisible();
    await expect(page.getByRole('cell', { name: 'Active', exact: true })).toBeVisible();

    // Deactivate employee
    const deactivateBtn = page.getByRole('button', { name: 'Deactivate' });
    await deactivateBtn.click({ force: true });
    await page.getByRole('tab', { name: /^Inactive/ }).click();
    await expect(page.getByRole('cell', { name: 'Inactive', exact: true })).toBeVisible();
  });

  test('invite, resend, and registration status', async ({ page }) => {
    await setupAdminMocks(page, { authenticated: true });

    const employees: any[] = [
      { id: 'emp-1', email: 'x@y.fi', firstName: 'A', lastName: 'B', role: 'employee', isActive: true, skills: [], serviceAreas: [], certifications: [], defaultHours: {}, keycloakUserId: '' },
    ];

    await page.route('**/api/v1/admin/employees**', async (route) => {
      const method = route.request().method();
      const url = route.request().url();
      if (method === 'OPTIONS') return route.fulfill({ status: 200, headers: CORS_HEADERS });
      if (url.includes('/invite') && method === 'POST') {
        const m = url.match(/employees\/([^\/]+)\/invite/);
        const id = m ? m[1] : '';
        const emp = employees.find((e) => e.id === id);
        if (emp) { emp.keycloakUserId = 'kc-1'; emp.invitedAtUtc = new Date().toISOString(); }
        return route.fulfill({ status: 200, json: { email: emp?.email, keycloakUserId: 'kc-1', status: 'Sent', sentUtc: emp?.invitedAtUtc }, headers: CORS_HEADERS });
      }
      if (method === 'GET') return route.fulfill({ status: 200, json: employees, headers: CORS_HEADERS });
      return route.continue();
    });

    await page.goto('/admin/employees/');

    // Not invited -> Invite button
    await expect(page.getByText('Not invited', { exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Invite' })).toBeVisible();

    // Invite -> Invited + Resend invite
    await page.getByRole('button', { name: 'Invite' }).click();
    await expect(page.getByText('Invited', { exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Resend setup email' })).toBeVisible();

    // Resend still works while unregistered
    await page.getByRole('button', { name: 'Resend setup email' }).click();
    await expect(page.getByText('Invited', { exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Resend setup email' })).toBeVisible();
  });

  test('worst path: required field validation and server error', async ({ page }) => {
    await setupAdminMocks(page, { authenticated: true });

    await page.route('**/api/v1/admin/employees**', async (route) => {
      const method = route.request().method();
      if (method === 'OPTIONS') return route.fulfill({ status: 200, headers: CORS_HEADERS });
      if (method === 'GET') return route.fulfill({ status: 200, json: [], headers: CORS_HEADERS });
      if (method === 'POST') return route.fulfill({ status: 500, json: false, headers: CORS_HEADERS });
      return route.continue();
    });

    await page.goto('/admin/employees/');
    await page.getByRole('button', { name: 'Add employee' }).click();

    // Submit empty required fields
    await page.getByRole('button', { name: 'Create employee' }).click();
    await expect(page.getByText('Email, first and last name are required.')).toBeVisible();

    // Submit with fields present but server error
    await page.getByLabel('Email').fill('err@test.fi');
    await page.getByLabel('First name').fill('Err');
    await page.getByLabel('Last name').fill('User');
    await page.getByRole('button', { name: 'Create employee' }).click();
    await expect(page.getByText('The change was not saved (error 500). Check the fields, then save again.').first()).toBeVisible();
  });
});

test.describe('Admin Panel - Companies & Branches Page', () => {
  test('happy path: create company and add branch', async ({ page }) => {
    await setupAdminMocks(page, { authenticated: true });

    let companies: any[] = [];
    let companyBranches: Record<string, any[]> = {};

    await page.route('**/api/v1/admin/companies**', async (route) => {
      const method = route.request().method();
      const url = route.request().url();

      if (method === 'OPTIONS') return route.fulfill({ status: 200, headers: CORS_HEADERS });

      if (url.includes('/branches') && method === 'POST') {
        const body = getBody(route);
        const companyId = body.companyId || 'comp-100';
        const newBranch = {
          id: 'br-1',
          companyId,
          name: body.name,
          city: body.city,
          isActive: true,
        };
        if (!companyBranches[companyId]) companyBranches[companyId] = [];
        companyBranches[companyId].push(newBranch);
        return route.fulfill({ status: 200, json: newBranch, headers: CORS_HEADERS });
      }

      if (method === 'GET') {
        const match = url.match(/\/companies\/([a-zA-Z0-9\-]+)($|\?)/);
        if (match) {
          const compId = match[1];
          if (compId !== 'branches' && compId !== 'summary') {
            const comp = companies.find(c => c.id === compId);
            return route.fulfill({
              status: 200,
              json: { company: comp, branches: companyBranches[compId] || [] },
              headers: CORS_HEADERS
            });
          }
        }
        if (url.includes('/summary')) {
          const active = companies.filter(c => c.isActive !== false).length;
          return route.fulfill({ status: 200, json: { all: companies.length, active, inactive: companies.length - active }, headers: CORS_HEADERS });
        }
        return route.fulfill({ status: 200, json: { items: companies, total: companies.length }, headers: CORS_HEADERS });
      }

      if (method === 'POST') {
        const body = getBody(route);
        const newComp = {
          id: 'comp-100',
          businessId: body.businessId,
          name: body.name,
          contactName: body.contactName,
          isActive: true,
        };
        companies.push(newComp);
        return route.fulfill({ status: 200, json: newComp, headers: CORS_HEADERS });
      }

      return route.continue();
    });

    await page.goto('/admin/companies/');
    await expect(page.getByText('No companies yet. Add one to get started.')).toBeVisible();

    // Create Company
    await page.getByRole('button', { name: 'Add company' }).click();
    await page.getByLabel('Business ID').fill('9999999-9');
    await page.getByRole('textbox', { name: 'Name', exact: true }).fill('Nordic Clean Ltd');
    await page.getByLabel('Contact name').fill('Anna Manager');

    await page.getByRole('button', { name: 'Create company' }).click();

    await expect(page.getByRole('dialog', { name: 'Add company' })).not.toBeVisible();
    await expect(page.getByRole('cell', { name: 'Nordic Clean Ltd', exact: true })).toBeVisible();
    await expect(page.getByRole('cell', { name: '9999999-9' })).toBeVisible();

    // Expand branches
    await page.locator('button').filter({ has: page.locator('.lucide-chevron-down') }).click();
    await expect(page.getByText('No branches yet.')).toBeVisible();

    // Add Branch
    await page.getByRole('button', { name: 'Add branch' }).click();
    const branchModal = page.getByRole('dialog', { name: 'Add branch' });
    await branchModal.getByRole('textbox', { name: 'Name', exact: true }).fill('Espoo Main Branch');
    await branchModal.getByLabel('City').fill('Espoo');

    await branchModal.getByRole('button', { name: 'Add branch', exact: true }).click();

    await expect(branchModal).not.toBeVisible();
    await expect(page.getByText('Espoo Main Branch · Espoo')).toBeVisible();
  });

  test('worst path: businessId and name missing validation', async ({ page }) => {
    await setupAdminMocks(page, { authenticated: true });

    await page.route('**/api/v1/admin/companies**', async (route) => {
      const method = route.request().method();
      if (method === 'OPTIONS') return route.fulfill({ status: 200, headers: CORS_HEADERS });
      if (method === 'GET') return route.fulfill({ status: 200, json: { items: [], total: 0 }, headers: CORS_HEADERS });
      if (method === 'POST') return route.fulfill({ status: 400, json: false, headers: CORS_HEADERS });
      return route.continue();
    });

    await page.goto('/admin/companies/');
    await page.getByRole('button', { name: 'Add company' }).click();

    await page.getByRole('button', { name: 'Create company' }).click();
    await expect(page.getByText('Business ID and name are required.')).toBeVisible();
  });
});

test.describe('Admin Panel - Shifts Page', () => {
  test('happy path: create shift, test schedules, assign & unassign employee, deactivate', async ({ page }) => {
    await setupAdminMocks(page, { authenticated: true });

    let shifts: any[] = [];
    let assignments: Record<string, any[]> = {};

    const mockCompanies = [{ id: 'c-1', name: 'CleanTech Oy', businessId: '1111111-1', isActive: true }];
    const mockBranches = [{ id: 'b-1', companyId: 'c-1', name: 'HQ Branch', isActive: true }];
    const mockEmployees = [{ id: 'e-1', firstName: 'Sami', lastName: 'Siivooja', email: 'sami@test.fi', role: 'employee', isActive: true, skills: [], serviceAreas: [], certifications: [], defaultHours: {} }];

    await page.route('**/api/v1/admin/companies**', async (route) => {
      const url = route.request().url();
      if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 200, headers: CORS_HEADERS });
      if (url.includes('/c-1')) {
        return route.fulfill({ status: 200, json: { company: mockCompanies[0], branches: mockBranches }, headers: CORS_HEADERS });
      }
      return route.fulfill({ status: 200, json: { items: mockCompanies, total: 1 }, headers: CORS_HEADERS });
    });

    await page.route('**/api/v1/admin/employees**', async (route) => {
      if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 200, headers: CORS_HEADERS });
      return route.fulfill({ status: 200, json: mockEmployees, headers: CORS_HEADERS });
    });

    await page.route('**/api/v1/admin/shifts**', async (route) => {
      const method = route.request().method();
      const url = route.request().url();

      if (method === 'OPTIONS') return route.fulfill({ status: 200, headers: CORS_HEADERS });

      if (url.includes('/deactivate') && method === 'POST') {
        if (shifts.length > 0) shifts[0].isActive = false;
        return route.fulfill({ status: 200, json: true, headers: CORS_HEADERS });
      }

      if (url.includes('/assignments') && method === 'DELETE') {
        const match = url.match(/\/shifts\/([^\/]+)\/assignments\/([^\/]+)/);
        if (match) {
          const shiftId = match[1];
          const assignId = match[2];
          assignments[shiftId] = (assignments[shiftId] || []).filter(a => a.employeeId !== assignId);
        }
        return route.fulfill({ status: 200, json: true, headers: CORS_HEADERS });
      }

      if (url.includes('/assignments') && method === 'POST') {
        const match = url.match(/\/shifts\/([^\/]+)\/assignments/);
        const shiftId = match ? match[1] : 's-1';
        const body = getBody(route);
        const newAssign = { id: 'as-1', shiftId, employeeId: body.employeeId, assignedAtUtc: new Date().toISOString(), isActive: true };
        if (!assignments[shiftId]) assignments[shiftId] = [];
        assignments[shiftId].push(newAssign);
        return route.fulfill({ status: 200, json: newAssign, headers: CORS_HEADERS });
      }

      if (url.includes('/assignments') && method === 'GET') {
        const match = url.match(/\/shifts\/([^\/]+)\/assignments/);
        const shiftId = match ? match[1] : 's-1';
        return route.fulfill({ status: 200, json: assignments[shiftId] || [], headers: CORS_HEADERS });
      }

      if (method === 'GET') return route.fulfill({ status: 200, json: shiftsResponse(shifts, url), headers: CORS_HEADERS });

      if (method === 'POST') {
        const body = getBody(route);
        const newShift = {
          id: 's-1',
          companyId: body.companyId,
          branchId: body.branchId,
          name: body.name,
          schedule: body.schedule,
          notes: body.notes,
          isActive: true,
        };
        shifts.push(newShift);
        return route.fulfill({ status: 200, json: newShift, headers: CORS_HEADERS });
      }

      return route.continue();
    });

    await page.goto('/admin/shifts/');
    await expect(page.getByText('No work orders yet.')).toBeVisible();

    // Create work order
    await page.getByRole('button', { name: 'New work order' }).click();

    // Select company and branch
    const modal = page.getByRole('dialog', { name: 'New work order' });

    await modal.getByLabel('Company').click();
    await page.getByRole('option', { name: 'CleanTech Oy' }).click();

    await page.waitForTimeout(500);

    await modal.getByLabel('Branch').click();
    await page.getByRole('option', { name: 'HQ Branch' }).click();

    // Shifts are named automatically on create, so the form has no Name field.
    await expect(modal.getByRole('textbox', { name: 'Name', exact: true })).toHaveCount(0);

    // Test switching schedule types
    await modal.getByLabel('Schedule').click();
    await page.getByRole('option', { name: 'Specific days' }).click();
    await expect(modal.getByText('Days')).toBeVisible();

    await modal.getByLabel('Schedule').click();
    await page.getByRole('option', { name: 'Bi-weekly' }).click();
    await expect(modal.getByText('Week parity')).toBeVisible();

    await modal.getByLabel('Schedule').click();
    await page.getByRole('option', { name: 'Monthly' }).click();
    await expect(modal.getByText('Day of month (1-31)')).toBeVisible();

    await modal.getByLabel('Schedule').click();
    await page.getByRole('option', { name: 'Daily' }).click();

    // Submit shift creation
    await selectDailyScheduleIfEmpty(page); await modal.getByRole('button', { name: 'Create work order' }).click();

    await expect(modal).not.toBeVisible();
    await expect(page.getByRole('row').filter({ hasText: AAMUVUORO_NAME })).toBeVisible();

    // Assign employee
    await shiftAction(page, AAMUVUORO_NAME, 'Assign employees');
    await expect(page.getByText('No employees assigned.')).toBeVisible();

    await page.locator('input[placeholder="Select employees"]').click();
    await page.getByRole('option', { name: 'Sami Siivooja' }).click();

    await page.getByRole('button', { name: 'Assign', exact: true }).click();
    await expect(page.locator('p', { hasText: 'Sami Siivooja' })).toBeVisible();

    // Unassign employee
    await page.getByRole('button', { name: 'Unassign' }).first().click({ force: true });
    await expect(page.getByText('No employees assigned.')).toBeVisible();

    // Close the assignment popup before using the row menu.
    await page.keyboard.press('Escape');
    // Deactivate work order
    await shiftAction(page, AAMUVUORO_NAME, 'Deactivate'); await confirmShiftPopup(page, 'Deactivate');
    await expect(page.getByRole('button', { name: `Actions for ${AAMUVUORO_NAME}`, exact: true })).not.toBeVisible();
  });

  test('worst path: required fields missing & specific days validation', async ({ page }) => {
    await setupAdminMocks(page, { authenticated: true });

    await page.route('**/api/v1/admin/companies**', async (route) => {
      const url = route.request().url();
      if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 200, headers: CORS_HEADERS });
      if (url.includes('/c-1')) {
        return route.fulfill({ status: 200, json: { company: { id: 'c-1', name: 'CleanTech Oy' }, branches: [{ id: 'b-1', companyId: 'c-1', name: 'Main Branch' }] }, headers: CORS_HEADERS });
      }
      return route.fulfill({ status: 200, json: { items: [{ id: 'c-1', name: 'CleanTech Oy' }], total: 1 }, headers: CORS_HEADERS });
    });
    await page.route('**/api/v1/admin/shifts**', async (route) => {
      if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 200, headers: CORS_HEADERS });
      return route.fulfill({ status: 200, json: shiftsResponse([], route.request().url()), headers: CORS_HEADERS });
    });

    await page.goto('/admin/shifts/');
    await page.getByRole('button', { name: 'New work order' }).click();

    // Submit empty fields
    await selectDailyScheduleIfEmpty(page); await page.getByRole('button', { name: 'Create work order' }).click();
    await expect(page.getByText('Company and branch are required.')).toBeVisible();

    // Select company, branch, name, but choose Specific Days without selecting any day
    const modal = page.getByRole('dialog', { name: 'New work order' });

    await modal.getByLabel('Company').click();
    await page.getByRole('option', { name: 'CleanTech Oy' }).click();

    await page.waitForTimeout(500);

    await modal.getByLabel('Branch').click();
    await page.getByRole('option', { name: 'Main Branch' }).click();

    await modal.getByLabel('Schedule').click();
    await page.getByRole('option', { name: 'Specific days' }).click();

    await selectDailyScheduleIfEmpty(page); await modal.getByRole('button', { name: 'Create work order' }).click();
    await expect(page.getByText('Select at least one day.')).toBeVisible();
  });

  test('create shift with bi-weekly and monthly schedule types and verify payload', async ({ page }) => {
    await setupAdminMocks(page, { authenticated: true });

    let createdShifts: any[] = [];

    await page.route('**/api/v1/admin/employees**', async (route) => {
      if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 200, headers: CORS_HEADERS });
      return route.fulfill({ status: 200, json: [], headers: CORS_HEADERS });
    });

    await page.route('**/api/v1/admin/companies**', async (route) => {
      const url = route.request().url();
      if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 200, headers: CORS_HEADERS });
      if (url.includes('/c-1')) {
        return route.fulfill({ status: 200, json: { company: { id: 'c-1', name: 'CleanTech Oy' }, branches: [{ id: 'b-1', companyId: 'c-1', name: 'Main Branch' }] }, headers: CORS_HEADERS });
      }
      return route.fulfill({ status: 200, json: { items: [{ id: 'c-1', name: 'CleanTech Oy' }], total: 1 }, headers: CORS_HEADERS });
    });

    await page.route('**/api/v1/admin/shifts**', async (route) => {
      const method = route.request().method();
      if (method === 'OPTIONS') return route.fulfill({ status: 200, headers: CORS_HEADERS });
      if (method === 'GET') return route.fulfill({ status: 200, json: shiftsResponse(createdShifts, route.request().url()), headers: CORS_HEADERS });
      if (method === 'POST') {
        const body = getBody(route);
        const newShift = {
          id: `s-${createdShifts.length + 1}`,
          companyId: body.companyId,
          branchId: body.branchId,
          name: body.name,
          schedule: body.schedule,
          notes: body.notes,
          isActive: true,
        };
        createdShifts.push(newShift);
        return route.fulfill({ status: 200, json: newShift, headers: CORS_HEADERS });
      }
      return route.continue();
    });

    await page.goto('/admin/shifts/');
    await expect(page.getByText('No work orders yet.')).toBeVisible();

    // Create Bi-weekly shift
    await page.getByRole('button', { name: 'New work order' }).click();
    const modal = page.getByRole('dialog', { name: 'New work order' });

    await modal.getByLabel('Company').click();
    await page.getByRole('option', { name: 'CleanTech Oy' }).click();
    await page.waitForTimeout(300);

    await modal.getByLabel('Branch').click();
    await page.getByRole('option', { name: 'Main Branch' }).click();

    await modal.getByLabel('Schedule').click();
    await page.getByRole('option', { name: 'Bi-weekly' }).click();

    // Submit bi-weekly without selecting day -> validation error
    await selectDailyScheduleIfEmpty(page); await modal.getByRole('button', { name: 'Create work order' }).click();
    await expect(page.getByText('Select a day.')).toBeVisible();

    // Select day (e.g., Monday = 1)
    await modal.getByLabel('Day').click();
    await page.getByRole('option', { name: 'Monday' }).click();

    await selectDailyScheduleIfEmpty(page); await modal.getByRole('button', { name: 'Create work order' }).click();
    await expect(modal).not.toBeVisible();

    // Verify created bi-weekly shift
    expect(createdShifts.length).toBe(1);
    expect(createdShifts[0].schedule.type).toBe(3);
    expect(createdShifts[0].schedule.biWeeklyWeekParity).toBe(1);

    // Create Monthly shift
    await page.getByRole('button', { name: 'New work order' }).click();
    await modal.getByLabel('Company').click();
    await page.getByRole('option', { name: 'CleanTech Oy' }).click();
    await page.waitForTimeout(300);

    await modal.getByLabel('Branch').click();
    await page.getByRole('option', { name: 'Main Branch' }).click();

    await modal.getByLabel('Schedule').click();
    await page.getByRole('option', { name: 'Monthly' }).click();

    await selectDailyScheduleIfEmpty(page); await modal.getByRole('button', { name: 'Create work order' }).click();
    await expect(modal).not.toBeVisible();

    expect(createdShifts.length).toBe(2);
    expect(createdShifts[1].schedule.type).toBe(5);
    expect(createdShifts[1].schedule.monthlyDay).toBe(1);
  });
});
