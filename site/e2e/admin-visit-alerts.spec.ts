import { test, expect, type Page } from '@playwright/test';
import { setupAdminMocks } from './admin-helpers';

// Admins and managers are told in the bell when a cleaner starts or finishes a visit, and can switch either alert off
// in their profile. Runs on chromium-desktop and mobile-touch.

const headers = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Methods': 'GET,POST,PUT,OPTIONS', 'Access-Control-Allow-Headers': 'Authorization,Content-Type' };
const started = { id: 's1', kind: 'StaffVisitStarted', title: 'Visit started', body: 'A visit has started. Aino Korhonen at 16:05. Visit: Niemenkatu 7 A 28, 8 Dec 16:00.',
  link: '/admin/shifts/', createdUtc: '2026-12-08T14:05:00Z', read: false };
const finished = { id: 'f1', kind: 'StaffVisitCompleted', title: 'Visit finished', body: 'A visit is finished. Aino Korhonen at 18:02. Visit: Niemenkatu 7 A 28, 8 Dec 16:00.',
  link: '/admin/shifts/', createdUtc: '2026-12-08T16:02:00Z', read: false };
const staffEvents = [
  { key: 'StaffVisitOfferDeclined', group: 'Staff', label: 'Employee declined a visit', description: 'An employee declined a visit offer.', app: true, emailAvailable: false },
  { key: 'StaffVisitStarted', group: 'Staff', label: 'Visit started', description: 'A cleaner started a visit.', app: true, emailAvailable: false },
  { key: 'StaffVisitCompleted', group: 'Staff', label: 'Visit finished', description: 'A cleaner finished a visit.', app: true, emailAvailable: false },
];

async function setup(page: Page) {
  await page.clock.setFixedTime(new Date('2026-12-08T16:10:00Z'));
  await setupAdminMocks(page);
  await page.route(/\/api\/v1\/me$/, route => route.fulfill({ headers, json: { realm: 'readysetsiivous', roles: [JSON.stringify({ roles: ['admin'] })],
    employee: { id: 'admin-1', firstName: 'Maija', lastName: 'Office', role: 'admin', isActive: true } } }));
  await page.route(/\/api\/v1\/me\/work-preferences$/, route => route.fulfill({ headers, json: { autoAcceptWork: false } }));
  const state = { read: new Set<string>(), puts: [] as { key: string; body: unknown }[], events: staffEvents.map(e => ({ ...e })) };
  await page.route(/\/api\/v1\/me\/inbox(\/[^/]+\/read)?$/, route => {
    const request = route.request();
    if (request.method() === 'OPTIONS') return route.fulfill({ headers });
    if (request.method() === 'POST') { state.read.add(new URL(request.url()).pathname.split('/')[5]); return route.fulfill({ headers, json: { read: true } }); }
    const items = [finished, started].map(item => ({ ...item, read: state.read.has(item.id) }));
    return route.fulfill({ headers, json: { unread: items.filter(item => !item.read).length, items } });
  });
  await page.route(/\/api\/v1\/me\/notification-preferences(\/[^/]+)?$/, route => {
    const request = route.request();
    if (request.method() === 'OPTIONS') return route.fulfill({ headers });
    if (request.method() === 'PUT') {
      const key = decodeURIComponent(new URL(request.url()).pathname.split('/').pop() ?? '');
      state.puts.push({ key, body: request.postDataJSON() });
      state.events = state.events.map(e => e.key === key ? { ...e, app: request.postDataJSON().app } : e);
    }
    return route.fulfill({ headers, json: { events: state.events } });
  });
  return state;
}

test('the bell tells an admin who started and finished which visit, and opening one goes to Work orders', async ({ page }) => {
  const state = await setup(page);
  await page.goto('/account/');
  await page.getByRole('button', { name: 'Notifications, 2 unread', exact: true }).click();
  const drawer = page.getByRole('dialog', { name: 'Notifications', exact: true });
  await expect(drawer.getByRole('link', { name: /Visit started/ })).toContainText('Aino Korhonen at 16:05. Visit: Niemenkatu 7 A 28, 8 Dec 16:00.');
  await expect(drawer.getByRole('link', { name: /Visit finished/ })).toContainText('Aino Korhonen at 18:02.');
  await expect(drawer.getByRole('link', { name: /Visit finished/ })).toHaveAttribute('href', '/admin/shifts/');

  await drawer.getByRole('link', { name: /Visit finished/ }).click();
  await expect(page).toHaveURL(/\/admin\/shifts\/$/, { timeout: 15_000 });
  expect([...state.read]).toEqual(['f1']);
});

test('an admin can switch the visit started alert off and keep visit finished on', async ({ page }) => {
  const state = await setup(page);
  await page.goto('/account/profile/?tenant=readysetsiivous');
  await expect(page.getByRole('heading', { name: 'For staff', exact: true })).toBeVisible();
  const startedSwitch = page.getByRole('switch', { name: 'Visit started: in the app' });
  await expect(startedSwitch).toBeChecked();
  await startedSwitch.uncheck();
  await expect(startedSwitch).not.toBeChecked();
  await expect(page.getByRole('switch', { name: 'Visit finished: in the app' })).toBeChecked();
  await expect.poll(() => state.puts).toEqual([{ key: 'StaffVisitStarted', body: { app: false } }]);
});
