import { test, expect, type Page } from '@playwright/test';
import { employee, setupWorkQueue, type WorkQueueState } from './work-queue-fixture';

// Managers handle partner work and unassigned visits in the same Work queue administrators use, at /manager/work-queue/.
// Partner operations is gone for them too. Every read and write goes through /api/v1/manager/, and public bookings,
// an administrator's work, never appear. Runs on chromium-desktop and mobile-touch.

const list = (page: Page) => page.getByRole('list', { name: 'Work waiting for the office' });
const rowOf = (page: Page, text: string) => list(page).getByRole('listitem').filter({ hasText: text });
const panel = (page: Page) => page.getByRole('dialog');
const toast = (page: Page, text: string | RegExp) => page.locator('.mantine-Notification-root').filter({ hasText: text });
const card = (page: Page) => panel(page).getByTestId('assign-card');
const writes = (state: WorkQueueState, part: string) => state.saved.filter(s => s.path.includes(part));
const adminCalls = (state: WorkQueueState) => state.calls.filter(call => call.startsWith('admin '));

async function openQueue(page: Page, path = '/manager/work-queue/') {
  await page.goto(path);
  await expect(page.getByRole('heading', { name: 'Work queue', level: 1 })).toBeVisible({ timeout: 15000 });
  await expect(list(page).getByRole('listitem').first()).toBeVisible({ timeout: 30000 });
}
async function open(page: Page, button: RegExp) {
  await list(page).getByRole('button', { name: button }).click();
  await expect(panel(page)).toBeVisible();
}

test('the manager header opens the Work queue, which lists partner work and visits but no bookings', async ({ page }) => {
  const state = await setupWorkQueue(page, { role: 'manager' });
  await page.goto('/manager/');
  const nav = page.locator('.manager-nav');
  await expect(nav.getByRole('link', { name: 'Partner requests' })).toHaveCount(0);
  await nav.getByRole('link', { name: 'Work queue', exact: true }).click();
  await expect(page).toHaveURL(/\/manager\/work-queue\/$/, { timeout: 15000 });
  await expect(list(page).getByRole('listitem').first()).toBeVisible({ timeout: 30000 });
  await expect(page.getByText('Everything waiting for you:', { exact: false })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Scheduler' })).toHaveCount(0);
  await expect(rowOf(page, '17–18 Jan 2030')).toContainText('Partner portal');
  await expect(rowOf(page, 'Lindqvist household')).toContainText('Admin');
  await expect(rowOf(page, 'Eeva Mäkinen')).toHaveCount(0);
  await expect(page.getByLabel('Source').locator('option')).toHaveText(['All sources', 'Admin', 'Partner portal']);
  expect(adminCalls(state)).toEqual([]);
  expect(state.calls.filter(call => call.includes('/work-queue')).every(call => call.includes('manager GET /work-queue'))).toBe(true);
  expect(state.calls.some(call => call.includes('booking'))).toBe(false);
});

test('a manager offers a partner request through the manager routes', async ({ page }) => {
  const state = await setupWorkQueue(page, { role: 'manager' });
  await openQueue(page);
  await open(page, /Offer cleaning Kesko store/);
  await card(page).getByLabel('Employee').selectOption('jari');
  await card(page).getByRole('button', { name: 'Send offer to Jari Laine' }).click();
  await expect(toast(page, "Offer for Kesko store, Mon 21 Jan 07:00–09:00, sent to Jari Laine. It moves to the employee's schedule when they accept.")).toBeVisible();
  const offer = writes(state, '/partner/requests/p314/offer');
  expect(offer.map(w => w.scope)).toEqual(['manager']);
  expect(offer[0].body).toEqual({ version: 3, employeeId: 'jari', plannedStartLocal: null });
  expect(state.calls).toContain('manager GET /shifts/employee-schedule');
  expect(adminCalls(state)).toEqual([]);
});

test('a manager prices a quote and assigns a key request through the manager routes', async ({ page }) => {
  // The browser's clock is on the key's day, so completing it needs no early-completion confirmation.
  await page.clock.setFixedTime(new Date('2030-01-25T12:00:00'));
  const state = await setupWorkQueue(page, { role: 'manager' });
  await openQueue(page);
  await open(page, /Set price quote Kamppi studio 12/);
  await panel(page).getByLabel('Price excl. VAT (€)').fill('95');
  await panel(page).getByLabel('Estimated duration (minutes)').fill('150');
  await panel(page).getByRole('button', { name: 'Save price' }).click();
  await expect(toast(page, 'Kamppi studio 12 is priced at €95.00 excl. VAT. The partner can now book cleaning there.')).toBeVisible();
  expect(writes(state, '/partner/branches/b-studio/pricing').map(w => w.scope)).toEqual(['manager']);

  await open(page, /Assign key handling Kesko store/);
  await card(page).getByLabel('Employee').selectOption('minna');
  await card(page).getByRole('button', { name: 'Assign to Minna Salo' }).click();
  await expect(toast(page, 'Minna Salo will handle the key pickup on 19 Jan 2030.', )).toBeVisible();
  expect(writes(state, '/key-requests/k-kesko/assignment').map(w => w.scope)).toEqual(['manager']);

  await open(page, /Complete key handling Aurora clinic/);
  await panel(page).getByLabel('Photo of the keys').setInputFiles({ name: 'keys.png', mimeType: 'image/png', buffer: Buffer.from('89504e470d0a1a0a', 'hex') });
  await expect(panel(page).getByRole('button', { name: 'Add a photo (1 added)' })).toBeVisible();
  await panel(page).getByRole('checkbox', { name: /4721-1/ }).check();
  await panel(page).getByRole('button', { name: 'Mark completed' }).click();
  await expect(toast(page, 'The key handover for Aurora clinic is completed.')).toBeVisible();
  expect(writes(state, '/key-requests/k-aurora/photos').map(w => w.scope)).toEqual(['manager']);
  expect(writes(state, '/key-requests/k-aurora/complete').map(w => w.scope)).toEqual(['manager']);
  expect(adminCalls(state)).toEqual([]);
});

test('quote pricing refuses a negative price, a VAT rate above 100 and a zero duration before anything is sent', async ({ page }) => {
  const state = await setupWorkQueue(page, { role: 'manager' });
  await openQueue(page);
  await open(page, /Set price quote Kamppi studio 12/);
  const price = panel(page).getByLabel('Price excl. VAT (€)'), vat = panel(page).getByLabel('VAT (%)'), duration = panel(page).getByLabel('Estimated duration (minutes)');
  for (const [values, message] of [
    [['-5', '25.5', '150'], 'Enter the price and the estimated duration.'],
    [['95', '101', '150'], 'Enter a VAT rate from 0 to 100.'],
    [['95', '25.5', '0'], 'Enter the price and the estimated duration.'],
  ] as const) {
    await price.fill(values[0]); await vat.fill(values[1]); await duration.fill(values[2]);
    await panel(page).getByRole('button', { name: 'Save price' }).click();
    await expect(panel(page).getByRole('alert')).toHaveText(message);
  }
  expect(writes(state, '/pricing')).toHaveLength(0);
});

test('editing a partner request refuses a window that ends before it starts', async ({ page }) => {
  const state = await setupWorkQueue(page, { role: 'manager' });
  await openQueue(page);
  await open(page, /Offer cleaning Nordea office/);
  await panel(page).getByRole('button', { name: 'Edit or reschedule' }).click();
  await panel(page).getByLabel('From', { exact: true }).fill('2030-01-18');
  await panel(page).getByLabel('To', { exact: true }).fill('2030-01-16');
  await panel(page).getByRole('button', { name: 'Save changes' }).click();
  await expect(panel(page).getByRole('alert')).toHaveText('The end date must be on or after the start date.');
  expect(writes(state, '/partner/requests/p311')).toHaveLength(0);
});

for (const role of ['admin', 'manager'] as const) test(`${role}: two employees with the same name are told apart in the picker`, async ({ page }) => {
  await setupWorkQueue(page, { role, extraEmployees: [employee('jari-2', 'Jari', 'Laine', { phone: '040 222 3333' })] });
  await openQueue(page, role === 'manager' ? '/manager/work-queue/' : '/admin/work-queue/');
  await open(page, /Offer cleaning Kesko store/);
  const options = card(page).getByLabel('Employee').locator('option');
  if (role === 'admin') {
    await expect(options.filter({ hasText: 'Jari Laine (jari@example.fi)' })).toHaveCount(1);
    await expect(options.filter({ hasText: 'Jari Laine (jari-2@example.fi)' })).toHaveCount(1);
  } else {
    await expect(options.filter({ hasText: 'Jari Laine (040 222 3333)' })).toHaveCount(1);
    await expect(options.filter({ hasText: /^Jari Laine \(jari\)/ })).toHaveCount(1);
  }
});

test('a manager assigns an added branch visit and cancels a visit through the manager routes', async ({ page }) => {
  const state = await setupWorkQueue(page, { role: 'manager' });
  await openQueue(page);
  await open(page, /Assign cleaning Helsinki showroom/);
  await card(page).getByLabel('Employee').selectOption('minna');
  await card(page).getByRole('button', { name: 'Assign to Minna Salo' }).click();
  await expect(toast(page, "is assigned to Minna Salo for Sun 20 Jan 09:00–12:00 and now shows in the employee's schedule.")).toBeVisible();
  const assigned = writes(state, '/branch-visits/shifts/shift-virtanen/visits/extra-6/employee');
  expect(assigned.map(w => w.scope)).toEqual(['manager']);
  expect(assigned[0].body).toEqual({ employeeId: 'minna', offerRevision: 0 });

  await open(page, /Assign cleaning Kallio flat/);
  await panel(page).getByRole('button', { name: 'Cancel visit' }).click();
  await panel(page).getByRole('alertdialog').getByLabel('Reason (optional)').fill('Customer away');
  await panel(page).getByRole('alertdialog').getByRole('button', { name: 'Cancel visit' }).click();
  await expect(toast(page, 'Kallio flat, Lindqvist weekly on 14 Jan 2030 08:00 is cancelled.')).toBeVisible();
  const cancelled = writes(state, '/occurrence-exceptions');
  expect(cancelled.map(w => w.scope)).toEqual(['manager']);
  expect(cancelled[0].body).toMatchObject({ status: 3, reason: 'Customer away' });
  expect(adminCalls(state)).toEqual([]);
});

test('old manager Partner operations links, including notification links, open the Work queue', async ({ page }) => {
  await setupWorkQueue(page, { role: 'manager' });
  await page.goto('/manager/partner-requests/?tab=quotes');
  await expect(page).toHaveURL(/\/manager\/work-queue\/\?type=quote/, { timeout: 15000 });
  await expect(page.getByLabel('Type')).toHaveValue('quote');
  await expect(list(page).getByRole('listitem')).toHaveCount(1, { timeout: 30000 });
  await page.goto('/manager/partner-requests/');
  await expect(page).toHaveURL(/\/manager\/work-queue\/\?source=partner/, { timeout: 15000 });
  await expect(page.getByLabel('Source')).toHaveValue('partner');
});

test('a Deep partner request shows the surcharge in its panel; a Normal one adds none', async ({ page }) => {
  await setupWorkQueue(page, { role: 'manager' });
  await openQueue(page);
  await open(page, /Offer cleaning Kesko store/);
  await expect(panel(page).locator('.facts')).toContainText('Deep clean · adds €20.00 excl. VAT');
  await page.keyboard.press('Escape');
  await open(page, /Offer cleaning Nordea office/);
  await expect(panel(page).locator('.facts')).toContainText('Cleaning typeNormal');
  await expect(panel(page).locator('.facts')).not.toContainText('adds €');
});

test('a Super deep partner request shows its type and super deep surcharge in its panel', async ({ page }) => {
  await setupWorkQueue(page, { role: 'manager', superDeepRequest: true });
  await openQueue(page);
  await open(page, /Offer cleaning Kesko store/);
  await expect(panel(page).locator('.facts')).toContainText('Super deep clean · adds €35.00 excl. VAT');
});
