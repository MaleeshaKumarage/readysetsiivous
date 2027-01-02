import { test, expect, type Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { setupWorkQueue } from './work-queue-fixture';

// Key and supply warnings above the Work queue, and the links that open where to fix them. Runs on chromium-desktop and mobile-touch.

const headers = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Methods': 'GET,OPTIONS', 'Access-Control-Allow-Headers': 'Authorization,Content-Type' };
const KEYS = '/admin/inventory/?tab=keys', SUPPLIES = '/admin/inventory/?tab=employee-supplies';
const WARNINGS = [
  { id: 'v1', kind: 'visit-without-key', title: 'Anna Korhonen has no key for Harbour 1 A 2', detail: 'Visit tomorrow at 09:00. Key 4721-1 is in the office.', href: KEYS },
  { id: 'm1', kind: 'missing-key', title: 'Key F-208 is missing', detail: 'Harbour 1 A 2, last with Ville Rantanen', href: KEYS },
  { id: 'l1', kind: 'leaver-with-keys', title: 'Old Leaver left and still has 2 keys', detail: '2204-1 (Forest 3 B 7), 2204-2 (Forest 3 B 7)', href: KEYS },
  { id: 's1', kind: 'supply-out', title: 'Minna Salo is out of Bathroom spray', detail: 'Requested, waiting for approval', href: SUPPLIES },
];
type State = { warnings: unknown; status: number };
async function open(page: Page, state: State) {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await setupWorkQueue(page);
  await page.route(/\/api\/v1\/admin\/office-warnings$/, route => route.fulfill({ status: route.request().method() === 'OPTIONS' ? 200 : state.status, headers, json: state.warnings }));
  await page.route(/\/api\/v1\/admin\/employee-supplies$/, route => route.fulfill({ headers, json: [] }));
  await page.route(/\/api\/v1\/admin\/inventory\/(locations|items|usage)(\?.*)?$/, route => route.fulfill({ headers, json: [] }));
  await page.goto('/admin/work-queue/');
  await expect(page.getByRole('list', { name: 'Work waiting for the office' })).toBeVisible();
}
const list = (page: Page) => page.getByRole('list', { name: 'Key and supply warnings' });

test('the Work queue shows a visit without a key, a missing key, a leaver with keys and supplies that are out', async ({ page }) => {
  await open(page, { warnings: WARNINGS, status: 200 });
  await expect(page.getByRole('heading', { name: 'Keys and supplies (4)' })).toBeVisible();
  await expect(list(page).getByRole('listitem')).toHaveCount(4);
  for (const [index, warning] of WARNINGS.entries()) {
    await expect(list(page).getByRole('listitem').nth(index)).toContainText(warning.title);
    await expect(list(page).getByRole('listitem').nth(index)).toContainText(warning.detail);
  }
  expect((await new AxeBuilder({ page }).include('.warnings').withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa']).analyze()).violations).toEqual([]);
  for (const box of await list(page).getByRole('link').evaluateAll(all => all.map(el => el.getBoundingClientRect().height))) expect(box).toBeGreaterThanOrEqual(44);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
});

for (const [name, link, tab] of [['key', 'Open keys: Key F-208 is missing', 'Keys'], ['supply', 'Open supplies: Minna Salo is out of Bathroom spray', 'Employee supplies']] as const)
  test(`a ${name} warning opens the right inventory tab`, async ({ page }) => {
    await open(page, { warnings: WARNINGS, status: 200 });
    await page.getByRole('link', { name: link }).click();
    await expect(page).toHaveURL(/\/admin\/inventory\/\?tab=/, { timeout: 15000 });
    await expect(page.getByRole('tab', { name: tab, exact: true })).toHaveAttribute('aria-selected', 'true');
  });

test('many warnings start short and can all be shown', async ({ page }) => {
  await open(page, { warnings: Array.from({ length: 8 }, (_, i) => ({ ...WARNINGS[1], id: `m${i}`, title: `Key ${i + 1} is missing` })), status: 200 });
  await expect(list(page).getByRole('listitem')).toHaveCount(5);
  await page.getByRole('button', { name: 'Show all 8' }).click();
  await expect(list(page).getByRole('listitem')).toHaveCount(8);
  await page.getByRole('button', { name: 'Show fewer' }).click();
  await expect(list(page).getByRole('listitem')).toHaveCount(5);
});

test('no warnings shows nothing, and warnings that cannot be read leave the queue usable and can be loaded again', async ({ page }) => {
  const state: State = { warnings: { title: 'Unavailable' }, status: 503 };
  await open(page, state);
  await expect(page.getByText('Key and supply warnings could not be loaded.')).toBeVisible();
  Object.assign(state, { warnings: WARNINGS.slice(0, 1), status: 200 });
  await page.getByRole('button', { name: 'Load warnings again' }).click();
  await expect(list(page).getByRole('listitem')).toHaveCount(1);
  state.warnings = [];
  await page.reload();
  await expect(page.getByRole('list', { name: 'Work waiting for the office' })).toBeVisible();
  await expect(page.getByRole('heading', { name: /Keys and supplies/ })).toHaveCount(0);
});

test('a manager’s queue has no key warnings', async ({ page }) => {
  await setupWorkQueue(page);
  let asked = 0;
  await page.route(/office-warnings/, route => { asked++; return route.fulfill({ headers, json: WARNINGS }); });
  await page.goto('/manager/work-queue/');
  await expect(page.getByRole('heading', { name: 'Work queue', level: 1 })).toBeVisible({ timeout: 15000 });
  await expect(list(page)).toHaveCount(0);
  expect(asked).toBe(0);
});
