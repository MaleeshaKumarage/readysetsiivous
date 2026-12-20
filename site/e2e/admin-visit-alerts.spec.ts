import { test, expect, type Page } from '@playwright/test';
import { setupAdminMocks } from './admin-helpers';

// Admins and managers are told in the bell when a cleaner starts or finishes a visit and get a morning summary, and can
// switch each alert off in their profile. Runs on chromium-desktop and mobile-touch.

const headers = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Methods': 'GET,POST,PUT,OPTIONS', 'Access-Control-Allow-Headers': 'Authorization,Content-Type' };
const started = { id: 's1', kind: 'StaffVisitStarted', title: 'Visit started', body: 'A visit has started. Aino Korhonen at 16:05. Visit: Niemenkatu 7 A 28, 8 Dec 16:00.',
  link: '/admin/shifts/', createdUtc: '2026-12-08T14:05:00Z', read: false };
const finished = { id: 'f1', kind: 'StaffVisitCompleted', title: 'Visit finished', body: 'A visit is finished. Aino Korhonen at 18:02. Visit: Niemenkatu 7 A 28, 8 Dec 16:00.',
  link: '/admin/shifts/', createdUtc: '2026-12-08T16:02:00Z', read: false };
const summary = { id: 'd1', kind: 'StaffDailySummary', title: 'Morning summary', body: 'Good morning. 2 visits today, 2 without a cleaner. Needs action: 3 visits, 1 partner request.',
  link: '/admin/work-queue/', createdUtc: '2026-12-08T05:00:00Z', read: false };
const staffEvents = [
  { key: 'StaffVisitOfferDeclined', group: 'Staff', label: 'Employee declined a visit', description: 'An employee declined a visit offer.', app: true, emailAvailable: false },
  { key: 'StaffVisitStarted', group: 'Staff', label: 'Visit started', description: 'An employee started a visit.', app: true, emailAvailable: false },
  { key: 'StaffVisitCompleted', group: 'Staff', label: 'Visit finished', description: 'An employee finished a visit.', app: true, emailAvailable: false },
  { key: 'StaffDailySummary', group: 'Staff', label: 'Morning summary', description: "Each morning: today's visits, visits without an employee, and what needs action.", app: true, emailAvailable: false },
];

async function setup(page: Page, inbox: (typeof started)[] = [finished, started]) {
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
    const items = inbox.map(item => ({ ...item, read: state.read.has(item.id) }));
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
  await expect(page.getByRole('heading', { name: 'For the office', exact: true })).toBeVisible();
  const startedSwitch = page.getByRole('switch', { name: 'Visit started: in the app' });
  await expect(startedSwitch).toBeChecked();
  await startedSwitch.uncheck();
  await expect(startedSwitch).not.toBeChecked();
  await expect(page.getByRole('switch', { name: 'Visit finished: in the app' })).toBeChecked();
  await expect.poll(() => state.puts).toEqual([{ key: 'StaffVisitStarted', body: { app: false } }]);
});

test('the morning summary says how many visits today, how many lack a cleaner and what needs action, and opens the Work queue', async ({ page }) => {
  const state = await setup(page, [summary]);
  await page.goto('/account/');
  await page.getByRole('button', { name: 'Notifications, 1 unread', exact: true }).click();
  const link = page.getByRole('dialog', { name: 'Notifications', exact: true }).getByRole('link', { name: /Morning summary/ });
  await expect(link).toContainText('2 visits today, 2 without a cleaner. Needs action: 3 visits, 1 partner request.');
  await expect(link).toHaveAttribute('href', '/admin/work-queue/');
  await link.click();
  await expect(page).toHaveURL(/\/admin\/work-queue\/$/, { timeout: 15_000 });
  expect([...state.read]).toEqual(['d1']);
});

test('an admin can switch the morning summary off', async ({ page }) => {
  const state = await setup(page);
  await page.goto('/account/profile/?tenant=readysetsiivous');
  const toggle = page.getByRole('switch', { name: 'Morning summary: in the app' });
  await expect(toggle).toBeChecked();
  await toggle.uncheck();
  await expect.poll(() => state.puts).toEqual([{ key: 'StaffDailySummary', body: { app: false } }]);
});

test('office event alerts in the bell open the page they are about', async ({ page }) => {
  const booking = { id: 'b1', kind: 'StaffBookingNew', title: 'New booking', body: 'A customer booked a cleaning. RSS-2026-000042: Home cleaning, 15 Dec 12:00, Matti Virtanen.',
    link: '/admin/bookings/', createdUtc: '2026-12-08T09:00:00Z', read: false };
  const key = { id: 'k1', kind: 'StaffPartnerKeyRequest', title: 'Partner asked for a key', body: 'A partner asked for a key. Assign it in the Work queue. Key pickup at Apartment, 10 Dec.',
    link: '/admin/work-queue/', createdUtc: '2026-12-08T08:00:00Z', read: false };
  const accepted = { id: 'a1', kind: 'StaffVisitOfferAccepted', title: 'Employee accepted a visit', body: 'An employee accepted a visit offer. Aino Korhonen accepted. Visit: Apartment, 10 Dec 08:00.',
    link: '/admin/shifts/', createdUtc: '2026-12-08T07:00:00Z', read: false };
  await setup(page, [booking, key, accepted] as (typeof started)[]);
  await page.goto('/account/');
  await page.getByRole('button', { name: 'Notifications, 3 unread', exact: true }).click();
  const drawer = page.getByRole('dialog', { name: 'Notifications', exact: true });
  await expect(drawer.getByRole('link', { name: /New booking/ })).toContainText('RSS-2026-000042: Home cleaning, 15 Dec 12:00, Matti Virtanen.');
  await expect(drawer.getByRole('link', { name: /Partner asked for a key/ })).toHaveAttribute('href', '/admin/work-queue/');
  await expect(drawer.getByRole('link', { name: /Employee accepted a visit/ })).toContainText('Aino Korhonen accepted.');
  await drawer.getByRole('link', { name: /New booking/ }).click();
  await expect(page).toHaveURL(/\/admin\/bookings\/$/, { timeout: 15_000 });
});

test('a late visit alert names the employee and visit and opens Work orders, and can be switched off', async ({ page }) => {
  const late = { id: 'n1', kind: 'StaffVisitNotStarted', title: 'Visit not started', body: 'A visit has not started an hour after its start time. Cleaner: Aino Korhonen. Visit: Apartment, 9 Dec 08:00.',
    link: '/admin/shifts/', createdUtc: '2026-12-08T07:05:00Z', read: false };
  const state = await setup(page, [late] as (typeof started)[]);
  state.events.push({ key: 'StaffVisitNotStarted', group: 'Staff', label: 'Visit not started', description: 'Nobody has started an assigned visit an hour after its start time.', app: true, emailAvailable: false });
  await page.goto('/account/');
  await page.getByRole('button', { name: 'Notifications, 1 unread', exact: true }).click();
  const link = page.getByRole('dialog', { name: 'Notifications', exact: true }).getByRole('link', { name: /Visit not started/ });
  await expect(link).toContainText('Cleaner: Aino Korhonen. Visit: Apartment, 9 Dec 08:00.');
  await link.click();
  await expect(page).toHaveURL(/\/admin\/shifts\/$/, { timeout: 15_000 });

  await page.goto('/account/profile/?tenant=readysetsiivous');
  await page.getByRole('switch', { name: 'Visit not started: in the app' }).uncheck();
  await expect.poll(() => state.puts).toEqual([{ key: 'StaffVisitNotStarted', body: { app: false } }]);
});
