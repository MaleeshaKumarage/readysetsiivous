import { test, expect, type Page } from '@playwright/test';
import { setupAdminMocks } from './admin-helpers';

const headers = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Methods': 'GET,OPTIONS', 'Access-Control-Allow-Headers': 'Authorization,Content-Type' };
// A fixed past Monday, so recorded times count as done and the tests do not depend on today. Helsinki is UTC+2 in January.
const DAY = '2026-01-12';
const at = (utc: string) => `${DAY}T${utc}:00Z`;
const visit = (shiftId: string, start: string, end: string, companyName: string, address: string) =>
  ({ shiftId, shiftName: companyName, startUtc: at(start), endUtc: at(end), companyName, branchName: companyName, address, workStatus: 'scheduled' });

const schedule = [
  { employeeId: 'anna', localDay: `${DAY}T00:00:00`, visits: [
    visit('merikatu', '06:00', '08:00', 'Kiinteistö Oy Merikatu', 'Merikatu 12, 00140 Helsinki'),
    visit('leppavaara', '08:30', '10:30', 'Asunto Oy Leppävaara', 'Hevosenkenkä 3, 02600 Espoo')] },
  { employeeId: 'mikko', localDay: `${DAY}T00:00:00`, visits: [
    visit('tapiola', '05:30', '07:00', 'Tapiolan Keskus', 'Länsituulentie 2, 02100 Espoo'),
    visit('vantaa', '07:45', '10:00', 'Vantaan Logistiikka Oy', 'Tikkurilantie 140, 01530 Vantaa')] },
  { employeeId: 'laura', localDay: `${DAY}T00:00:00`, visits: [
    visit('tampere', '06:00', '09:00', 'Tampereen Kiinteistöt', 'Hämeenkatu 10, 33100 Tampere'),
    visit('nowhere', '10:00', '12:00', 'Unknown Place Oy', 'Nowhere 1')] },
];
const employees = [
  { id: 'anna', firstName: 'Anna', lastName: 'A', role: 'employee', isActive: true, colorHex: '#2f6fde', defaultHours: {} },
  { id: 'mikko', firstName: 'Mikko', lastName: 'M', role: 'employee', isActive: true, colorHex: '#d97706', defaultHours: {} },
  { id: 'laura', firstName: 'Laura', lastName: 'L', role: 'employee', isActive: true, defaultHours: {} },
];
// Recorded work times: Anna started 20 minutes late at Merikatu and recorded nothing at Leppävaara.
const person = (employeeId: string, start: string | null, end: string | null) =>
  ({ employeeId, name: employeeId, actualStartUtc: start && at(start), actualEndUtc: end && at(end), hours: null, status: 'done', version: null, canRecord: true });
const occurrence = (shiftId: string, start: string, end: string, assignee: ReturnType<typeof person>) =>
  ({ shiftId, shiftName: shiftId, companyName: shiftId, branchName: shiftId, startUtc: at(start), endUtc: at(end), exceptionId: null, cancelled: false, ambiguous: false, assignees: [assignee] });
const calendar = { date: DAY, today: '2026-12-22', timeZoneId: 'Europe/Helsinki', occurrences: [
  occurrence('merikatu', '06:00', '08:00', person('anna', '06:20', '08:05')),
  occurrence('leppavaara', '08:30', '10:30', person('anna', null, null)),
  occurrence('tapiola', '05:30', '07:00', person('mikko', '05:30', '07:00')),
  occurrence('vantaa', '07:45', '10:00', person('mikko', '07:45', '10:10')),
  occurrence('tampere', '06:00', '09:00', person('laura', '06:00', '09:00')),
] };

async function setup(page: Page, options: { calendarAccess?: boolean; postalCodesAfterSchedule?: boolean } = {}) {
  await setupAdminMocks(page);
  const scheduleDays: string[] = [];
  // Holds the postal code areas back until the schedule has arrived, as on a slow phone connection.
  let scheduleSent = () => {};
  const scheduleArrived = new Promise<void>(resolve => { scheduleSent = resolve; });
  if (options.postalCodesAfterSchedule) await page.route('**/day-map/postal-codes.json', async route => {
    await scheduleArrived; await new Promise(resolve => setTimeout(resolve, 500)); await route.continue();
  });
  await page.route(/\/api\/v1\/admin\//, async route => {
    const request = route.request(), url = new URL(request.url()), path = url.pathname;
    if (request.method() === 'OPTIONS') return route.fulfill({ status: 200, headers });
    if (path.endsWith('/shifts/employee-schedule')) {
      const day = url.searchParams.get('from')!.slice(0, 10); scheduleDays.push(day);
      await route.fulfill({ headers, json: day === DAY ? schedule : [] }); if (day === DAY) scheduleSent(); return;
    }
    if (path.endsWith('/shifts/calendar')) return route.fulfill({ headers, json: calendar });
    if (path.endsWith('/employees')) return route.fulfill({ headers, json: employees });
    if (path.endsWith('/tenant')) return route.fulfill({ headers, json: { companyName: 'QA', timeZoneId: 'Europe/Helsinki' } });
    return route.fulfill({ headers, json: [] });
  });
  await page.route(/\/api\/v1\/me$/, route => route.fulfill({ headers,
    json: { realm: 'readysetsiivous', roles: [JSON.stringify({ roles: ['admin'] })], employee: null, canUseShiftCalendar: options.calendarAccess ?? false } }));
  await page.goto(`/admin/day-map/?date=${DAY}`);
  await expect(page.getByRole('heading', { level: 1, name: 'Day map' })).toBeVisible({ timeout: 30000 });
  await expect(row(page, 'Anna')).toBeVisible({ timeout: 15000 });
  return { scheduleDays };
}

const row = (page: Page, name: string) => page.getByRole('complementary', { name: 'Employees on this day' }).getByRole('button', { name: new RegExp(`^${name}\\b`) });
const kpi = (page: Page, label: string) => page.getByRole('region', { name: 'Day summary' }).locator('.dm-kpi')
  .filter({ has: page.locator('.dm-kpi-label', { hasText: new RegExp(`^${label}$`) }) }).locator('.dm-kpi-num');

/** Moves the timeline to a local Helsinki time (UTC+2 on the test day). */
async function seek(page: Page, utc: string) {
  await page.getByRole('slider', { name: 'Time of day' }).evaluate((el: HTMLInputElement, value) => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(el, String(value));
    el.dispatchEvent(new Event('input', { bubbles: true }));
  }, Date.parse(at(utc)));
}

test('the day map lists each employee working that day with the day summary and the 3D map', async ({ page }) => {
  const { scheduleDays } = await setup(page);
  expect(scheduleDays).toContain(DAY);
  await expect(page.getByRole('img', { name: /3D map of Finland/ })).toBeVisible();
  for (const name of ['Anna', 'Mikko', 'Laura']) await expect(row(page, name)).toBeVisible();
  await expect(kpi(page, 'Visits')).toHaveText('6');
  await expect(kpi(page, 'Employees')).toHaveText('3');
  // Before the first visit nobody has started yet.
  await expect(page.getByLabel('Time on the map')).toHaveText('07:00');
  await expect(row(page, 'Anna')).toContainText('Not started');
  // A visit whose address has no known postal code is named, not silently dropped.
  await expect(page.getByText(/1 visit is not on the map because the address has no known postal code: Unknown Place Oy/)).toBeVisible();
});

test('the clock starts half an hour before the first visit even when the map files arrive after the schedule', async ({ page }) => {
  await setup(page, { postalCodesAfterSchedule: true });
  await expect(page.getByLabel('Time on the map')).toHaveText('07:00');
  await expect(row(page, 'Anna')).toContainText('Not started');
});

test('the timeline replays the planned day: who is cleaning, who is driving, and play moves the clock', async ({ page }) => {
  await setup(page);
  await seek(page, '07:20');
  await expect(page.getByLabel('Time on the map')).toHaveText('09:20');
  await expect(row(page, 'Anna')).toContainText('Cleaning');
  await expect(row(page, 'Anna')).toContainText('Cleaning at Kiinteistö Oy Merikatu · 08:00–10:00');
  await expect(row(page, 'Mikko')).toContainText('Driving');
  await expect(row(page, 'Mikko')).toContainText('Driving to Vantaan Logistiikka Oy · due 09:45');
  await expect(kpi(page, 'On the road')).toHaveText('1');
  await expect(kpi(page, 'Cleaning now')).toHaveText('2');
  await page.getByRole('button', { name: 'Play' }).click();
  await expect(page.getByLabel('Time on the map')).not.toHaveText('09:20');
  await page.getByRole('button', { name: 'Pause' }).click();
  await expect(page.getByRole('button', { name: 'Play' })).toBeVisible();
});

test('selecting several employees focuses the map on them and shows their labels in their own colours', async ({ page }) => {
  await setup(page);
  await seek(page, '07:20');
  await row(page, 'Anna').click();
  await row(page, 'Mikko').click();
  await expect(row(page, 'Anna')).toHaveAttribute('aria-pressed', 'true');
  // Names follow the list, which runs in order of each employee's first visit.
  await expect(page.getByText('Showing Mikko, Anna')).toBeVisible();
  await expect(kpi(page, 'Employees')).toHaveText('2');
  await expect(kpi(page, 'Visits')).toHaveText('4');
  const anna = page.locator('.dm-van').filter({ hasText: 'Anna' });
  await expect(anna).toBeVisible();
  await expect(anna).toContainText('Cleaning at Kiinteistö Oy Merikatu');
  await expect(anna).toHaveCSS('border-left-color', 'rgb(47, 111, 222)');
  await expect(page.locator('.dm-van').filter({ hasText: 'Mikko' })).toHaveCSS('border-left-color', 'rgb(217, 119, 6)');
  await expect(page.locator('.dm-van').filter({ hasText: 'Laura' })).toBeHidden();
  await page.getByRole('button', { name: 'Clear (2)' }).click();
  await expect(kpi(page, 'Employees')).toHaveText('3');
  await expect(page.locator('.dm-van').filter({ hasText: 'Anna' })).toBeHidden();
});

test('names stay hidden on the map until an employee is hovered', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'chromium-desktop', 'Hover needs a mouse; on touch screens the label shows by tapping or selecting, covered above.');
  await setup(page);
  await seek(page, '07:20');
  const anna = page.locator('.dm-van').filter({ hasText: 'Anna' });
  await expect(anna).toBeHidden();
  await row(page, 'Anna').hover();
  await expect(anna).toBeVisible();
  await page.getByRole('heading', { level: 1, name: 'Day map' }).hover();
  await expect(anna).toBeHidden();
});

test('actual mode uses recorded work times: late starts and visits with no time recorded are flagged', async ({ page }) => {
  await setup(page, { calendarAccess: true });
  await page.getByRole('button', { name: 'Actual', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Actual', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await expect(kpi(page, 'Started late')).toHaveText('1 10+ min');
  // Leppävaara has no recorded time, nor has the visit the map cannot place.
  await expect(kpi(page, 'No time recorded')).toHaveText('2');
  await expect(kpi(page, 'Started on time')).toHaveText('3');
  await seek(page, '06:30');
  await expect(row(page, 'Anna')).toContainText('Started late');
  await expect(row(page, 'Anna')).toContainText('Cleaning at Kiinteistö Oy Merikatu · 08:20–10:05 · 20 min late');
  // Nothing was recorded at Leppävaara, so after Merikatu Anna's day ends there.
  await seek(page, '09:00');
  await expect(row(page, 'Anna')).toContainText('Day done · last visit Kiinteistö Oy Merikatu');
  await page.getByRole('button', { name: 'Planned', exact: true }).click();
  await expect(kpi(page, 'Employees')).toHaveText('3');
});

test('without work order calendar access, Actual is switched off and the page says why', async ({ page }) => {
  await setup(page, { calendarAccess: false });
  await expect(page.getByRole('button', { name: 'Actual', exact: true })).toBeDisabled();
  await expect(page.getByText('Actual times need work order calendar access. Ask an owner to enable it.')).toBeVisible();
});

test('the day arrows load another day, and a day without visits says so', async ({ page }) => {
  const { scheduleDays } = await setup(page);
  await page.getByRole('button', { name: 'Next day' }).click();
  await expect(page).toHaveURL(/date=2026-01-13/);
  await expect.poll(() => scheduleDays).toContain('2026-01-13');
  await expect(page.getByText('No visits on this day.')).toBeVisible();
  await expect(kpi(page, 'Visits')).toHaveText('0');
});

test('area buttons move the map, even when pressed while it is still loading', async ({ page }) => {
  await setup(page);
  const town = (name: string) => page.locator('.dm-town', { hasText: new RegExp(`^${name}$`) });
  await page.getByRole('button', { name: 'Helsinki region', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Helsinki region', exact: true })).toHaveAttribute('aria-pressed', 'true');
  // Zoomed in on the capital region, Oulu is far off screen while Helsinki stays in view.
  await expect(town('Oulu')).toBeHidden({ timeout: 10000 });
  await expect(town('Helsinki')).toBeVisible();
  await page.getByRole('button', { name: 'All Finland', exact: true }).click();
  await expect(town('Oulu')).toBeVisible({ timeout: 10000 });
});
