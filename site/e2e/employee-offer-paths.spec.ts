import { test, expect, type Page } from '@playwright/test';
import { setupAdminMocks } from './admin-helpers';
import { chooseEmployeeSection } from './employee-section';

// Cleaning offers on My shifts that had no test: automatic acceptance, offers or a decision failing (server reason and
// network loss), declining an office-set time with a reason, and accepting with a chosen start. The scenario catalogue
// is docs/testing/employee-scenarios.md (IDs EMP-xx). Runs on chromium-desktop and mobile-touch.

const headers = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Methods': 'GET,POST,OPTIONS', 'Access-Control-Allow-Headers': 'Content-Type,Authorization' };
const flexible = { id: 'offer-flex', version: 3, branchName: 'Niemenkatu 7 A 28', street: 'Niemenkatu 7', postalCode: '15140', city: 'Lahti',
  fromDate: '2026-12-10', toDate: '2026-12-11', estimatedDurationMinutes: 120, timeZoneId: 'Europe/Helsinki', plannedStartUtc: null, cleaningType: 'Deep', notes: 'Keys at reception.' };
const fixed = { ...flexible, id: 'offer-fixed', version: 5, branchName: 'Rautatienkatu 12', cleaningType: 'Normal', notes: null, plannedStartUtc: '2026-12-12T08:00:00Z' };
const network = 'Could not reach the server. Check your connection and try again.';

type Reply = { status?: number; json?: unknown; abort?: boolean };

/**
 * Signs in an employee and mocks offers. The list answers from the current state (the page may read it more than once):
 * listFailure while it is set, else `before` until a decision succeeds, then `after`. Decision replies are taken in order.
 */
async function setup(page: Page, options: { autoAccept?: boolean; before?: unknown[]; after?: unknown[]; listFailure?: Reply; decisions?: Reply[] } = {}) {
  await page.clock.setFixedTime(new Date('2026-12-08T09:00:00Z'));
  await setupAdminMocks(page);
  await page.addInitScript(() => { (window as any).__MOCK_ROLES__ = ['employee']; });
  await page.route(/\/api\/v1\/me$/, route => route.fulfill({ headers, json: { realm: 'readysetsiivous', roles: [JSON.stringify({ roles: ['employee'] })],
    employee: { id: 'employee-a', firstName: 'Aino', lastName: 'Korhonen', role: 'employee', isActive: true } } }));
  await page.route(/\/api\/v1\/me\/work-preferences$/, route => route.fulfill({ headers, json: { autoAcceptWork: options.autoAccept ?? false } }));
  let shiftReads = 0;
  await page.route(/\/api\/v1\/me\/shifts(?:\/calendar)?(?:\?.*)?$/, route => {
    if (route.request().method() === 'OPTIONS') return route.fulfill({ headers });
    shiftReads++;
    return route.fulfill({ headers, json: { occurrences: [], timeZoneId: 'Europe/Helsinki', fromLocalDate: '2026-12-08', toLocalDate: '2026-12-08' } });
  });
  const state = { listFailure: options.listFailure as Reply | undefined, decided: false };
  const decisions = options.decisions ?? [{ json: {} }];
  const sent: { path: string; body: unknown }[] = [];
  let listReads = 0;
  await page.route(/\/api\/v1\/me\/partner-offers(?:\/.*)?$/, route => {
    const request = route.request();
    if (request.method() === 'OPTIONS') return route.fulfill({ headers });
    let reply: Reply;
    if (request.method() === 'POST') {
      sent.push({ path: new URL(request.url()).pathname, body: request.postDataJSON() });
      reply = decisions[Math.min(sent.length, decisions.length) - 1];
      if (!reply.abort && (reply.status ?? 200) < 300) state.decided = true;
    } else {
      listReads++;
      reply = state.listFailure ?? { json: state.decided ? options.after ?? [] : options.before ?? [flexible, fixed] };
    }
    return reply.abort ? route.abort('failed') : route.fulfill({ headers, status: reply.status ?? 200, json: reply.json ?? {} });
  });
  await page.goto('/me/shifts/');
  await chooseEmployeeSection(page, 'Offers');
  return { sent, state, listReads: () => listReads, shiftReads: () => shiftReads };
}

const offer = (page: Page, name: string) => page.getByRole('article', { name: `${name} offer` });
const alert = (page: Page, text: string) => page.getByRole('alert').filter({ hasText: text });

test('EMP-01 with automatic acceptance on, offers are not listed and the employee is told where to change it', async ({ page }) => {
  await setup(page, { autoAccept: true });
  await expect(page.getByText('Automatic acceptance is on, so offers are assigned to you directly. You can change this in Settings.')).toBeVisible();
  // Offers stay visible while the preference is still being checked, so they may be read once; they are hidden once it is confirmed.
  await expect(page.getByRole('region', { name: 'Cleaning offers' })).toHaveCount(0);
  await expect(page.getByRole('article', { name: /offer$/ })).toHaveCount(0);
});

test('EMP-02 offers show their place, dates, type and notes, and a fixed time is marked as set by the office', async ({ page }) => {
  await setup(page);
  const flex = offer(page, flexible.branchName);
  await expect(flex).toContainText('Niemenkatu 7, 15140, Lahti');
  await expect(flex).toContainText('2026-12-10 – 2026-12-11 · Estimated 120 minutes · Europe/Helsinki');
  await expect(flex.getByTestId('offer-cleaning-type')).toHaveText('Deep cleaning');
  await expect(flex).toContainText('Keys at reception.');
  await expect(flex.getByLabel(`Planned start for ${flexible.branchName}`)).toHaveAttribute('min', '2026-12-10T00:00');
  const set = offer(page, fixed.branchName);
  await expect(set.getByTestId('offer-fixed-time')).toHaveText('Fixed time: 12 Dec 2026, 10:00');
  await expect(set).toContainText('This time is set by the office.');
  await expect(set.getByLabel(`Planned start for ${fixed.branchName}`)).toHaveCount(0);
});

test('EMP-03 offers that fail to load show the server reason, and Refresh offers recovers', async ({ page }) => {
  const api = await setup(page, { before: [fixed], listFailure: { status: 503, json: { detail: 'Offers are being updated. Try again in a minute.' } } });
  await expect(alert(page, 'Offers are being updated. Try again in a minute.')).toBeVisible();
  await expect(page.getByText('No pending cleaning offers.')).toHaveCount(0);
  const failedReads = api.listReads();
  api.state.listFailure = undefined;
  await page.getByRole('button', { name: 'Refresh offers' }).click();
  await expect(offer(page, fixed.branchName)).toBeVisible();
  await expect(alert(page, 'Offers are being updated.')).toHaveCount(0);
  expect(api.listReads()).toBeGreaterThan(failedReads);
});

test('EMP-04 offers that cannot be reached say so in a plain sentence, not the browser error', async ({ page }) => {
  await setup(page, { listFailure: { abort: true } });
  await expect(alert(page, network)).toBeVisible();
  await expect(page.getByText('Failed to fetch')).toHaveCount(0);
});

test('EMP-05 accepting a flexible offer with a chosen start sends it, confirms the time and reloads My shifts', async ({ page }) => {
  const api = await setup(page, { after: [fixed] });
  const readsBefore = api.shiftReads();
  await offer(page, flexible.branchName).getByLabel(`Planned start for ${flexible.branchName}`).fill('2026-12-10T09:30');
  await offer(page, flexible.branchName).getByRole('button', { name: 'Accept cleaning' }).click();

  await expect(page.getByRole('status').filter({ hasText: `Cleaning accepted for ${flexible.branchName}, starting 2026-12-10 09:30.` })).toBeVisible();
  await expect(offer(page, flexible.branchName)).toHaveCount(0);
  expect(api.sent).toEqual([{ path: '/api/v1/me/partner-offers/offer-flex/accept', body: { version: 3, plannedStartLocal: '2026-12-10T09:30' } }]);
  await expect.poll(() => api.shiftReads()).toBeGreaterThan(readsBefore);
});

test('EMP-06 declining an office-set time sends the reason and says the office has been told', async ({ page }) => {
  const api = await setup(page, { before: [fixed] });
  const set = offer(page, fixed.branchName);
  await set.getByLabel('Decline reason (optional)').fill('Doctor appointment that morning');
  await set.getByRole('button', { name: 'Decline cleaning' }).click();

  await expect(page.getByRole('status').filter({ hasText: `Offer declined for ${fixed.branchName}. The office has been told.` })).toBeVisible();
  await expect(page.getByText('No pending cleaning offers.')).toBeVisible();
  expect(api.sent).toEqual([{ path: '/api/v1/me/partner-offers/offer-fixed/decline', body: { version: 5, reason: 'Doctor appointment that morning' } }]);
});

test('EMP-07 a decision the server refuses shows its reason and keeps the offer, so the employee can refresh', async ({ page }) => {
  const api = await setup(page, { decisions: [{ status: 409, json: { detail: 'Another employee already accepted this cleaning.' } }] });
  await offer(page, fixed.branchName).getByRole('button', { name: 'Accept cleaning' }).click();
  await expect(alert(page, 'Another employee already accepted this cleaning.')).toBeVisible();
  await expect(offer(page, fixed.branchName)).toBeVisible();
  await expect(page.getByRole('status').filter({ hasText: 'Cleaning accepted' })).toHaveCount(0);
  expect(api.sent).toHaveLength(1);
});

test('EMP-08 a decision whose response is lost says so in a plain sentence and sends nothing more by itself', async ({ page }) => {
  const api = await setup(page, { decisions: [{ abort: true }] });
  await offer(page, flexible.branchName).getByRole('button', { name: 'Decline cleaning' }).click();
  await expect(alert(page, network)).toBeVisible();
  await expect(page.getByText('Failed to fetch')).toHaveCount(0);
  await expect(page.getByRole('status').filter({ hasText: 'Offer declined' })).toHaveCount(0);
  expect(api.sent).toHaveLength(1);
});
