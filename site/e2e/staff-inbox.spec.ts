import { test, expect, type Page } from '@playwright/test';
import { setupAdminMocks } from './admin-helpers';

// Admins and managers open notifications from a bell on the account page. The drawer lists events,
// each event opens the page it is about, and opening one marks it read.
const headers = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Methods': 'GET,POST,OPTIONS', 'Access-Control-Allow-Headers': 'Authorization,Content-Type' };
const items = [
  { id: 'a1', kind: 'StaffPartnerAccepted', title: 'Employee accepted partner work', body: 'An employee accepted a partner cleaning.', link: '/admin/partner-requests/', createdUtc: '2026-11-12T09:00:00Z', read: false },
  { id: 'a2', kind: 'StaffVisitOfferDeclined', title: 'Employee declined a visit', body: 'An employee declined a visit offer. Assign another employee. Visit: Lakeside Villa, 14 Nov 08:00.', link: '/admin/shifts/', createdUtc: '2026-11-11T09:00:00Z', read: true },
];

async function mockInbox(page: Page) {
  const state = { read: new Set<string>(), items: [...items] };
  await page.route(/\/api\/v1\/me\/inbox(\/[^/]+\/read)?$/, async route => {
    const request = route.request();
    if (request.method() === 'OPTIONS') return route.fulfill({ status: 200, headers });
    const path = new URL(request.url()).pathname;
    if (request.method() === 'POST') { state.read.add(path.split('/')[5]); return route.fulfill({ headers, json: { read: true } }); }
    const current = state.items.map(item => ({ ...item, read: item.read || state.read.has(item.id) }));
    return route.fulfill({ headers, json: { unread: current.filter(item => !item.read).length, items: current } });
  });
  return state;
}

test('the bell shows the unread count and opens a drawer listing notifications', async ({ page }) => {
  await setupAdminMocks(page);
  await mockInbox(page);
  await page.goto('/account/');

  const bell = page.getByRole('button', { name: 'Notifications, 1 unread', exact: true });
  await expect(bell).toBeVisible();
  await bell.click();
  const drawer = page.getByRole('dialog', { name: 'Notifications', exact: true });
  await expect(drawer).toBeVisible();
  await expect(drawer.getByText('1 unread', { exact: true })).toBeVisible();
  await expect(drawer.getByText('An employee declined a visit offer.')).toBeVisible();
  await expect(drawer.getByRole('link', { name: /Employee accepted partner work/ })).toHaveAttribute('href', '/admin/partner-requests/');
  if (process.env.PORTAL_SHOT_DIR) await page.screenshot({ path: `${process.env.PORTAL_SHOT_DIR}/notification-drawer.png` });
});

test('opening a notification goes to the page it is about and marks it read', async ({ page }) => {
  await setupAdminMocks(page);
  const state = await mockInbox(page);
  await page.goto('/account/');
  await page.waitForLoadState('networkidle');

  await page.getByRole('button', { name: 'Notifications, 1 unread', exact: true }).click();
  await page.getByRole('dialog', { name: 'Notifications', exact: true }).getByRole('link', { name: /Employee accepted partner work/ }).click();
  // The dev server builds the Work queue route on its first client navigation, which can take several seconds;
  // allow the same 15 seconds the other navigation specs give.
  await expect(page).toHaveURL(/\/admin\/work-queue\/\?source=partner$/, { timeout: 15000 });
  await expect.poll(() => state.read.has('a1')).toBe(true);
});

test('the drawer lists both unread and read notifications in their own sections', async ({ page }) => {
  await setupAdminMocks(page);
  await mockInbox(page);
  await page.goto('/account/');

  await page.getByRole('button', { name: 'Notifications, 1 unread', exact: true }).click();
  const drawer = page.getByRole('dialog', { name: 'Notifications', exact: true });
  const unreadList = drawer.getByRole('list', { name: 'Unread (1)' });
  const readList = drawer.getByRole('list', { name: 'Read (1)' });
  await expect(unreadList.getByRole('link', { name: /Employee accepted partner work/ })).toBeVisible();
  await expect(readList.getByRole('link', { name: /Employee declined a visit/ })).toBeVisible();
});

test('an unread notification raises an alert once, and View opens the drawer', async ({ page }) => {
  await setupAdminMocks(page);
  await mockInbox(page);
  await page.goto('/account/');

  const alert = page.getByRole('alert').filter({ hasText: 'New notification' });
  await expect(alert).toContainText('Employee accepted partner work');
  await alert.getByRole('button', { name: 'View' }).click();
  await expect(page.getByRole('dialog', { name: 'Notifications', exact: true })).toBeVisible();
  await expect(alert).toHaveCount(0);

  // Already announced in this session: a reload shows the badge but no second alert.
  await page.reload();
  await expect(page.getByRole('button', { name: 'Notifications, 1 unread', exact: true })).toBeVisible();
  await page.waitForLoadState('networkidle');
  await expect(page.getByRole('alert').filter({ hasText: 'New notification' })).toHaveCount(0);
});

test('a notification arriving while the page is open updates the count and alerts', async ({ page }) => {
  await setupAdminMocks(page);
  const state = await mockInbox(page);
  await page.goto('/account/');
  const firstAlert = page.getByRole('alert').filter({ hasText: 'New notification' });
  await firstAlert.getByRole('button', { name: 'Dismiss notification alert' }).click();
  await expect(firstAlert).toHaveCount(0);

  state.items.unshift({ id: 'a3', kind: 'StaffPartnerRequestCancelled', title: 'Partner cancelled a request', body: 'A partner cancelled a cleaning request.', link: '/admin/partner-requests/', createdUtc: '2026-11-13T09:00:00Z', read: false });
  // Returning to the tab refreshes the inbox.
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));

  await expect(page.getByRole('button', { name: 'Notifications, 2 unread', exact: true })).toBeVisible();
  await expect(page.getByRole('alert').filter({ hasText: 'New notification' })).toContainText('Partner cancelled a request');
});

test('Escape closes the drawer and returns focus to the bell', async ({ page }) => {
  await setupAdminMocks(page);
  await mockInbox(page);
  await page.goto('/account/');

  const bell = page.getByRole('button', { name: /^Notifications/ });
  await bell.click();
  await expect(page.getByRole('dialog', { name: 'Notifications', exact: true })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog', { name: 'Notifications', exact: true })).toHaveCount(0);
  await expect(bell).toBeFocused();
});

// Employees have their own saved notifications: shift changes and offers appear in the bell on My Shifts.
const employeeItems = [
  { id: 'e1', kind: 'ShiftAssigned', title: 'Assigned to a work order', body: 'You have been given a work order. Open My work orders for details. Riverside clean, 20 Nov 10:00.', link: '/me/shifts/', createdUtc: '2026-11-12T09:00:00Z', read: false },
  { id: 'e2', kind: 'VisitOffer', title: 'Visit offer', body: 'A visit is offered to you. Open your account to accept or decline it.', link: '/account/', createdUtc: '2026-11-11T09:00:00Z', read: true },
];

async function setupEmployee(page: Page) {
  await setupAdminMocks(page);
  await page.addInitScript(() => { (window as any).__MOCK_ROLES__ = ['employee']; });
  await page.route(/\/api\/v1\/me$/, route => route.fulfill({
    headers,
    json: { realm: 'readysetsiivous', roles: [JSON.stringify({ roles: ['employee'] })], employee: { id: 'employee-a', firstName: 'Test', lastName: 'Staff', role: 'employee', isActive: true } },
  }));
  await page.route(/\/api\/v1\/me\/shifts\/calendar(\?.*)?$/, route => route.fulfill({ headers, json: { occurrences: [], timeZoneId: 'Europe/Helsinki', fromLocalDate: '2026-11-01', toLocalDate: '2026-11-22' } }));
  await page.route(/\/api\/v1\/me\/shifts(\?.*)?$/, route => route.fulfill({ headers, json: [] }));
  await page.route(/\/api\/v1\/me\/partner-offers(?:\?.*)?$/, route => route.fulfill({ headers, json: [] }));
  await page.route(/\/api\/v1\/me\/work-preferences$/, route => route.fulfill({ headers, json: { autoAcceptWork: false } }));
  const state = await mockInbox(page);
  state.items = [...employeeItems];
  return state;
}

test('an employee sees their own unread and read notifications from the bell on My Shifts', async ({ page }) => {
  await setupEmployee(page);
  await page.goto('/me/shifts/');

  await expect(page.getByRole('alert').filter({ hasText: 'New notification' })).toContainText('Assigned to a work order');
  await page.getByRole('button', { name: 'Notifications, 1 unread', exact: true }).click();
  const drawer = page.getByRole('dialog', { name: 'Notifications', exact: true });
  await expect(drawer.getByRole('list', { name: 'Unread (1)' }).getByRole('link', { name: /Assigned to a work order/ })).toHaveAttribute('href', '/me/shifts/');
  await expect(drawer.getByRole('list', { name: 'Read (1)' }).getByRole('link', { name: /Visit offer/ })).toHaveAttribute('href', '/account/');
  await expect(drawer.getByText('Riverside clean, 20 Nov 10:00.')).toBeVisible();
});

test('an employee opening a notification marks it read', async ({ page }) => {
  const state = await setupEmployee(page);
  await page.goto('/me/shifts/');

  await page.getByRole('button', { name: 'Notifications, 1 unread', exact: true }).click();
  await page.getByRole('dialog', { name: 'Notifications', exact: true }).getByRole('link', { name: /Assigned to a work order/ }).click();
  await expect.poll(() => state.read.has('e1')).toBe(true);
  await expect(page.getByRole('button', { name: 'Notifications', exact: true })).toBeVisible();
});
