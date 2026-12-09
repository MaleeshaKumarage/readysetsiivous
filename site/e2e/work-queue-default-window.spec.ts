import { test, expect, type Page } from '@playwright/test';
import { setupAdminMocks } from './admin-helpers';

const headers = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*', 'Access-Control-Allow-Methods': 'GET,POST,OPTIONS' };

async function setup(page: Page) {
  // Anything the queue reads that this spec does not answer below gets an empty reply, so no request reaches the real API.
  // Unanswered, partner key requests and branches went to the network, and a slow reply held the queue on its loader.
  await page.route(/\/api\/v1\//, route => route.request().method() === 'OPTIONS'
    ? route.fulfill({ status: 200, headers })
    : route.fulfill({ headers, json: /key-requests/.test(route.request().url()) ? { items: [], total: 0 } : /\/me\/inbox$/.test(route.request().url()) ? { unread: 0, items: [] } : [] }));
  await setupAdminMocks(page, { authenticated: true });
  const queries: URLSearchParams[] = [];
  await page.route('**/api/v1/admin/work-queue**', route => {
    const url = new URL(route.request().url());
    queries.push(url.searchParams);
    return route.fulfill({ headers, json: { view: 'needs-action', source: 'all', items: [], total: 0, counts: { 'needs-action': 0, scheduled: 0, 'in-progress': 0, completed: 0, cancelled: 0 } } });
  });
  await page.route('**/api/v1/admin/employees**', route => route.fulfill({ headers, json: [{ id: 'emp-1', firstName: 'Ada', lastName: 'Employee', isActive: true }] }));
  return { queries, last: () => queries.at(-1) };
}

// The queue has no date window or assignee filter: it always shows all work that needs action (design: "always should show all"),
// including assigned visits not started on time, so it lists what the dashboard counts.
test('the queue always asks for all work that needs action, with no date window and no assignee', async ({ page }) => {
  const { queries } = await setup(page);
  await page.goto('/admin/work-queue/');
  await expect(page.getByRole('status').filter({ hasText: 'Nothing is waiting.' })).toBeVisible();
  await expect.poll(() => queries.length).toBeGreaterThanOrEqual(2);
  for (const query of queries) {
    expect(query.get('view')).toBe('needs-action');
    expect(query.has('unassigned')).toBe(false);
    expect(query.has('from')).toBe(false);
    expect(query.has('to')).toBe(false);
    expect(query.has('assignee')).toBe(false);
  }
  expect([...new Set(queries.map(query => query.get('source')))].sort()).toEqual(['booking', 'shift']);
  await expect(page.getByLabel('From date')).toHaveCount(0);
  await expect(page.getByLabel('Assignee')).toHaveCount(0);
  await expect(page.getByText('Show all work')).toHaveCount(0);
});

test('old links with dates, an assignee or a view still open the whole queue', async ({ page }) => {
  const { queries } = await setup(page);
  await page.goto('/admin/work-queue/?view=scheduled&from=2026-01-01&to=2026-01-31&assignee=emp-1&range=all');
  await expect(page.getByRole('status').filter({ hasText: 'Nothing is waiting.' })).toBeVisible();
  await expect.poll(() => queries.length).toBeGreaterThanOrEqual(2);
  expect(queries.every(query => query.get('view') === 'needs-action' && !query.has('from') && !query.has('assignee'))).toBe(true);
  // The unused parameters are dropped from the address.
  await expect(page).toHaveURL(/\/admin\/work-queue\/$/);
});
