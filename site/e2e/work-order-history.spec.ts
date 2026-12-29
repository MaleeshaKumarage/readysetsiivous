import { test, expect, type Page } from '@playwright/test';
import { setupAdminMocks, shiftsResponse } from './admin-helpers';
import { openShiftWorkspace } from './shift-actions';

const headers = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Methods': 'GET,POST,PUT,DELETE,OPTIONS', 'Access-Control-Allow-Headers': 'Authorization,Content-Type' };
const shifts = [{ id: 'office', name: 'Office weekly', companyId: 'company', branchId: 'branch', isActive: true, schedule: { type: 0, dailyStart: '08:00', dailyEnd: '10:00' } }];
const visit = '2027-01-14T06:00:00Z';

const newest = {
  id: 'e3', occurredUtc: '2026-12-22T12:30:00Z', actorName: 'Anna Admin', actorRole: 'admin', action: 'Visit.Moved', summary: 'Moved or changed visit',
  reason: 'Customer asked for later', visitStartUtc: visit,
  changes: [{ record: 'Visit', kind: 'Changed', field: 'StartUtc', before: '2027-01-14T06:00:00Z', after: '2027-01-14T08:00:00Z', visitStartUtc: visit }],
};
const middle = {
  id: 'e2', occurredUtc: '2026-12-21T09:15:00Z', actorName: 'Mia Manager', actorRole: 'manager', action: 'WorkOrder.Edited', summary: 'Edited work order',
  reason: null, visitStartUtc: null,
  changes: [{ record: 'Work order', kind: 'Changed', field: 'Schedule.DailyStart', before: '07:00:00', after: '08:00:00', visitStartUtc: null }],
};
const oldest = {
  id: 'e1', occurredUtc: '2026-12-20T08:00:00Z', actorName: 'System (Startup repair)', actorRole: 'System', action: 'WorkOrder.Created', summary: 'Created work order',
  reason: null, visitStartUtc: null,
  changes: [{ record: 'Work order', kind: 'Added', field: 'Name', before: null, after: 'Office weekly', visitStartUtc: null }],
};

type Activity = { status?: number; pages?: Record<string, unknown> };

async function setup(page: Page, activity: Activity = {}) {
  await setupAdminMocks(page);
  const requests: URL[] = [];
  await page.route(/\/api\/v1\/admin\//, route => {
    const request = route.request(); const url = new URL(request.url()); const path = url.pathname;
    if (request.method() === 'OPTIONS') return route.fulfill({ status: 200, headers });
    if (path.endsWith('/shifts/office/activity')) {
      requests.push(url);
      if (activity.status) return route.fulfill({ status: activity.status, headers, json: { title: 'Failed' } });
      const key = url.searchParams.get('visitStartUtc') ? 'visit' : url.searchParams.get('beforeUtc') ? 'older' : 'first';
      const pages = activity.pages ?? {
        first: { items: [newest, middle], nextBeforeUtc: middle.occurredUtc },
        older: { items: [oldest], nextBeforeUtc: null },
        visit: { items: [newest], nextBeforeUtc: null },
      };
      return route.fulfill({ status: 200, headers, json: pages[key] ?? { items: [], nextBeforeUtc: null } });
    }
    if (path.endsWith('/pricing')) return route.fulfill({ status: 200, headers, json: { plans: [], overrides: [] } });
    if (path.endsWith('/shifts/assignment-counts')) return route.fulfill({ status: 200, headers, json: { office: 1 } });
    if (path.endsWith('/shifts/page')) return route.fulfill({ status: 200, headers, json: shiftsResponse(shifts, request.url()) });
    if (path.endsWith('/shifts')) return route.fulfill({ status: 200, headers, json: shifts });
    const json = path.endsWith('/companies') ? { items: [{ id: 'company', name: 'Company', isActive: true }], total: 1 }
      : path.endsWith('/companies/company') ? { company: { id: 'company', name: 'Company', isActive: true }, branches: [{ id: 'branch', name: 'Branch', isActive: true }] }
      : [];
    return route.fulfill({ status: 200, headers, json });
  });
  return requests;
}

async function openHistory(page: Page) {
  await page.goto('/admin/shifts/');
  await openShiftWorkspace(page, 'Office weekly');
  const dialog = page.getByRole('dialog', { name: 'Manage — Office weekly', exact: true });
  await expect(dialog.getByRole('heading', { name: 'History', exact: true })).toBeVisible();
  return dialog;
}

test('history lists the newest change first with who, when, the visit and the reason', async ({ page }) => {
  await setup(page);
  const dialog = await openHistory(page);
  const items = dialog.getByRole('list', { name: 'Work order history' }).getByRole('listitem').filter({ has: page.locator('time') });
  await expect(items).toHaveCount(2);
  await expect(items.nth(0)).toContainText('Moved or changed visit');
  await expect(items.nth(0)).toContainText('Anna Admin (Admin) · 22 Dec 2026, 14:30');
  await expect(items.nth(0)).toContainText('Visit: Thu, 14 Jan 2027, 08:00');
  await expect(items.nth(0)).toContainText('Reason: Customer asked for later');
  await expect(items.nth(1)).toContainText('Edited work order');
  await expect(items.nth(1)).toContainText('Mia Manager (Manager) · 21 Dec 2026, 11:15');
});

test('a history entry opens its before and after values', async ({ page }) => {
  await setup(page);
  const dialog = await openHistory(page);
  const entry = dialog.getByRole('listitem').filter({ hasText: 'Edited work order' });
  const toggle = entry.getByRole('button', { name: 'Show changes (1)', exact: true });
  await expect(toggle).toHaveAttribute('aria-expanded', 'false');
  await expect(entry.getByText('Work order · Schedule › Daily start: 07:00:00 → 08:00:00', { exact: true })).toHaveCount(0);
  await toggle.click();
  await expect(entry.getByText('Work order · Schedule › Daily start: 07:00:00 → 08:00:00', { exact: true })).toBeVisible();
  await expect(entry.getByRole('button', { name: 'Hide changes', exact: true })).toHaveAttribute('aria-expanded', 'true');
});

test('Load older adds the previous page and then disappears', async ({ page }) => {
  const requests = await setup(page);
  const dialog = await openHistory(page);
  await dialog.getByRole('button', { name: 'Load older', exact: true }).click();
  await expect(dialog.getByRole('listitem').filter({ hasText: 'Created work order' })).toContainText('System (Startup repair) · 20 Dec 2026, 10:00');
  await dialog.getByRole('listitem').filter({ hasText: 'Created work order' }).getByRole('button', { name: 'Show changes (1)' }).click();
  await expect(dialog.getByText('Work order · Name: Office weekly', { exact: true })).toBeVisible();
  await expect(dialog.getByRole('button', { name: 'Load older', exact: true })).toHaveCount(0);
  expect(requests.some(url => url.searchParams.get('beforeUtc') === middle.occurredUtc)).toBe(true);
});

test('Only this visit narrows the history to one visit and Show all brings the rest back', async ({ page }) => {
  const requests = await setup(page);
  const dialog = await openHistory(page);
  await dialog.getByRole('listitem').filter({ hasText: 'Moved or changed visit' }).getByRole('button', { name: 'Only this visit', exact: true }).click();
  await expect(dialog.getByText('Showing the visit on Thu, 14 Jan 2027, 08:00', { exact: true })).toBeVisible();
  await expect(dialog.getByRole('listitem').filter({ hasText: 'Edited work order' })).toHaveCount(0);
  expect(requests.some(url => url.searchParams.get('visitStartUtc') === visit)).toBe(true);
  await dialog.getByRole('button', { name: 'Show all', exact: true }).click();
  await expect(dialog.getByRole('listitem').filter({ hasText: 'Edited work order' })).toBeVisible();
});

test('an empty history says changes are recorded from December 2026', async ({ page }) => {
  await setup(page, { pages: { first: { items: [], nextBeforeUtc: null } } });
  const dialog = await openHistory(page);
  await expect(dialog.getByText('No changes recorded yet. Changes are recorded from December 2026.', { exact: true })).toBeVisible();
});

test('a history that fails to load says so and can be retried', async ({ page }) => {
  const requests = await setup(page, { status: 500 });
  const dialog = await openHistory(page);
  await expect(dialog.getByRole('alert').filter({ hasText: 'History could not be loaded.' })).toBeVisible();
  const before = requests.length;
  await dialog.getByRole('button', { name: 'Try again', exact: true }).click();
  await expect.poll(() => requests.length).toBeGreaterThan(before);
});

test('long history values wrap inside the window without sideways scrolling', async ({ page }) => {
  const long = { ...middle, id: 'long', changes: [{ record: 'Visit', kind: 'Changed', field: 'Notes', before: 'x'.repeat(400), after: 'y'.repeat(400), visitStartUtc: null }] };
  await setup(page, { pages: { first: { items: [long], nextBeforeUtc: null } } });
  const dialog = await openHistory(page);
  await dialog.getByRole('button', { name: 'Show changes (1)', exact: true }).click();
  const overflow = await dialog.locator('.work-order-history-entry').first().evaluate(el => el.scrollWidth - el.clientWidth);
  expect(overflow).toBeLessThanOrEqual(1);
  const pageOverflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(pageOverflow).toBeLessThanOrEqual(0);
});
