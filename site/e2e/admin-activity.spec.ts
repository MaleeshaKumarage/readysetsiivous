import { test, expect, type Page } from '@playwright/test';
import { setupAdminMocks } from './admin-helpers';

// The office Activity page: who signed in, when, and everything they changed, for everyone, newest first, with filters
// for a person, a role, a kind of thing, dates and text. Runs on chromium-desktop and mobile-touch.

const headers = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*', 'Access-Control-Allow-Methods': 'GET,OPTIONS' };
const SESSION = 'session-anna';

const item = (id: string, patch: Record<string, unknown>) => ({
  id, occurredUtc: '2027-01-14T08:00:00Z', actorName: 'Anna Admin', actorRole: 'admin', actorEmployeeId: 'anna', sessionId: SESSION,
  area: 'Invoice', subjectId: 'x', action: 'Invoice.Void', summary: 'Voided invoice', reason: null, device: null, visitStartUtc: null, changes: [], ...patch,
});

const voided = item('voided', { occurredUtc: '2027-01-14T10:30:00Z', reason: 'Sent to the wrong customer' });
const edited = item('edited', {
  occurredUtc: '2027-01-14T09:15:00Z', area: 'WorkOrder', action: 'WorkOrder.Edited', summary: 'Edited work order', visitStartUtc: '2027-01-15T06:00:00Z',
  changes: [{ record: 'Work order', kind: 'Changed', field: 'Schedule.DailyStart', before: '07:00:00', after: '08:00:00', visitStartUtc: null }],
});
const signedIn = item('signin', { occurredUtc: '2027-01-14T08:02:00Z', area: 'Session', action: 'Session.SignedIn', summary: 'Signed in', device: 'Chrome on Windows' });
const benStarted = item('ben', { occurredUtc: '2027-01-13T07:00:00Z', actorName: 'Ben Worker', actorRole: 'employee', actorEmployeeId: 'ben', sessionId: null, area: 'WorkOrder', action: 'VisitWork.Started', summary: 'Started visit' });
const older = item('older', { occurredUtc: '2027-01-12T12:00:00Z', summary: 'Added employee', area: 'Employee', action: 'Employee.Create' });

type Options = { pages?: (url: URL) => unknown; status?: () => number };

async function setup(page: Page, options: Options = {}) {
  await page.clock.setFixedTime(new Date('2027-01-14T12:00:00Z'));
  await setupAdminMocks(page);
  await page.route(/\/api\/v1\/admin\/employees(\?.*)?$/, route => route.fulfill({ headers, json: [
    { id: 'anna', firstName: 'Anna', lastName: 'Admin', email: 'anna@example.fi', role: 'admin', isActive: true },
    { id: 'ben', firstName: 'Ben', lastName: 'Worker', email: 'ben@example.fi', role: 'employee', isActive: true },
    { id: 'pia', firstName: 'Pia', lastName: 'Partner', email: 'pia@example.fi', role: 'partner', isActive: true },
  ] }));
  const requests: URL[] = [];
  await page.route(/\/api\/v1\/admin\/activity(\?.*)?$/, route => {
    const request = route.request();
    if (request.method() === 'OPTIONS') return route.fulfill({ status: 200, headers });
    const url = new URL(request.url());
    requests.push(url);
    const status = options.status?.() ?? 200;
    if (status !== 200) return route.fulfill({ status, headers, json: { title: 'Failed' } });
    const json = options.pages?.(url) ?? (url.searchParams.get('cursor')
      ? { items: [older], next: null, sessions: {} }
      : { items: [voided, edited, signedIn, benStarted], next: '1234:1', sessions: { [SESSION]: { signedInUtc: signedIn.occurredUtc, lastActiveUtc: '2027-01-14T10:40:00Z', device: 'Chrome on Windows' } } });
    return route.fulfill({ status: 200, headers, json });
  });
  return requests;
}

const list = (page: Page) => page.locator('li.activity-entry');
const last = (requests: URL[]) => requests[requests.length - 1];

test('the Activity page lists sign-ins and changes by day, newest first, with who, when and on what device', async ({ page }) => {
  const requests = await setup(page);
  await page.goto('/admin/activity/');
  await expect(page.getByRole('heading', { name: 'Activity', exact: true, level: 1 })).toBeVisible();

  const today = page.getByRole('list', { name: 'Activity on Thursday, 14 January 2027' });
  await expect(today.locator('li.activity-entry')).toHaveCount(3);
  await expect(today.locator('li.activity-entry').nth(0)).toContainText('12:30');
  await expect(today.locator('li.activity-entry').nth(0)).toContainText('Voided invoice');
  await expect(today.locator('li.activity-entry').nth(0)).toContainText('Invoices');
  await expect(today.locator('li.activity-entry').nth(0)).toContainText('Anna Admin (Admin)');
  await expect(today.locator('li.activity-entry').nth(0)).toContainText('Reason: Sent to the wrong customer');
  await expect(today.locator('li.activity-entry').nth(1)).toContainText('Visit: Fri 15 Jan, 08:00');

  const signIn = today.locator('li.activity-sign-in');
  await expect(signIn).toContainText('10:02');
  await expect(signIn).toContainText('Signed in');
  await expect(signIn).toContainText('Anna Admin (Admin) · Chrome on Windows');
  await expect(signIn).toContainText('Active until 14 Jan, 12:40');

  const yesterday = page.getByRole('list', { name: 'Activity on Wednesday, 13 January 2027' });
  await expect(yesterday).toContainText('Started visit');
  await expect(yesterday).toContainText('Ben Worker (Employee)');
  expect(last(requests).searchParams.get('limit')).toBe('50');
});

test('a change can be opened to show its values before and after', async ({ page }) => {
  await setup(page);
  await page.goto('/admin/activity/');
  const row = list(page).filter({ hasText: 'Edited work order' });
  await row.getByRole('button', { name: 'Show changes (1)' }).click();
  await expect(row.getByText('Work order · Schedule › Daily start: 07:00:00 → 08:00:00')).toBeVisible();
  await expect(row.getByRole('button', { name: 'Hide changes' })).toHaveAttribute('aria-expanded', 'true');
});

test('choosing a person shows only their activity and puts them in the address, which opens the same view', async ({ page }) => {
  const requests = await setup(page);
  await page.goto('/admin/activity/');
  await expect(list(page)).toHaveCount(4);

  await page.getByRole('textbox', { name: 'Person', exact: true }).click();
  await page.getByRole('option', { name: 'Ben Worker (Employee)' }).click();
  await expect.poll(() => last(requests).searchParams.get('employeeId')).toBe('ben');
  await expect(page).toHaveURL(/\/admin\/activity\/\?person=ben$/);

  await page.goto('/admin/activity/?person=anna');
  await expect.poll(() => last(requests).searchParams.get('employeeId')).toBe('anna');
  await expect(page.getByRole('textbox', { name: 'Person', exact: true })).toHaveValue('Anna Admin (Admin)');
});

test('"Only" on an entry narrows the list to that person', async ({ page }) => {
  const requests = await setup(page);
  await page.goto('/admin/activity/');
  await list(page).filter({ hasText: 'Started visit' }).getByRole('button', { name: 'Only Ben Worker' }).click();
  await expect.poll(() => last(requests).searchParams.get('employeeId')).toBe('ben');
  await expect(page).toHaveURL(/person=ben/);
});

test('role, kind and Helsinki date filters are sent to the server', async ({ page }) => {
  const requests = await setup(page);
  await page.goto('/admin/activity/');
  await expect(list(page)).toHaveCount(4);

  await page.getByRole('textbox', { name: 'Role', exact: true }).click();
  await page.getByRole('option', { name: 'Partner', exact: true }).click();
  await expect.poll(() => last(requests).searchParams.get('role')).toBe('partner');

  await page.getByRole('textbox', { name: 'What', exact: true }).click();
  await expect(page.getByRole('option', { name: 'Status reports', exact: true })).toBeVisible();
  await page.getByRole('option', { name: 'Sign-ins', exact: true }).click();
  await expect.poll(() => last(requests).searchParams.get('area')).toBe('Session');

  await page.getByLabel('From', { exact: true }).fill('2027-01-14');
  await expect.poll(() => last(requests).searchParams.get('fromUtc')).toBe('2027-01-13T22:00:00.000Z');
  await page.getByLabel('To', { exact: true }).fill('2027-07-01');
  // Summer time: Helsinki is three hours ahead, and To covers the whole day.
  await expect.poll(() => last(requests).searchParams.get('toUtc')).toBe('2027-07-01T21:00:00.000Z');
  const sent = last(requests).searchParams;
  expect([sent.get('role'), sent.get('area')]).toEqual(['partner', 'Session']);
  await expect(page).toHaveURL(/role=partner/);
  await expect(page).toHaveURL(/area=Session/);
});

test('search waits for a pause in typing before it asks', async ({ page }) => {
  const requests = await setup(page);
  await page.goto('/admin/activity/');
  await expect(list(page)).toHaveCount(4);
  const before = requests.length;
  await page.getByRole('textbox', { name: 'Search', exact: true }).pressSequentially('void', { delay: 30 });
  await expect.poll(() => last(requests).searchParams.get('q')).toBe('void');
  expect(requests.length).toBe(before + 1);
});

test('a sign-in opens what was done in it, and Clear filters shows everything again', async ({ page }) => {
  const requests = await setup(page);
  await page.goto('/admin/activity/');
  await page.locator('li.activity-sign-in').getByRole('button', { name: 'What they did in this sign-in' }).click();
  await expect.poll(() => last(requests).searchParams.get('sessionId')).toBe(SESSION);
  await expect(page.getByText('Showing one sign-in only.')).toBeVisible();

  await page.getByRole('button', { name: 'Clear filters' }).click();
  await expect.poll(() => [...last(requests).searchParams.keys()]).toEqual(['limit']);
  await expect(page).toHaveURL(/\/admin\/activity\/$/);
});

test('Load older adds the next page under the first', async ({ page }) => {
  const requests = await setup(page);
  await page.goto('/admin/activity/');
  await page.getByRole('button', { name: 'Load older' }).click();
  await expect(page.getByRole('list', { name: 'Activity on Tuesday, 12 January 2027' })).toContainText('Added employee');
  expect(last(requests).searchParams.get('cursor')).toBe('1234:1');
  await expect(list(page)).toHaveCount(5);
  await expect(page.getByRole('button', { name: 'Load older' })).toHaveCount(0);
});

test('an empty log says so, and a failed load can be tried again', async ({ page }) => {
  let fail = true;
  await setup(page, { status: () => (fail ? 500 : 200), pages: () => ({ items: [], next: null, sessions: {} }) });
  await page.goto('/admin/activity/');
  await expect(page.getByRole('alert').filter({ hasText: 'Activity could not be loaded.' })).toBeVisible();
  fail = false;
  await page.getByRole('button', { name: 'Try again' }).click();
  await expect(page.getByText(/^No activity recorded yet\./)).toBeVisible();
});

test('Activity opens from the Employees page, for everyone or for one person', async ({ page }) => {
  const requests = await setup(page);
  await page.goto('/admin/employees/');
  await page.getByRole('link', { name: 'Activity', exact: true }).click();
  await expect(page).toHaveURL(/\/admin\/activity\/$/);
  await expect(page.getByRole('heading', { name: 'Activity', exact: true, level: 1 })).toBeVisible();
  await expect(list(page)).toHaveCount(4);

  await page.goto('/admin/employees/');
  await page.getByRole('button', { name: /^Actions for Ben Worker/ }).click();
  await page.getByRole('menuitem', { name: 'Activity', exact: true }).click();
  await expect(page).toHaveURL(/\/admin\/activity\/\?person=ben$/);
  await expect.poll(() => last(requests).searchParams.get('employeeId')).toBe('ben');
});

test('long values wrap inside the page without sideways scrolling', async ({ page }) => {
  const long = 'x'.repeat(400);
  await setup(page, { pages: () => ({ items: [item('long', { reason: long, changes: [{ record: 'Work order', kind: 'Changed', field: 'Notes', before: long, after: long, visitStartUtc: null }] })], next: null, sessions: {} }) });
  await page.goto('/admin/activity/');
  await list(page).first().getByRole('button', { name: 'Show changes (1)' }).click();
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(1);
});
