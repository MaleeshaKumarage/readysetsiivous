import { expectGridLaidOut } from './table-layout';
import { test, expect, type Locator, type Page } from '@playwright/test';
import { setupAdminMocks } from './admin-helpers';
async function readable(locator: Locator) {
  await expect.poll(async () => locator.evaluate(element => {
    const luminance = (color: string) => {
      const values = color.match(/[\d.]+/g)?.slice(0, 3).map(Number) ?? [];
      if (values.length !== 3) return Number.NaN;
      const linear = values.map(value => { const c = value / 255; return c <= .04045 ? c / 12.92 : ((c + .055) / 1.055) ** 2.4; });
      return .2126 * linear[0] + .7152 * linear[1] + .0722 * linear[2];
    };
    let parent: Element | null = element; let background = '';
    while (parent) { const color = getComputedStyle(parent).backgroundColor; if (color !== 'rgba(0, 0, 0, 0)' && color !== 'transparent') { background = color; break; } parent = parent.parentElement; }
    const foreground = getComputedStyle(element).color;
    const a = luminance(foreground); const b = luminance(background || 'rgb(255, 255, 255)');
    return b > .8 && (Math.max(a, b) + .05) / (Math.min(a, b) + .05) >= 4.5;
  })).toBe(true);
}
async function standaloneDarkSite(page: Page) {
  await page.addInitScript(() => {
    localStorage.setItem('theme', 'dark');
    const original = window.matchMedia.bind(window);
    window.matchMedia = query => { const media = original(query); if (query === '(display-mode: standalone)') Object.defineProperty(media, 'matches', { value: true }); return media; };
  });
}
for (const scheme of ['light', 'dark'] as const) test.describe(`admin with ${scheme} system theme`, () => {
  test.use({ colorScheme: scheme });
  test('dashboard and portaled editor stay light and readable in installed mode', async ({ page }) => {
    await setupAdminMocks(page); await standaloneDarkSite(page);
    await page.route('**/api/v1/admin/leads**', route => route.fulfill({ headers: { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*' }, json: { items: [], total: 0 } }));
    await page.goto('/admin/');
    expect(await page.evaluate(() => matchMedia('(display-mode: standalone)').matches)).toBe(true);
    await expect(page.locator('html')).toHaveAttribute('data-mantine-color-scheme', 'light');
    await readable(page.getByRole('heading', { name: 'Office portal', exact: true }));
    await readable(page.getByRole('link', { name: 'Services Manage cleaning services, prices and descriptions.' }).getByText('Services', { exact: true }));
    await page.getByRole('link', { name: 'Leads Manage prospects, contact details and customer conversion.' }).click();
    await expect(page).toHaveURL(/\/admin\/leads\//, { timeout: 15000 });
    if (test.info().project.name === 'chromium-desktop') {
      await page.goto('/admin/'); await page.getByRole('navigation').getByRole('link', { name: 'Leads', exact: true }).click();
      await expect(page).toHaveURL(/\/admin\/leads\//, { timeout: 15000 });
    }
    await page.getByRole('button', { name: 'New lead', exact: true }).click();
    const dialog = page.getByRole('dialog'); await readable(dialog.getByRole('heading', { name: 'Company details' }));
    await readable(dialog.getByRole('textbox', { name: 'Company name' }));
    expect(await page.evaluate(() => localStorage.getItem('theme'))).toBe('dark');
  });
  test('all admin sections retain readable headings', async ({ page }) => {
    await page.route('**/api/v1/admin/**', route => {
      const path = new URL(route.request().url()).pathname;
      return route.fulfill({ headers: { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*' }, json: path.endsWith('/legacy-repairs') ? { agreements: [] } : path.endsWith('/companies') ? { items: [], total: 0 } : path.endsWith('/issuer') ? null : path.endsWith('/shifts/page') ? { items: [], total: 0, counts: { active: 0, completed: 0, inactive: 0 } } : [] });
    });
    await setupAdminMocks(page); await standaloneDarkSite(page);
    for (const [path, title] of [['companies', 'Companies'], ['shifts', 'Work orders'], ['employees', 'Employees'], ['invoices', 'Invoices'], ['agreements', 'Agreements'], ['services', 'Services'], ['quality-cycle', 'Quality Cycle Management']]) {
      await page.goto(`/admin/${path}/`);
      await readable(page.getByRole('heading', { name: title, exact: true }));
    }
  });
  test('signed out screen stays light', async ({ page }) => {
    await setupAdminMocks(page, { authenticated: false }); await standaloneDarkSite(page); await page.goto('/admin/');
    await expect(page.getByText('Sign in with your ReadySetSiivous admin account.')).toBeVisible(); await readable(page.getByText('Admin', { exact: true }));
    await expect(page.locator('html')).toHaveAttribute('data-mantine-color-scheme', 'light');
  });
  test('access denied screen stays light', async ({ page }) => {
    await setupAdminMocks(page); await standaloneDarkSite(page); await page.addInitScript(() => { (window as unknown as { __MOCK_ROLES__: string[] }).__MOCK_ROLES__ = ['employee']; });
    await page.goto('/admin/'); await expect(page.getByRole('heading', { name: 'Admin access required' })).toBeVisible(); await readable(page.getByRole('heading', { name: 'Admin access required' }));
  });
});



for (const width of [375, 768, 1440]) test(`workspace navigation and surfaces at ${width}px`, async ({ page }, testInfo) => {
  await page.setViewportSize({ width, height: 1000 });
  await page.emulateMedia({ colorScheme: 'dark', reducedMotion: 'reduce' });
  await setupAdminMocks(page); await standaloneDarkSite(page);
  await page.route('**/api/v1/admin/leads**', route => route.fulfill({ headers: { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*' }, json: { items: [{ id: 'theme-lead', fields: { name: 'Workspace preview company', businessId: '1234567-8', emails: ['preview@example.test'], primaryEmail: 'preview@example.test', branches: [] }, status: 'New', imageCount: 0, isActive: true }], total: 1 } }));
  await page.goto('/admin/');
  await expect(page.getByRole('heading', { name: 'Office portal', exact: true })).toBeVisible();
  const header = page.getByRole('banner');
  // Phones name the page once, in its large heading; the header takes the name once that heading scrolls away.
  const pageNameInHeader = async (name: string) => {
    if (width >= 768) {
      await expect(header.getByText('Tenant administration', { exact: true })).toBeVisible();
      await expect(header.getByText(name, { exact: true })).toBeVisible();
      return;
    }
    await expect(header.getByText('Tenant administration', { exact: true })).toHaveCount(0);
    await expect(header.getByText(name, { exact: true })).toHaveCount(0);
    // A short page cannot scroll its heading away, so the header keeps no name there.
    if (!(await page.evaluate(() => document.documentElement.scrollHeight > innerHeight + 300))) return;
    await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
    await expect(header.getByText(name, { exact: true })).toBeVisible();
    await page.evaluate(() => window.scrollTo(0, 0));
    await expect(header.getByText(name, { exact: true })).toHaveCount(0);
  };
  await pageNameInHeader('Dashboard');
  // The shared legacy helper hides the mobile sidebar; exercise the real shell.
  await page.locator('#mock-test-style').evaluate(element => element.remove());
  const main = page.getByRole('main');
  for (const destination of ['shifts', 'quality-cycle', 'leads', 'companies', 'employees', 'invoices', 'services']) {
    await expect(main.locator(`a[href="/admin/${destination}/"]`)).toHaveCount(1);
  }
  // Agreements are reached from inside a company or an employee, not from the dashboard.
  await expect(main.locator('a[href="/admin/agreements/"]')).toHaveCount(0);
  const noOverflow = async () => expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await noOverflow();
  await page.screenshot({ path: testInfo.outputPath(`dashboard-${width}.png`), fullPage: true });
  const navigation = page.getByRole('navigation', { name: 'Administration' });
  const burger = page.getByRole('button', { name: 'Toggle navigation' });
  if (width < 768) { await burger.click(); await expect(burger).toHaveAttribute('aria-expanded', 'true'); }
  await expect(navigation.getByText('Operations', { exact: true })).toBeVisible();
  await expect(navigation.getByText('Customers', { exact: true })).toBeVisible();
  await expect(navigation.getByRole('link', { name: 'Dashboard', exact: true })).toHaveAttribute('aria-current', 'page');
  await navigation.getByRole('link', { name: 'Leads', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Leads', exact: true })).toBeVisible();
  await pageNameInHeader('Leads');
  if (width < 768) { await expect(burger).toHaveAttribute('aria-expanded', 'false'); await expect(navigation).toBeHidden(); }
  // The phone drawer closes after navigating; reopen it to check the active entry.
  if (width < 768) await burger.click();
  await expect(navigation.getByRole('link', { name: 'Leads', exact: true })).toHaveAttribute('aria-current', 'page');
  if (width < 768) await page.keyboard.press('Escape');
  await expect(page.getByRole('cell', { name: 'Workspace preview company' })).toBeVisible();
  await noOverflow();
  await page.screenshot({ path: testInfo.outputPath(`leads-${width}.png`), fullPage: true });
  await page.getByRole('textbox', { name: 'Lead filter', exact: true }).click();
  const option = page.getByRole('option', { name: 'Inactive', exact: true });
  await readable(option);
  await option.click();
  await page.getByRole('button', { name: 'New lead', exact: true }).click();
  const dialog = page.getByRole('dialog');
  await readable(dialog.getByRole('textbox', { name: 'Company name', exact: true }));
  await expect(dialog).toBeVisible(); await noOverflow();
  await expect.poll(() => dialog.evaluate(element => getComputedStyle(element).opacity)).toBe('1');
  await expect.poll(() => dialog.evaluate(element => element.getAnimations({ subtree: true }).filter(animation => animation.playState === 'running').length)).toBe(0);
  await page.screenshot({ path: testInfo.outputPath(`lead-editor-${width}.png`), fullPage: true });
});

for (const priorScheme of [null, 'dark'] as const) test(`leaving admin restores prior Mantine scheme ${priorScheme}`, async ({ page }) => {
  await setupAdminMocks(page); await standaloneDarkSite(page);
  await page.goto('/account/');
  await expect(page.getByRole('link', { name: 'Office portal' })).toBeVisible();
  await page.evaluate(prior => {
    if (prior === null) document.documentElement.removeAttribute('data-mantine-color-scheme');
    else document.documentElement.setAttribute('data-mantine-color-scheme', prior);
  }, priorScheme);
  await page.getByRole('link', { name: 'Office portal' }).click();
  await expect(page.getByRole('heading', { name: 'Office portal', exact: true })).toBeVisible();
  await expect(page.locator('html')).toHaveAttribute('data-mantine-color-scheme', 'light');
  await page.getByRole('link', { name: 'Profile', exact: true }).filter({ visible: true }).click();
  await page.getByRole('link', { name: 'Back to your account' }).click();
  await expect(page).toHaveURL(/\/account\//);
  await expect.poll(() => page.locator('html').getAttribute('data-mantine-color-scheme')).toBe(priorScheme);
  await expect(page.locator('html')).not.toHaveAttribute('data-admin-theme');
  expect(await page.evaluate(() => localStorage.getItem('theme'))).toBe('dark');
});

test('phone header with own shifts and invoice form remain within viewport', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 375, height: 1000 });
  await setupAdminMocks(page);
  await page.route(/\/api\/v1\/me$/, route => route.fulfill({ headers: { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*' }, json: { realm: 'readysetsiivous', roles: [JSON.stringify({ roles: ['admin'] })], employee: { role: 'admin', isActive: true } } }));
  // The company list is paged and the issuer is an object; answering either with an empty value would raise an error
  // toast that can sit over New invoice on a phone.
  const issuer = { companyName: 'Supplier', businessId: '123', companyAddress: { street: 'Street', postalCode: '00100', city: 'Helsinki', country: 'FI' }, email: 'supplier@example.test', phone: '', bankAccountIBAN: 'FI123', bankBic: 'BIC', paymentTermsDays: 14, defaultVatRatePercent: 25.5 };
  await page.route('**/api/v1/admin/**', route => {
    const path = new URL(route.request().url()).pathname;
    return route.fulfill({ headers: { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*' }, json: path.endsWith('/issuer') ? issuer : path.endsWith('/companies') ? { items: [], total: 0 } : [] });
  });
  await page.goto('/admin/invoices/');
  await expect(page.getByRole('heading', { name: 'Invoices', exact: true })).toBeVisible();
  await expect(page.getByRole('navigation', { name: 'Switch portal' }).getByRole('link', { name: 'Employee', exact: true })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.getByRole('button', { name: 'New invoice', exact: true }).click();
  const fields = page.getByRole('textbox', { name: 'Billing street address', exact: true });
  await expect(fields).toBeVisible(); expect((await fields.boundingBox())!.width).toBeGreaterThan(160);
  // The invoice data loaded cleanly: no load-failure toast covers the form or the buttons.
  await expect(page.getByRole('button', { name: 'Retry loading invoice data' })).toHaveCount(0);
  await expect(page.locator('.mantine-Notification-root')).toHaveCount(0);
  await expect.poll(() => page.evaluate(() => getComputedStyle(document.body).backgroundColor)).toBe('rgb(247, 244, 237)');
  await expect.poll(() => page.getByText('No invoices yet.', { exact: true }).evaluate(element => getComputedStyle(element).color)).toBe('rgb(90, 99, 131)');
  await page.screenshot({ path: testInfo.outputPath('invoices-own-shifts-375.png'), fullPage: true });
  await page.keyboard.press('Escape'); await expect(page.getByRole('dialog', { name: 'Create shift invoice' })).toHaveCount(0);
  const profileLink = page.getByRole('banner').getByRole('link', { name: 'Profile', exact: true }).filter({ visible: true });
  await expect(profileLink).toBeVisible();
  await profileLink.click();
  await page.getByRole('link', { name: 'Back to your account' }).click();
  await expect(page).toHaveURL(/\/account\/\?tenant=readysetsiivous$/);
  await expect(page.getByRole('heading', { name: 'Your account', exact: true })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Office portal', exact: true })).toBeVisible();
});

// Shapes mirror lifecycle-companies-services, lifecycle-agreements-employees,
// lifecycle-invoice-billing and quality-cycle fixtures. Only list reads are mocked.
async function setupPopulatedWorkspace(page: Page) {
  await setupAdminMocks(page);
  const headers = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*', 'Access-Control-Allow-Methods': 'GET,OPTIONS' };
  const issuer = { companyName: 'Supplier', businessId: '123', companyAddress: { street: 'Street', postalCode: '00100', city: 'Helsinki', country: 'FI' }, email: 'supplier@example.test', phone: '', bankAccountIBAN: 'FI123', bankBic: 'BIC', paymentTermsDays: 14, defaultVatRatePercent: 25.5 };
  const responses: Record<string, unknown> = {
    companies: { items: [{ id: 'company', name: 'Fixture company Oy', businessId: '1234567-8', isActive: true }], total: 1 },
    employees: [{ id: 'active', firstName: 'Active', lastName: 'Employee', email: 'active@example.com', role: 'employee', isActive: true }],
    services: [{ id: 'service-0', slug: 'service-0', name: { values: { fi: 'Service 0' } }, description: { values: { fi: 'Description' } }, isActive: true, priceNet: 10, durationMinutes: 60, vatRatePercent: 25.5, category: 'cleaning', icon: 'Sparkles', sortOrder: 0, isFeatured: false }],
    agreements: [{ id: 'signed', title: 'Signed history', code: 'signed', status: 'Completed', isActive: true, signerCount: 1, signedCount: 1 }],
    'agreements/legacy-repairs': { agreements: [], companies: [] },
    shifts: [],
    // The Work orders page reads the paged list; an unanswered read would raise an error toast over the phone menu.
    'shifts/page': { items: [], total: 0, counts: { active: 0, completed: 0, inactive: 0 } },
    'quality-cycle/templates': [{ id: 'template-a', title: 'Activities checklist', companyId: 'company', branchId: 'branch', isActive: true, items: ['Corridor', 'Gym'] }],
    'invoices/issuer': issuer,
    // The Services page reads the key request fee; an unanswered read would raise an error toast over the phone menu.
    'partner/key-requests': { feeNet: 0, vatRatePercent: 25.5, items: [] },
    // The dashboard charts and weekly hours are empty but well-formed; an unanswered read would raise an error toast over the phone menu.
    'dashboard/daily': { month: '2026-11', days: [] },
    'dashboard/employee-hours': { weekStart: '2026-11-02', employees: [] },
    invoices: [{ id: 'invoice', invoiceNumber: 'INV-1', issuer, customer: { name: 'Methehe' }, companyId: 'company', periodFrom: '2026-10-01', periodTo: '2026-10-31', issueDate: '2026-11-01', dueDate: '2026-11-15', status: 'Issued', total: { net: 150, vat: 38.25, gross: 188.25 }, lines: [] }],
  };
  for (const [endpoint, json] of Object.entries(responses)) {
    await page.route(new RegExp(`/api/v1/admin/${endpoint}(?:\\?.*)?$`), route => {
      expect(['GET', 'OPTIONS']).toContain(route.request().method());
      return route.fulfill({ headers, json });
    });
  }
}

test('dashboard groups link to workspaces and sidebar brand returns home on phone', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 1000 });
  await setupPopulatedWorkspace(page);
  await page.goto('/admin/');
  const burger = page.getByRole('button', { name: 'Toggle navigation' });
  for (const [group, destination, heading] of [['Operations', 'shifts', 'Work orders'], ['Customers', 'companies', 'Companies'], ['Business administration', 'services', 'Services']]) {
    await expect(page.getByRole('heading', { name: group, exact: true })).toBeVisible();
    const section = page.getByRole('main').locator('section').filter({ has: page.getByRole('heading', { name: group, exact: true }) });
    await section.locator(`a[href="/admin/${destination}/"]`).click();
    await expect(page.getByRole('heading', { name: heading, exact: true })).toBeVisible();
    await expect(page).toHaveURL(new RegExp(`/admin/${destination}/(?:\\?.*)?$`));
    // Undo the legacy helper's sidebar suppression before exercising the real drawer.
    await page.evaluate(() => document.getElementById('mock-test-style')?.remove());
    await burger.click(); await expect(burger).toHaveAttribute('aria-expanded', 'true');
    const brand = page.getByRole('navigation', { name: 'Administration' }).getByRole('link', { name: 'ReadySetSiivous', exact: true });
    await expect(brand).toHaveAttribute('href', '/admin/');
    // The drawer slides in; wait for the link to be on screen before clicking it.
    await expect.poll(async () => (await brand.boundingBox())?.x ?? -1, { timeout: 5000 }).toBeGreaterThanOrEqual(0);
    await brand.click();
    await expect(page).toHaveURL(/\/admin\/$/);
    await expect(page.getByRole('heading', { name: 'Office portal', exact: true })).toBeVisible();
    await expect(burger).toHaveAttribute('aria-expanded', 'false');
  }
});

// These tables restack each row as a card on a phone (.admin-card-table), so they have no sideways scroller.
const CARD_SECTIONS = new Set(['companies', 'invoices']);

for (const [section, record, actionName] of [
  ['companies', 'Fixture company Oy', 'Edit'], ['employees', 'Active Employee', 'Edit'],
  ['agreements', 'Signed history', 'Signers'], ['services', 'Service 0', 'Edit'], ['invoices', 'INV-1', 'PDF'],
]) test(`populated ${section} table keeps actions reachable at 375px`, async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 375, height: 1000 }); await setupPopulatedWorkspace(page);
  await page.goto(`/admin/${section}/`);
  const row = page.getByRole('row').filter({ has: page.getByRole('cell', { name: record, exact: true }).or(page.getByRole('cell', { name: record, exact: true })) });
  await expect(row).toBeVisible();
  await expectGridLaidOut(page, testInfo, `${section}-375px`);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  if (CARD_SECTIONS.has(section)) {
    const action = row.getByRole('button', { name: actionName, exact: true });
    await action.scrollIntoViewIfNeeded(); await expect(action).toBeInViewport();
    await action.click({ trial: true });
    return;
  }
  // The nearest scrollable ancestor of the row is the table's horizontal scroller (Mantine or AG Grid).
  const scrollable = await row.evaluate(el => {
    let p: HTMLElement | null = el.parentElement;
    while (p) { const o = getComputedStyle(p).overflowX; if ((o === 'auto' || o === 'scroll' || o === 'hidden') && p.scrollWidth > p.clientWidth) return true; p = p.parentElement; }
    return false;
  });
  expect(scrollable).toBe(true);
  await row.evaluate(el => {
    let p: HTMLElement | null = el.parentElement;
    while (p) { const o = getComputedStyle(p).overflowX; if ((o === 'auto' || o === 'scroll' || o === 'hidden') && p.scrollWidth > p.clientWidth) { p.scrollLeft = p.scrollWidth; return; } p = p.parentElement; }
  });
  const action = row.getByRole('button', { name: actionName, exact: true });
  await action.scrollIntoViewIfNeeded(); await expect(action).toBeInViewport();
  await action.click({ trial: true });
  const moved = await row.evaluate(el => {
    let p: HTMLElement | null = el.parentElement;
    while (p) { const o = getComputedStyle(p).overflowX; if ((o === 'auto' || o === 'scroll' || o === 'hidden') && p.scrollWidth > p.clientWidth) return p.scrollLeft; p = p.parentElement; }
    return 0;
  });
  expect(moved).toBeGreaterThan(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

test('populated quality checklist cards keep actions reachable at 375px', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 1000 }); await setupPopulatedWorkspace(page);
  await page.goto('/admin/quality-cycle/');
  const card = page.locator('.mantine-Card-root').filter({ has: page.getByText('Activities checklist', { exact: true }) });
  await expect(card).toBeVisible(); await expect(card.getByText('Corridor', { exact: true })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  const edit = card.getByRole('button', { name: 'Edit', exact: true });
  await edit.scrollIntoViewIfNeeded(); await expect(edit).toBeInViewport(); await edit.click();
  await expect(page.getByRole('textbox', { name: 'Template Title', exact: true })).toHaveValue('Activities checklist');
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

test('populated shifts table shows address and size readably at 375px', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 375, height: 1000 });
  await setupPopulatedWorkspace(page);
  const headers = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*', 'Access-Control-Allow-Methods': 'GET,OPTIONS' };
  const address = 'Kivikatu 2 B 2, 55100 Imatra';
  const shift = { id: 'shift-long', companyId: 'company', branchId: 'branch-long', name: `Cleaning - ${address} |45m2|2H|2V`, isActive: true, schedule: { type: 0, dailyStart: '08:00', dailyEnd: '10:00' } };
  await page.route(/\/api\/v1\/admin\/shifts(?:\/page)?(?:\?.*)?$/, route => {
    if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 200, headers });
    const tab = new URL(route.request().url()).searchParams.get('tab') ?? 'active';
    const items = tab === 'active' ? [shift] : [];
    return route.fulfill({ headers, json: { items, total: items.length, counts: { active: 1, completed: 0, inactive: 0 } } });
  });
  await page.route(/\/api\/v1\/admin\/companies\/company$/, route => route.fulfill({ headers, json: {
    company: { id: 'company', name: 'Fixture company Oy', isActive: true },
    branches: [{ id: 'branch-long', name: 'Kivikatu', street: 'Kivikatu 2 B 2', postalCode: '55100', city: 'Imatra', sizeM2: 45, roomCount: 2, bedCount: 2, isActive: true, priceVersions: [] }],
  } }));
  await page.goto('/admin/shifts/');
  const row = page.getByRole('row').filter({ hasText: 'Kivikatu 2 B 2' }).first();
  await expect(row).toBeVisible();
  await expect(row.getByText('45 m²', { exact: true })).toBeVisible();
  await expect(row.getByText('2 rooms', { exact: true })).toBeVisible();
  await expect(row.getByText('2 beds', { exact: true })).toBeVisible();
  await expectGridLaidOut(page, testInfo, 'shifts-375px');
  await expect(row.getByRole('button', { name: /^Actions for / })).toBeVisible();
});
