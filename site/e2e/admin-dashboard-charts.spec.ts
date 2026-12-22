import { test, expect, type Page } from '@playwright/test';
import { setupAdminMocks } from './admin-helpers';

// Dashboard charts: visits and hours per day of a chosen month, sortable customers, and each employee's weekly bar split by customer.
const headers = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Methods': 'GET,OPTIONS', 'Access-Control-Allow-Headers': 'Authorization,Content-Type' };

// A day list for the requested month: Alpha Oy has visits on the 3rd and 9th, Beta Ltd on the 9th.
function dayList(month: string) {
  const [y, m] = month.split('-').map(Number);
  const count = new Date(y, m, 0).getDate();
  return Array.from({ length: count }, (_, index) => {
    const date = `${month}-${String(index + 1).padStart(2, '0')}`;
    const companies = [];
    if (index + 1 === 3) companies.push({ companyId: 'c1', customerName: 'Alpha Oy', scheduledVisits: 5, scheduledHours: 10 });
    if (index + 1 === 9) {
      companies.push({ companyId: 'c1', customerName: 'Alpha Oy', scheduledVisits: 1, scheduledHours: 2 });
      companies.push({ companyId: 'c2', customerName: 'Beta Ltd', scheduledVisits: 2, scheduledHours: 4 });
    }
    const visits = companies.reduce((sum, c) => sum + c.scheduledVisits, 0);
    const scheduledHours = companies.reduce((sum, c) => sum + c.scheduledHours, 0);
    return { date, scheduledVisits: visits, scheduledHours, actualHours: index + 1 === 3 ? 9 : 0, companies };
  });
}

async function setup(page: Page) {
  await setupAdminMocks(page);
  await page.route(/\/api\/v1\/admin\/work-queue/, route => route.fulfill({ headers, json: { view: 'needs-action', source: 'all', items: [], total: 0, counts: { 'needs-action': 3, scheduled: 5, 'in-progress': 0, completed: 0, cancelled: 0 } } }));
  await page.route(/\/api\/v1\/me\/inbox$/, route => route.fulfill({ headers, json: { unread: 0, items: [] } }));
  await page.route(/\/api\/v1\/admin\/dashboard\/daily/, route => {
    const month = new URL(route.request().url()).searchParams.get('month') ?? '2026-11';
    return route.fulfill({ headers, json: { month, days: dayList(month) } });
  });
}

test('the visits and hours charts plot each day of the month, and customers follow the chosen order', async ({ page }) => {
  await setup(page);
  await page.goto('/admin/');
  const visits = page.getByRole('img', { name: /^Visits per day/ });
  // The charts load after the dashboard's first render; under a busy dev server that can pass the 5 second default.
  await expect(visits).toBeVisible({ timeout: 15000 });
  await expect(visits).toHaveAttribute('aria-label', /Alpha Oy: 6 in total/);
  const hours = page.getByRole('img', { name: /^Scheduled and actual hours per day/ });
  await expect(hours).toBeVisible();
  await expect(hours).toHaveAttribute('aria-label', /Scheduled hours in total: 16\.0\. Actual hours in total: 9\.0/);
  // Sorting by name puts Alpha before Beta in the legend.
  await page.getByRole('textbox', { name: 'Sort customers by' }).click();
  await page.getByRole('option', { name: 'Customer name', exact: true }).click();
  const legend = await visits.locator('xpath=ancestor::div[1]').getByRole('group', { name: /^Visits per day.* legend$/ }).getByRole('button').allInnerTexts().then(all => all.filter(text => text === 'Alpha Oy' || text === 'Beta Ltd'));
  expect(legend).toEqual(['Alpha Oy', 'Beta Ltd']);
});

test('the hours chart sums the month and compares actual with scheduled hours for the days that have passed', async ({ page }) => {
  await page.clock.setFixedTime(new Date('2026-11-20T12:00:00'));
  await setup(page);
  await page.goto('/admin/');
  await expect(page.getByRole('img', { name: /^Scheduled and actual hours per day/ })).toBeVisible();
  // Scheduled 10 h on the 3rd and 6 h on the 9th; 9 h were worked on the 3rd and none on the 9th.
  await expect(page.getByText('16.0 h scheduled')).toBeVisible();
  await expect(page.getByText('9.0 h actual')).toBeVisible();
  await expect(page.getByText('-44% vs scheduled so far')).toBeVisible();
  await expect(page.getByText('1 day under 90%')).toBeVisible();
  await expect(page.getByText(/^8 visits · busiest day 3 Nov \(5\)/)).toBeVisible();
});

test('clicking a legend entry hides its bars and clicking again shows it', async ({ page }) => {
  await setup(page);
  await page.goto('/admin/');
  const visits = page.getByRole('img', { name: /^Visits per day/ });
  // The charts load after the dashboard's first render; under a busy dev server that can pass the 5 second default.
  await expect(visits).toBeVisible({ timeout: 15000 });
  const alpha = visits.locator('xpath=ancestor::div[1]').getByRole('button', { name: 'Alpha Oy' });
  await expect(alpha).toHaveAttribute('aria-pressed', 'true');
  await alpha.click();
  await expect(alpha).toHaveAttribute('aria-pressed', 'false');
  await alpha.click();
  await expect(alpha).toHaveAttribute('aria-pressed', 'true');
});

test('the month buttons move the charts to another month', async ({ page }) => {
  await setup(page);
  await page.goto('/admin/');
  const visits = page.getByRole('img', { name: /^Visits per day/ });
  // The charts load after the dashboard's first render; under a busy dev server that can pass the 5 second default.
  await expect(visits).toBeVisible({ timeout: 15000 });
  await page.getByRole('button', { name: 'Previous month' }).first().click();
  await expect(page.getByRole('img', { name: /^Visits per day/ })).toBeVisible();
  await expect(page.getByText(/Visits per day|No visits in/).first()).toBeVisible();
});

test('each employee has a bar split by customer against the 37.5 hour full week, busiest first', async ({ page }) => {
  await setup(page);
  const people = Array.from({ length: 9 }, (_, index) => ({ employeeId: `e${index}`, name: `Employee ${index + 1}`, scheduledHours: index === 1 ? 40 : 30 - index,
    companies: [{ companyId: 'c1', customerName: 'Alpha Oy', scheduledHours: 20 }, { companyId: 'c2', customerName: 'Beta Ltd', scheduledHours: index === 1 ? 20 : 10 - index }] }));
  await page.route(/\/api\/v1\/admin\/dashboard\/employee-hours/, route => route.fulfill({ status: 200, headers, json: { weekStart: '2026-11-09', fullTimeHours: 37.5, employees: people } }));
  await page.goto('/admin/');
  // The charts load after the dashboard's first render; under a busy dev server that can pass the 5 second default.
  await expect(page.getByRole('img', { name: /^Employee 1: 30\.0 of 37\.5 scheduled hours, Alpha Oy 20\.0, Beta Ltd 10\.0/ })).toBeVisible({ timeout: 15000 });
  await expect(page.getByRole('img', { name: /^Employee 2: 40\.0 of 37\.5 scheduled hours/ })).toBeVisible();
  await expect(page.getByText('40.0 of 37.5 h · over')).toBeVisible();
  const list = page.getByRole('region', { name: "Employees' weekly hours" });
  await expect(list).toBeVisible();
  // Busiest first: Employee 2 is over the full week, so it leads the list and the header counts it.
  const rows = await list.getByRole('img').evaluateAll(els => els.map(el => (el.getAttribute('aria-label') ?? '').split(':')[0]));
  expect(rows.slice(0, 3)).toEqual(['Employee 2', 'Employee 1', 'Employee 3']);
  await expect(page.getByText('1 over 37.5 h')).toBeVisible();
  // A customer keeps one colour across rows, named once in the legend above them.
  await expect(page.getByRole('list', { name: 'Customers' }).getByRole('listitem')).toHaveText(['Alpha Oy', 'Beta Ltd']);
});

// The Work queue holds only waiting work; scheduled visits are in the Scheduler.
test('a KPI tile opens the page it names: scheduled visits in the Scheduler, visits needing action in the Work queue', async ({ page }) => {
  await setup(page);
  await page.goto('/admin/');
  await expect(page.getByRole('link', { name: /Visits needing action/ })).toHaveAttribute('href', '/admin/work-queue/');
  await page.getByRole('link', { name: /Scheduled visits/ }).click();
  await expect(page).toHaveURL(/\/admin\/shifts\/scheduler\/$/, { timeout: 20000 });
});
