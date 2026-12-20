import { test, expect, type Page } from '@playwright/test';
import { setupAdminMocks } from './admin-helpers';

// Sign-in paths across the portals: what a signed-out visitor sees, what each kind of login is allowed to open,
// how failures read, and signing out. The scenario catalogue is docs/testing/login-scenarios.md (IDs LOGIN-xx).
// Keycloak itself is mocked (window.__MOCK_AUTHED__); the real PKCE login is in api-audience-live.spec.ts.
// Runs on chromium-desktop and mobile-touch.

const headers = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Methods': 'GET,POST,PUT,DELETE,OPTIONS', 'Access-Control-Allow-Headers': 'Authorization,Content-Type' };
const adminRoles = [JSON.stringify({ roles: ['admin'] })];

type Me = { status?: number; json?: unknown };

/**
 * Mocks the API so nothing leaves the test, and counts the reads made per area. The visitor starts signed out
 * when signedOut is set; the Sign in button then signs them in (the mock reloads the page signed in).
 */
async function setup(page: Page, options: { signedOut?: boolean; roles?: string[]; me?: Me } = {}) {
  const reads: string[] = [];
  await page.route(/\/api\/v1\//, route => {
    const request = route.request();
    if (request.method() === 'OPTIONS') return route.fulfill({ status: 200, headers });
    reads.push(new URL(request.url()).pathname);
    return route.fulfill({ status: 200, headers, json: [] });
  });
  await setupAdminMocks(page);
  if (options.roles) await page.addInitScript(list => { (window as any).__MOCK_ROLES__ = list; }, options.roles);
  if (options.signedOut) await page.addInitScript(() => {
    if (sessionStorage.getItem('__LOGIN_TEST_STARTED__')) return;
    sessionStorage.setItem('__LOGIN_TEST_STARTED__', 'true');
    sessionStorage.setItem('__MOCK_LOGGED_OUT__', 'true');
    (window as any).__MOCK_AUTHED__ = false;
  });
  const me = options.me ?? { json: { realm: 'readysetsiivous', roles: adminRoles, employee: null } };
  await page.route(/\/api\/v1\/me$/, route => {
    reads.push('/api/v1/me');
    return route.fulfill({ status: me.status ?? 200, headers, json: me.json ?? {} });
  });
  return { reads, adminReads: () => reads.filter(path => path.startsWith('/api/v1/admin/')) };
}

const signedOut = (page: Page) => page.evaluate(() => sessionStorage.getItem('__MOCK_LOGGED_OUT__'));

/**
 * The mocked sign-in and sign-out reload the page. A reload is a navigation, so wait for it to load before
 * checking the result. Under the dev server a first compile can reload the page once more, so the first check
 * after it gets the same allowance LOGIN-08 uses.
 */
async function clickAndWaitForReload(page: Page, button: import('@playwright/test').Locator) {
  const reloaded = page.waitForEvent('load');
  await button.click();
  await reloaded;
}
const AFTER_RELOAD = { timeout: 15_000 };
const employee = (role: string, isActive = true) => ({ id: 'emp-1', firstName: 'Aino', lastName: 'Korhonen', role, isActive });

test.describe('account page', () => {
  test('LOGIN-01 a signed-out visitor sees only the sign-in prompt, and signing in lists the portals the login can open', async ({ page }) => {
    const api = await setup(page, { signedOut: true });
    await page.goto('/account/');
    await expect(page.getByText('After setting your password in the invitation email, sign in to confirm your account.')).toBeVisible();
    await expect(page.getByText('Checking your account...')).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Sign out' })).toHaveCount(0);
    await expect(page.getByRole('link', { name: 'Profile' })).toHaveCount(0);
    expect(api.reads).toEqual([]);

    await clickAndWaitForReload(page, page.getByRole('button', { name: 'Sign in', exact: true }));
    await expect(page.getByRole('heading', { name: 'Account ready' })).toBeVisible(AFTER_RELOAD);
    const portals = page.getByRole('navigation', { name: 'Choose a section' }).getByRole('link');
    await expect(portals).toHaveCount(1);
    await expect(portals.first()).toHaveAccessibleName('Office portal');
    await expect(portals.first()).toHaveAttribute('href', '/admin/');
    // An administrator without an employee profile is told how to receive shifts.
    await expect(page.getByText('To receive work orders, add an Administrator profile in Employees')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Sign out' })).toBeVisible();
    expect(await signedOut(page)).toBeNull();
  });

  test('LOGIN-02 a login that is not linked to an employee is told to contact the administrator and can still sign out', async ({ page }) => {
    await setup(page, { roles: ['employee'], me: { json: { realm: 'readysetsiivous', employee: null } } });
    await page.goto('/account/');
    await expect(page.getByRole('alert').filter({ hasText: 'Your login is not linked to an employee. Contact your tenant administrator.' })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Account ready' })).toHaveCount(0);
    await clickAndWaitForReload(page, page.getByRole('button', { name: 'Sign out' }));
    await expect(page.getByRole('button', { name: 'Sign in', exact: true })).toBeVisible(AFTER_RELOAD);
    expect(await signedOut(page)).toBe('true');
  });

  test('LOGIN-03 an account check the server refuses shows its reason, or a plain sentence when it gives none', async ({ page }) => {
    let me: Me = { status: 503, json: { title: 'Unavailable', detail: 'Account service is down for maintenance.' } };
    await setup(page);
    await page.route(/\/api\/v1\/me$/, route => route.fulfill({ status: me.status, headers, json: me.json }));
    await page.goto('/account/');
    await expect(page.getByRole('alert').filter({ hasText: 'Account service is down for maintenance.' })).toBeVisible();

    me = { status: 500, json: {} };
    await page.reload();
    await expect(page.getByRole('alert').filter({ hasText: 'Could not verify your account. Please try again.' })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Account ready' })).toHaveCount(0);
  });

  test('LOGIN-04 signing out of the account page returns to the sign-in prompt and stays signed out after a reload', async ({ page }) => {
    const api = await setup(page, { roles: ['employee'], me: { json: { realm: 'readysetsiivous', employee: employee('employee') } } });
    await page.goto('/account/');
    const portals = page.getByRole('navigation', { name: 'Choose a section' }).getByRole('link');
    await expect(portals).toHaveCount(1);
    await expect(portals.first()).toHaveAccessibleName('Employee portal');

    await clickAndWaitForReload(page, page.getByRole('button', { name: 'Sign out' }));
    await expect(page.getByRole('button', { name: 'Sign in', exact: true })).toBeVisible(AFTER_RELOAD);
    const readsAfterSignOut = api.reads.length;
    await page.reload();
    await expect(page.getByRole('button', { name: 'Sign in', exact: true })).toBeVisible(AFTER_RELOAD);
    await expect(page.getByRole('heading', { name: 'Account ready' })).toHaveCount(0);
    expect(api.reads).toHaveLength(readsAfterSignOut);
  });
});

test.describe('office (admin)', () => {
  test('LOGIN-05 a signed-out deep link into the office shows the admin sign-in, reads no office data, and signing in opens that page', async ({ page }) => {
    const api = await setup(page, { signedOut: true });
    await page.goto('/admin/employees/');
    await expect(page.getByText('Sign in with your ReadySetSiivous admin account.')).toBeVisible();
    await expect(page.getByRole('navigation')).toHaveCount(0);
    expect(api.reads).toEqual([]);

    await clickAndWaitForReload(page, page.getByRole('button', { name: 'Sign in', exact: true }));
    await expect(page.getByRole('button', { name: 'Add employee' })).toBeVisible(AFTER_RELOAD);
    await expect(page).toHaveURL(/\/admin\/employees\/$/);
  });

  test('LOGIN-06 an employee login is refused the office, offered its portals and can sign out', async ({ page }) => {
    const api = await setup(page, { roles: ['employee'], me: { json: { realm: 'readysetsiivous', roles: [JSON.stringify({ roles: ['employee'] })], employee: employee('employee') } } });
    await page.goto('/admin/');
    await expect(page.getByRole('heading', { name: 'Admin access required' })).toBeVisible();
    await expect(page.getByRole('alert').filter({ hasText: 'This account cannot access tenant administration.' })).toBeVisible();
    await expect(page.getByRole('link', { name: 'Portals' })).toHaveAttribute('href', '/account/?tenant=readysetsiivous');
    expect(api.adminReads()).toEqual([]);

    await clickAndWaitForReload(page, page.getByRole('button', { name: 'Sign out' }));
    await expect(page.getByText('Sign in with your ReadySetSiivous admin account.')).toBeVisible(AFTER_RELOAD);
  });

  test('LOGIN-07 an administrator whose employee profile is deactivated is refused the office', async ({ page }) => {
    const api = await setup(page, { me: { json: { realm: 'readysetsiivous', roles: adminRoles, employee: employee('admin', false) } } });
    await page.goto('/admin/');
    await expect(page.getByRole('heading', { name: 'Admin access required' })).toBeVisible();
    expect(api.adminReads()).toEqual([]);
  });

  test('LOGIN-08 when notification cleanup fails, choosing to sign out anyway signs out', async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem('readyset-push-device-v1', JSON.stringify({ identity: 'readysetsiivous:mock-subject', id: 'device-1' })));
    await setup(page);
    await page.route(/\/api\/v1\/me\/notifications\/subscription\/device-1$/, route => route.fulfill({ status: 500, headers, json: { title: 'Unavailable' } }));
    await page.goto('/admin/');
    await expect(page.getByRole('heading', { name: 'Office portal' })).toBeVisible();
    // The dashboard charts load after the first render. Under the dev server their first compile reloads the page,
    // which would land in the middle of sign-out, so the test waits for them to settle first.
    await expect(page.getByText(/Charts are not available right now|Visits per day/).first()).toBeVisible({ timeout: 20_000 });

    const asked: string[] = [];
    page.once('dialog', dialog => { asked.push(dialog.message()); void dialog.accept(); });
    await page.getByRole('banner').getByRole('button', { name: 'Sign out', exact: true }).click();
    await expect(page.getByText('Sign in with your ReadySetSiivous admin account.')).toBeVisible({ timeout: 15_000 });
    expect(asked).toEqual(['Notification cleanup failed. This device may still receive generic alerts. Sign out anyway?']);
    expect(await signedOut(page)).toBe('true');
  });
});

test.describe('manager, employee and partner portals', () => {
  test('LOGIN-09 a signed-out visitor to tenant operations sees only Sign in, and an administrator signing in gets in', async ({ page }) => {
    const api = await setup(page, { signedOut: true });
    await page.goto('/manager/');
    await expect(page.getByRole('button', { name: 'Sign in', exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Sign out' })).toHaveCount(0);
    expect(api.reads).toEqual([]);

    await clickAndWaitForReload(page, page.getByRole('button', { name: 'Sign in', exact: true }));
    await expect(page.getByRole('button', { name: 'Sign out' })).toBeVisible(AFTER_RELOAD);
    await expect(page.getByText('Checking access…')).toHaveCount(0);
    await expect(page.getByText('Access denied. Tenant manager or administrator access is required.')).toHaveCount(0);
  });

  test('LOGIN-10 a failed session check on My shifts offers sign-in instead of loading forever', async ({ page }) => {
    const api = await setup(page);
    await page.addInitScript(() => { (window as any).__MOCK_AUTH_ERROR__ = true; });
    await page.goto('/me/shifts/');
    await expect(page.getByRole('button', { name: 'Sign in', exact: true })).toBeVisible();
    await expect(page.getByText('Sign in to view your work orders.')).toBeVisible();
    expect(api.reads.filter(path => path.startsWith('/api/v1/me/'))).toEqual([]);
  });

  test('LOGIN-11 an office login opening the partner portal is refused and reads no partner data', async ({ page }) => {
    const api = await setup(page);
    await page.goto('/partner/');
    await expect(page.getByText('Access denied. An active partner account linked to an enabled company is required.')).toBeVisible();
    expect(api.reads.filter(path => path.startsWith('/api/v1/partner/'))).toEqual([]);
  });
});
