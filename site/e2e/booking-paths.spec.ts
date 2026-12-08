import { test, expect, type Page } from '@playwright/test';
import { publicUx } from '../src/i18n/publicUx';
import { getDictionary } from '../src/i18n';

// Public booking paths that had no test: a failed service list, dates in the past, the day changing before submit,
// a success reply without its key, a new request after a refusal, the exact request sent, and managing a booking by
// status and language. The scenario catalogue is docs/testing/booking-scenarios.md (IDs BOOK-xx).
// Runs on chromium-desktop and mobile-touch.

const headers = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*' };
const u = publicUx('en'), d = getDictionary('en').varaus;
const key = 'C'.repeat(64);
const service = { id: '11111111-1111-1111-1111-111111111111', slug: 'home-cleaning', name: 'Synthetic cleaning', description: 'Kitchen and floors',
  priceNet: 50, vatRatePercent: 25.5, currency: 'EUR', durationMinutes: 120 };
const created = { bookingId: 'b1', bookingNumber: 'RSS-2030-000042', customerReference: 'REF42', managementKey: key };
const alert = (page: Page, text: string) => page.getByRole('alert').filter({ hasText: text });

/** Mocks services and availability, counting the availability reads. */
async function catalogue(page: Page, options: { servicesFail?: boolean } = {}) {
  const availability: string[] = [];
  await page.route('**/api/v1/public/*/services?*', route => options.servicesFail
    ? route.fulfill({ headers, status: 503, json: {} }) : route.fulfill({ headers, json: [service] }));
  await page.route('**/api/v1/public/*/availability?*', route => {
    availability.push(new URL(route.request().url()).search);
    return route.fulfill({ headers, json: [{ startTime: '12:00', endTime: '14:00' }] });
  });
  return { availability };
}

/** Records every booking write and answers each with the next reply. */
async function bookings(page: Page, replies: { status: number; json?: unknown }[]) {
  const writes: Record<string, any>[] = [];
  await page.route('**/api/v1/public/*/bookings', route => {
    if (route.request().method() === 'OPTIONS') return route.fulfill({ headers });
    writes.push(route.request().postDataJSON());
    const reply = replies[Math.min(writes.length, replies.length) - 1];
    return route.fulfill({ headers, status: reply.status, json: reply.json ?? {} });
  });
  return writes;
}

async function chooseTime(page: Page, date = '2030-01-15') {
  await page.getByRole('button', { name: /Synthetic cleaning/ }).click();
  await page.locator('#booking-date').fill(date);
  await page.getByRole('button', { name: '12:00', exact: true }).click();
}

async function fillDetails(page: Page) {
  for (const [id, value] of Object.entries({ customerName: '  Test customer ', customerPhone: ' 040 123 4567', customerEmail: 'test@example.invalid',
    street: 'Testikatu 1 ', postalCode: ' 00100', city: 'Helsinki', notes: '   ' })) await page.locator(`#${id}`).fill(value);
  await page.locator('#accepted').check();
}

const confirm = (page: Page) => page.getByRole('button', { name: d.confirm, exact: true }).click();

test.describe('booking a cleaning', () => {
  test('BOOK-01 a booking sends one trimmed request with the shown gross price, and the result gives the number, reference and key', async ({ page }) => {
    await catalogue(page);
    const writes = await bookings(page, [{ status: 201, json: created }]);
    await page.goto('/en/varaus/');
    await expect(page.locator('[aria-current="step"]')).toHaveText('1. Service');
    await chooseTime(page);
    await expect(page.locator('[aria-current="step"]')).toHaveText('3. Your details');
    await fillDetails(page);
    await confirm(page);

    await expect(page.getByRole('heading', { name: d.doneTitle })).toBeVisible();
    expect(writes).toHaveLength(1);
    const { idempotencyKey, ...body } = writes[0];
    expect(body).toEqual({ localDate: '2030-01-15', startTime: '12:00', serviceId: service.id, customerName: 'Test customer', customerPhone: '040 123 4567',
      customerEmail: 'test@example.invalid', street: 'Testikatu 1', postalCode: '00100', city: 'Helsinki', notes: null, expectedPriceGross: 62.75 });
    expect(idempotencyKey).toMatch(/^[A-F0-9]{64}$/);
    await expect(page.getByText('RSS-2030-000042', { exact: true })).toBeVisible();
    await expect(page.getByText('REF42', { exact: true })).toBeVisible();
    await expect(page.getByRole('textbox', { name: d.managementKey })).toHaveValue(key);
    await expect(page.locator('#booking-result-status')).toHaveText(u.pending);
    await expect(page.locator('[aria-current="step"]')).toHaveCount(0);
    expect(page.url()).not.toContain(key);
  });

  test('BOOK-02 when the services cannot be loaded, booking offers WhatsApp instead of an empty list', async ({ page }) => {
    await catalogue(page, { servicesFail: true });
    await page.goto('/en/varaus/');
    await expect(page.getByText(d.unavailableText, { exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: d.contactViaWhatsApp, exact: true })).toBeVisible();
    await expect(page.getByRole('status').filter({ hasText: d.loading })).toHaveCount(0);
    await expect(page.getByRole('button', { name: /Synthetic cleaning/ })).toHaveCount(0);
  });

  test('BOOK-03 a date before today in Helsinki is refused without asking for times', async ({ page }) => {
    await page.clock.setFixedTime(new Date('2030-01-15T10:00:00Z'));
    const { availability } = await catalogue(page);
    await page.goto('/en/varaus/');
    await page.getByRole('button', { name: /Synthetic cleaning/ }).click();
    await page.locator('#booking-date').fill('2030-01-14');
    await expect(alert(page, u.checkTime)).toBeVisible();
    await expect(page.getByRole('button', { name: '12:00', exact: true })).toHaveCount(0);
    expect(availability).toEqual([]);

    await page.locator('#booking-date').fill('2030-01-15');
    await expect(page.getByRole('button', { name: '12:00', exact: true })).toBeVisible();
    await expect(alert(page, u.checkTime)).toHaveCount(0);
  });

  test('BOOK-04 if the chosen day passes before the customer submits, nothing is sent and they are sent back to pick a time', async ({ page }) => {
    // 23:58 in Helsinki on 14 Jan; the customer books today and submits after midnight.
    await page.clock.install({ time: new Date('2030-01-14T21:58:00Z') });
    await catalogue(page);
    const writes = await bookings(page, [{ status: 201, json: created }]);
    await page.goto('/en/varaus/');
    await chooseTime(page, '2030-01-14');
    await fillDetails(page);
    await page.clock.fastForward('03:00');
    await confirm(page);

    await expect(alert(page, u.validation)).toBeVisible();
    await expect(page.locator('#booking-date')).toBeVisible();
    await expect(alert(page, u.checkTime)).toBeVisible();
    expect(writes).toEqual([]);
  });

  test('BOOK-05 a success reply without the management key is treated as unconfirmed and offers recovery of the same request', async ({ page }) => {
    await catalogue(page);
    const writes = await bookings(page, [{ status: 201, json: { bookingId: 'b1', bookingNumber: 'RSS-2030-000042' } }, { status: 201, json: created }]);
    await page.goto('/en/varaus/');
    await chooseTime(page);
    await fillDetails(page);
    await confirm(page);

    await expect(alert(page, u.uncertain)).toBeVisible();
    await expect(page.getByRole('heading', { name: d.doneTitle })).toHaveCount(0);
    await expect(page.getByRole('button', { name: d.confirm, exact: true })).toBeDisabled();
    await page.getByRole('button', { name: u.recover, exact: true }).click();
    await expect(page.getByRole('textbox', { name: d.managementKey })).toHaveValue(key);
    expect(writes).toHaveLength(2);
    expect(writes[1]).toEqual(writes[0]);
  });

  test('BOOK-06 after a refusal (time taken), booking again sends a new request, not a replay of the refused one', async ({ page }) => {
    const { availability } = await catalogue(page);
    const writes = await bookings(page, [{ status: 409, json: { detail: 'Slot conflict' } }, { status: 201, json: created }]);
    await page.goto('/en/varaus/');
    await chooseTime(page);
    await fillDetails(page);
    await confirm(page);
    await expect(alert(page, u.conflict)).toBeVisible();
    await expect.poll(() => availability.length).toBe(2);

    await page.getByRole('button', { name: '12:00', exact: true }).click();
    await confirm(page);
    await expect(page.getByRole('heading', { name: d.doneTitle })).toBeVisible();
    expect(writes).toHaveLength(2);
    expect(writes[1].idempotencyKey).not.toBe(writes[0].idempotencyKey);
    expect(writes[1].customerName).toBe('Test customer');
  });
});

const managed = (status: string, names: Record<string, string> = { serviceNameFi: 'Kotisiivous', serviceNameEn: 'Home cleaning' }) =>
  ({ bookingNumber: 'RSS-2030-000042', status, startLocalDate: '2030-01-15', startLocalTime: '12:00', priceGross: 62.75, durationMinutes: 120, ...names });

async function lookUp(page: Page, lang: 'en' | 'sv' = 'en') {
  const t = publicUx(lang);
  await page.locator('#manage-number').fill('RSS-2030-000042');
  await page.locator('#manage-key').fill(key);
  await page.getByRole('button', { name: t.lookup, exact: true }).click();
}

test.describe('managing a booking', () => {
  test('BOOK-07 each status reads plainly, and only open bookings can be cancelled', async ({ page }) => {
    let reply = managed('Confirmed');
    await page.route('**/api/v1/public/*/bookings/lookup', route => route.fulfill({ headers, json: reply }));
    await page.goto('/en/booking/');
    for (const [status, label, cancellable] of [['Confirmed', u.confirmed, true], ['New', u.pending, true], ['Completed', u.completed, false], ['Cancelled', u.cancelled, false]] as const) {
      reply = managed(status);
      await lookUp(page);
      await expect(page.getByText(`${u.status}: ${label}`, { exact: true })).toBeVisible();
      await expect(page.getByRole('button', { name: u.cancel, exact: true })).toHaveCount(cancellable ? 1 : 0);
    }
    await expect(page.getByText('Home cleaning', { exact: true })).toBeVisible();
    await expect(page.getByText(`${u.duration}: 120 ${u.minutes}`, { exact: true })).toBeVisible();
  });

  test('BOOK-08 the service name follows the page language and falls back to Finnish when it has no translation', async ({ page }) => {
    let reply = managed('New', { serviceNameFi: 'Kotisiivous', serviceNameEn: 'Home cleaning', serviceNameSv: 'Hemstädning' });
    await page.route('**/api/v1/public/*/bookings/lookup', route => route.fulfill({ headers, json: reply }));
    await page.goto('/sv/booking/');
    await lookUp(page, 'sv');
    const result = page.locator('section[aria-live="polite"]');
    await expect(result.getByText('Hemstädning', { exact: true })).toBeVisible();
    await expect(page.getByText(`${publicUx('sv').status}: ${publicUx('sv').pending}`, { exact: true })).toBeVisible();

    reply = managed('New', { serviceNameFi: 'Kotisiivous' });
    await page.goto('/en/booking/');
    await lookUp(page);
    await expect(result.getByText('Kotisiivous', { exact: true })).toBeVisible();
  });

  test('BOOK-09 a cancellation the server refuses says so, keeps the booking open and can be tried again', async ({ page }) => {
    await page.route('**/api/v1/public/*/bookings/lookup', route => route.fulfill({ headers, json: managed('Confirmed') }));
    let cancels = 0;
    await page.route('**/api/v1/public/*/bookings/*/cancel', route => {
      cancels++;
      return cancels === 1 ? route.fulfill({ headers, status: 404, json: {} }) : route.fulfill({ headers, status: 204 });
    });
    await page.goto('/en/booking/');
    await lookUp(page);
    await page.getByRole('button', { name: u.cancel, exact: true }).click();
    const confirmCancel = page.getByRole('button', { name: u.cancelConfirm, exact: true });
    await confirmCancel.click();
    await expect(alert(page, u.notFound)).toBeVisible();
    await expect(page.getByText(`${u.status}: ${u.confirmed}`, { exact: true })).toBeVisible();
    await expect(confirmCancel).toBeEnabled();

    await confirmCancel.click();
    await expect(page.getByText(u.cancelDone, { exact: true })).toBeVisible();
    await expect(page.getByText(`${u.status}: ${u.cancelled}`, { exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: u.cancel, exact: true })).toHaveCount(0);
    expect(cancels).toBe(2);
  });

  test('BOOK-10 changing the booking number or key hides the booking shown for the old one', async ({ page }) => {
    await page.route('**/api/v1/public/*/bookings/lookup', route => route.fulfill({ headers, json: managed('Confirmed') }));
    await page.goto('/en/booking/');
    await lookUp(page);
    await expect(page.getByRole('heading', { name: 'RSS-2030-000042' })).toBeVisible();
    await page.locator('#manage-number').fill('RSS-2030-000043');
    await expect(page.getByRole('heading', { name: 'RSS-2030-000042' })).toHaveCount(0);
    await expect(page.getByRole('button', { name: u.cancel, exact: true })).toHaveCount(0);

    await lookUp(page);
    await page.locator('#manage-key').fill(key + 'X');
    await expect(page.getByText('Home cleaning', { exact: true })).toHaveCount(0);
  });
});
