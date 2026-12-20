import { test, expect, type Page } from '@playwright/test';
import { setupAdminMocks } from './admin-helpers';
import { buildScaleData, installScaleRoutes } from './admin-scale-data';

// On a phone, admin tables show each row as a card: every cell labelled with its column, nothing off to the side, and
// the row's buttons on screen. A desktop keeps the table with its header row. Runs on desktop and phones.
const noSideways = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth);
const headers = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*', 'Access-Control-Allow-Methods': 'GET,OPTIONS' };
const person = (id: string, first: string, last: string) => ({ id, email: `${first.toLowerCase()}@example.fi`, firstName: first, lastName: last, phone: '+358 40 123 4567',
  role: 'employee', isActive: true, skills: ['Office cleaning'], serviceAreas: ['Helsinki'], certifications: [], defaultHours: {}, payRate: 16.5 });
const service = (id: string, name: string) => ({ id, slug: id, category: 'Home', name: { values: { en: name, fi: name } }, description: { values: { en: 'Regular cleaning', fi: 'Siivous' } },
  additionalInfo: null, icon: 'sparkles', imageUrl: '', durationMinutes: 120, priceNet: 80, vatRatePercent: 25.5, isActive: true, isFeatured: false, sortOrder: 1 });

async function lists(page: Page) {
  await page.route(/\/api\/v1\/admin\/employees(\?.*)?$/, route => route.fulfill({ headers, json: [person('e1', 'Aino', 'Korhonen'), person('e2', 'Mika', 'Laine')] }));
  await page.route(/\/api\/v1\/admin\/services(\?.*)?$/, route => route.fulfill({ headers, json: [service('s1', 'Home cleaning'), service('s2', 'Window washing')] }));
}

test('work orders: each row is a card on a phone, with its warnings and actions on screen', async ({ page }, info) => {
  await setupAdminMocks(page); await installScaleRoutes(page, buildScaleData());
  await page.goto('/admin/shifts/');
  const table = page.getByRole('region', { name: 'Work orders table' }).locator('table');
  await expect(table).toBeVisible({ timeout: 15000 });
  const firstRow = table.locator('tbody tr').first();
  const missing = firstRow.getByText('Missing price');
  const visits = firstRow.getByRole('button', { name: /^Actions for / });
  if (info.project.name === 'chromium-desktop') {
    await expect(table.locator('thead')).toBeVisible();
    return;
  }
  // The header row stays for screen readers but takes no space on screen.
  expect((await table.locator('thead').boundingBox())?.height ?? 0).toBeLessThanOrEqual(1);
  await expect(page.getByText('Scroll sideways to see all columns.')).toHaveCount(0);
  await expect(firstRow.locator('td').nth(1)).toHaveAttribute('data-label', 'Missing details');
  await expect(firstRow.locator('td').nth(3)).toHaveAttribute('data-label', 'Actions');
  // The whole card fits the screen: its warning badge and buttons are fully visible, not cut off at the edge.
  // Each is scrolled to on its own: the card can be taller than the screen, but nothing in it is cut off at the sides.
  await missing.evaluate(el => el.scrollIntoView({ block: 'center', inline: 'nearest' }));
  await expect(missing).toBeInViewport({ ratio: 1 });
  await visits.evaluate(el => el.scrollIntoView({ block: 'center', inline: 'nearest' }));
  await expect(visits).toBeInViewport({ ratio: 1 });
  expect(await noSideways(page)).toBe(true);
});

for (const [path, title] of [['/admin/employees/', 'Employees'], ['/admin/services/', 'Services'], ['/admin/companies/', 'Customers']] as const) {
  test(`${title}: rows are labelled cards on a phone and the page never scrolls sideways`, async ({ page }, info) => {
    await setupAdminMocks(page); await installScaleRoutes(page, buildScaleData()); await lists(page);
    await page.goto(path);
    await expect(page.getByRole('heading', { name: title, level: 1 })).toBeVisible({ timeout: 15000 });
    const table = page.locator('main table').first();
    await expect(table.locator('tbody tr').first()).toBeVisible({ timeout: 15000 });
    if (info.project.name === 'chromium-desktop') { await expect(table.locator('thead')).toBeVisible(); return; }
    // Every cell after the title takes its column's name; a column without a header name (row actions) stays unlabelled.
    const names = (await table.locator('thead th').allTextContents()).map(t => t.trim());
    const cells = table.locator('tbody tr').first().locator('td');
    const count = await cells.count();
    for (let i = 1; i < count; i++) {
      const cell = cells.nth(i);
      if ((await cell.getAttribute('colspan')) || !names[i]) continue;
      expect(await cell.getAttribute('data-label'), `cell ${i}`).toBeTruthy();
    }
    expect(await noSideways(page)).toBe(true);
  });
}
