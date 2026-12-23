import { test, expect, type Page } from '@playwright/test';
import { setupAdminMocks } from './admin-helpers';

const headers = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Methods': 'GET,POST,OPTIONS', 'Access-Control-Allow-Headers': 'Authorization,Content-Type' };
// A future Monday, so no visit has started yet. Helsinki is UTC+2 in January.
const DAY = '2030-01-14';
const BEFORE = '2030-01-11';
const at = (day: string, utc: string) => `${day}T${utc}:00Z`;
const visit = (shiftId: string, start: string, end: string, companyName: string, address: string, extra: Record<string, unknown> = {}, day = DAY) =>
  ({ shiftId, shiftName: companyName, startUtc: at(day, start), endUtc: at(day, end), companyName, branchName: companyName, address,
    workStatus: 'scheduled', rosterVersion: 'r1', assigneeIds: [], ...extra });

// Mikko zig-zags between Vantaa and Espoo; Laura's day is already in a straight line.
const schedule = [
  { employeeId: 'mikko', localDay: `${DAY}T00:00:00`, visits: [
    visit('vantaa', '06:00', '07:00', 'Vantaan Logistiikka Oy', 'Tikkurilantie 140, 01530 Vantaa'),
    visit('leppavaara', '07:30', '08:30', 'Asunto Oy Leppävaara', 'Hevosenkenkä 3, 02600 Espoo'),
    visit('vantaa2', '09:30', '10:30', 'Vantaan Varasto Ky', 'Tikkurilantie 10, 01530 Vantaa'),
    visit('tapiola', '11:30', '12:30', 'Tapiolan Keskus', 'Länsituulentie 2, 02100 Espoo'),
    visit('partner', '14:00', '15:00', 'Kumppani Oy', 'Merikatu 12, 00140 Helsinki', { isPartnerBooking: true })] },
  { employeeId: 'laura', localDay: `${DAY}T00:00:00`, visits: [
    visit('t1', '06:00', '08:00', 'Tampereen Kiinteistöt', 'Hämeenkatu 10, 33100 Tampere'),
    visit('t2', '09:00', '10:00', 'Hämeenkadun Toimisto', 'Hämeenkatu 20, 33100 Tampere')] },
];
const earlier = [{ employeeId: 'mikko', localDay: `${BEFORE}T00:00:00`, visits: [visit('old', '12:00', '14:00', 'Merikadun Talo', 'Merikatu 1, 00140 Helsinki', {}, BEFORE)] }];
const employees = [
  { id: 'mikko', firstName: 'Mikko', lastName: 'M', role: 'employee', isActive: true, colorHex: '#d97706', defaultHours: {} },
  { id: 'laura', firstName: 'Laura', lastName: 'L', role: 'employee', isActive: true, defaultHours: {} },
];

type Reorder = (body: { employeeId: string; moves: Array<Record<string, unknown>>; reason: string }) => { status: number; json: unknown };

async function setup(page: Page, path: string, reorder?: Reorder) {
  await setupAdminMocks(page);
  await page.route(/\/api\/v1\/admin\//, route => {
    const request = route.request(), url = new URL(request.url()), p = url.pathname;
    if (request.method() === 'OPTIONS') return route.fulfill({ status: 200, headers });
    if (p.endsWith('/shifts/employee-schedule')) {
      const from = url.searchParams.get('from')!.slice(0, 10);
      return route.fulfill({ headers, json: from === DAY ? schedule : from < DAY ? earlier : [] });
    }
    if (p.endsWith('/shifts/visit-order') && request.method() === 'POST') {
      const answer = reorder?.(request.postDataJSON()) ?? { status: 200, json: [] };
      return route.fulfill({ headers, status: answer.status, json: answer.json });
    }
    if (p.endsWith('/employees')) return route.fulfill({ headers, json: employees });
    if (p.endsWith('/tenant')) return route.fulfill({ headers, json: { companyName: 'QA', timeZoneId: 'Europe/Helsinki' } });
    return route.fulfill({ headers, json: [] });
  });
  await page.route(/\/api\/v1\/me$/, route => route.fulfill({ headers,
    json: { realm: 'readysetsiivous', roles: [JSON.stringify({ roles: ['admin'] })], employee: null, canUseShiftCalendar: false } }));
  await page.goto(path);
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible({ timeout: 30000 });
}

const list = (page: Page) => page.getByRole('complementary', { name: 'Visit order' });
const kpis = (page: Page) => page.getByRole('region', { name: 'Driving summary' });

test('a zig-zag day gets a shorter order with new start times, and the Scheduler is one click away', async ({ page }) => {
  await setup(page, `/admin/day-map/visit-order/?date=${DAY}&employee=mikko`);
  await expect(page.getByRole('heading', { level: 1, name: 'Better visit order' })).toBeVisible();
  await expect(kpis(page).getByText('In the suggested order')).toBeVisible({ timeout: 15000 });
  await expect(page.getByRole('combobox', { name: /^Employee/ })).toHaveValue('mikko');
  await expect(kpis(page).getByText(/min less/)).toBeVisible();
  await expect(list(page).getByRole('heading', { name: 'Suggested order' })).toBeVisible();
  // The two Vantaa visits now come one after the other.
  const names = await list(page).locator('.vo-item strong:not(.vo-time strong)').allTextContents();
  const vantaa = names.flatMap((n, i) => n.startsWith('Vantaan') ? [i] : []);
  expect(vantaa).toHaveLength(2);
  expect(vantaa[1] - vantaa[0]).toBe(1);
  await expect(list(page).locator('.vo-time s').first()).toBeVisible();
  await expect(page.getByTestId('route-current')).toBeAttached();
  await expect(page.getByTestId('route-suggested')).toBeAttached();
  await expect(page.getByRole('link', { name: 'Open the Scheduler' })).toHaveAttribute('href', `/admin/shifts/scheduler/?date=${DAY}`);
});

test('a visit that cannot move keeps its time and says why', async ({ page }) => {
  await setup(page, `/admin/day-map/visit-order/?date=${DAY}&employee=mikko`);
  const partner = list(page).locator('.vo-item', { hasText: 'Kumppani Oy' });
  await expect(partner).toContainText('Keeps its time: Partner visit', { timeout: 15000 });
  await expect(partner.locator('.vo-time s')).toHaveCount(0);
  await expect(partner.locator('.vo-time')).toContainText('16:00');
});

test('the day starts from the last workplace, or from the first visit; home is not available yet', async ({ page }) => {
  await setup(page, `/admin/day-map/visit-order/?date=${DAY}&employee=mikko`);
  await expect(page.getByText(/starts from the last workplace: Merikadun Talo/)).toBeVisible({ timeout: 15000 });
  await expect(page.getByRole('button', { name: 'Last workplace' })).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByRole('button', { name: 'Home' })).toBeDisabled();
  await page.getByRole('button', { name: 'First visit' }).click();
  await expect(page.getByText("Driving is counted from Mikko's first visit.")).toBeVisible();
  await expect(page.getByRole('button', { name: 'First visit' })).toHaveAttribute('aria-pressed', 'true');
});

test('a day already in the shortest order says so and offers no changes', async ({ page }) => {
  await setup(page, `/admin/day-map/visit-order/?date=${DAY}&employee=laura`);
  await expect(kpis(page).getByText('Already the shortest')).toBeVisible({ timeout: 15000 });
  await expect(list(page).getByText('No other order saves at least 5 minutes of driving.')).toBeVisible();
  await expect(page.getByRole('link', { name: 'Open the Scheduler' })).toHaveCount(0);
});

test('the Day map links to Better visit order for the same day', async ({ page }) => {
  await setup(page, `/admin/day-map/?date=${DAY}`);
  const link = page.getByRole('link', { name: 'Better visit order' });
  await expect(link).toHaveAttribute('href', `/admin/day-map/visit-order/?date=${DAY}`);
  await link.click();
  await expect(page.getByRole('heading', { level: 1, name: 'Better visit order' })).toBeVisible({ timeout: 30000 });
  await expect(page).toHaveURL(new RegExp(`date=${DAY}`));
});

test('Apply moves only the changed visits in one request and confirms it', async ({ page }) => {
  const sent: Parameters<Reorder>[0][] = [];
  await setup(page, `/admin/day-map/visit-order/?date=${DAY}&employee=mikko`, body => { sent.push(body); return { status: 200, json: [] }; });
  await expect(kpis(page).getByText('In the suggested order')).toBeVisible({ timeout: 15000 });
  const changed = await list(page).locator('.vo-time s').count();
  await list(page).getByRole('button', { name: 'Apply this order' }).click();
  await expect(list(page).getByRole('status')).toHaveText(`${changed} visits moved to the new order.`);
  expect(sent).toHaveLength(1);
  expect(sent[0].employeeId).toBe('mikko');
  expect(sent[0].reason).toMatch(/^Better visit order: \d+ min less driving$/);
  expect(sent[0].moves).toHaveLength(changed);
  // The partner visit keeps its time, so it is never sent.
  expect(sent[0].moves.map(m => m.shiftId)).not.toContain('partner');
  for (const move of sent[0].moves) {
    expect(move.status).toBe(1);
    expect(move.originalStartUtc).toEqual(expect.stringMatching(/^2030-01-14T/));
    expect(Date.parse(String(move.endUtc)) - Date.parse(String(move.startUtc))).toBe(3_600_000);
  }
});

test('when the new order cannot be saved, the reason is shown and nothing is reported as moved', async ({ page }) => {
  await setup(page, `/admin/day-map/visit-order/?date=${DAY}&employee=mikko`, () => ({ status: 409,
    json: { title: 'Conflict', detail: 'Mikko already has Tapiolan Keskus at that time.' } }));
  await expect(kpis(page).getByText('In the suggested order')).toBeVisible({ timeout: 15000 });
  await list(page).getByRole('button', { name: 'Apply this order' }).click();
  await expect(list(page).getByRole('alert')).toContainText('Mikko already has Tapiolan Keskus at that time.');
  await expect(list(page).getByRole('status')).toHaveCount(0);
  await expect(list(page).getByRole('button', { name: 'Apply this order' })).toBeEnabled();
});
