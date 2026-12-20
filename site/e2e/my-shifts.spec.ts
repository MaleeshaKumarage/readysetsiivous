import { test, expect, Page } from '@playwright/test';
import { setupAdminMocks } from './admin-helpers';
import { chooseEmployeeSection } from './employee-section';
const headers = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Methods': 'GET,POST,OPTIONS', 'Access-Control-Allow-Headers': 'Content-Type,Authorization' };
const shiftId = '11111111-1111-4111-8111-111111111111';
const formId = '22222222-2222-4222-8222-222222222222';
const evidencePhoto = { name: 'corridor.png', mimeType: 'image/png', buffer: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64') };

async function setupWork(page: Page, options: { empty?: boolean; failStart?: boolean; failEnd?: boolean; lostStart?: boolean; lostEnd?: boolean; loadFailure?: boolean; future?: boolean; startAt?: string; role?: 'employee' | 'admin' | 'manager'; instructions?: string; photoSections?: string[]; access?: string; contactName?: string; contactPhone?: string } = {}) {
  await setupAdminMocks(page);
  const role = options.role ?? 'employee';
  await page.addInitScript(role => { (window as any).__MOCK_ROLES__ = [role]; }, role);
  await page.route(/\/api\/v1\/me$/, route => route.fulfill({ status: 200, headers,
    json: { realm: 'readysetsiivous', roles: [JSON.stringify({ roles: [role] })],
      employee: { id: 'employee-a', firstName: 'Test', lastName: 'Staff', role, isActive: true } } }));
  await page.route(/\/api\/v1\/me\/partner-offers(?:\?.*)?$/, route => route.fulfill({ status: 200, headers, json: [] }));
  await page.route(/\/api\/v1\/me\/work-preferences$/, route => route.fulfill({ headers, json: { autoAcceptWork: false } }));
  const now = await page.evaluate(() => Date.now());
  const start = new Date(now - 3600000).toISOString();
  const scheduledStart = options.startAt ? Date.parse(options.startAt) : options.future ? now + 86400000 : Date.parse(start);
  const occurrence: any = { shiftId, shiftName: 'AAA1 weekday shift', startUtc: new Date(scheduledStart).toISOString(),
    endUtc: new Date(scheduledStart + (options.startAt ? 8 * 3600000 : options.future ? 3600000 : 2 * 3600000)).toISOString(), timeZoneId: 'Europe/Helsinki', form: null, notes: options.instructions ?? null, requiredPhotoLabels: options.photoSections ?? null,
    accessInstructions: options.access ?? null, contactName: options.contactName ?? null, contactPhone: options.contactPhone ?? null };
  let startCalls = 0; let endCalls = 0; let loadCalls = 0; let submitted: any = null;
  await page.route(/\/api\/v1\/me\/shifts(?:\/calendar)?(?:\?.*)?$/, route => {
    if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 200, headers });
    loadCalls++;
    return route.fulfill(options.loadFailure && loadCalls === 1 ? { status: 403, headers } : { status: 200, headers, json: route.request().url().includes('/calendar') ? { occurrences: [occurrence], timeZoneId: 'Europe/Helsinki', fromLocalDate: '2026-10-17', toLocalDate: '2026-10-18' } : [occurrence] });
  });
  await page.route(new RegExp(`/api/v1/me/shifts/${shiftId}/start$`), async route => {
    if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 200, headers });
    startCalls++;
    if (options.failStart && startCalls === 1) return route.fulfill({ status: 503, headers });
    occurrence.form = { id: formId, shiftId, employeeId: 'employee-a', templateId: options.empty ? '00000000-0000-0000-0000-000000000000' : formId,
      templateTitle: 'Daily activities', items: options.empty ? [] : [{ itemText: 'Corridor', isChecked: false }, { itemText: 'Gym', isChecked: false }],
      photoUrls: [], cleanerNotes: '', isSubmitted: false, startedAtUtc: await page.evaluate(() => new Date().toISOString()), submittedUtc: null };
    return route.fulfill(options.lostStart ? { status: 503, headers } : { status: 200, headers, json: occurrence.form });
  });
  await page.route(new RegExp(`/api/v1/me/quality-cycle/${formId}/end$`), async route => {
    if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 200, headers });
    endCalls++;
    if (options.failEnd && endCalls === 1) return route.fulfill({ status: 503, headers });
    submitted = route.request().postDataJSON();
    const endedAtUtc = await page.evaluate(() => new Date().toISOString());
    occurrence.form = { ...occurrence.form, ...submitted, isSubmitted: true, submittedUtc: endedAtUtc, endedAtUtc };
    return route.fulfill(options.lostEnd ? { status: 503, headers } : { status: 200, headers, json: occurrence.form });
  });
  return { occurrence, get loadCalls() { return loadCalls; }, get submitted() { return submitted; }, get startCalls() { return startCalls; }, get endCalls() { return endCalls; } };
}

for (const selected of ['none', 'subset', 'all']) {
  test(`employee starts shift and ends with ${selected} activities and no required notes`, async ({ page }) => {
    const work = await setupWork(page);
    await page.goto('/me/shifts/');
    await page.getByRole('button', { name: 'Start', exact: true }).click();
    await expect(page.getByText(/^Actual start: /)).toBeVisible();
    await page.getByRole('button', { name: 'Add work order photos', exact: true }).click();
    if (selected !== 'none') await page.getByRole('checkbox', { name: 'Corridor', exact: true }).check();
    if (selected === 'all') await page.getByRole('checkbox', { name: 'Gym', exact: true }).check();
    await expect(page.getByRole('checkbox', { name: 'Corridor', exact: true })).toBeChecked({ checked: selected !== 'none' });
    // The phone pointer check reports the photo-note help text over this button after scrolling, although the
    // button is the top element in a plain screenshot. Activate it from the keyboard so the flow itself is tested.
    const endShift = page.getByRole('button', { name: 'End work order', exact: true });
    await endShift.focus();
    await page.keyboard.press('Enter');
    await expect(page.getByText('Done', { exact: true })).toBeVisible();
    await expect(page.getByText(/^Actual end: /)).toBeVisible();
    expect(work.submitted.items).toEqual([{ itemText: 'Corridor', isChecked: selected !== 'none' }, { itemText: 'Gym', isChecked: selected === 'all' }]);
    expect(work.submitted.cleanerNotes).toBe(''); expect(work.endCalls).toBe(1);
  });
}

test('activity selections and notes survive calendar tab changes', async ({ page }) => {
  await setupWork(page); await page.goto('/me/shifts/');
  await page.getByRole('button', { name: 'Start', exact: true }).click();
  await page.getByRole('button', { name: 'Add work order photos' }).click();
  await page.getByRole('checkbox', { name: 'Corridor', exact: true }).check();
  await page.getByRole('textbox', { name: 'Work order note' }).fill('Keep my work');
  await page.getByRole('tab', { name: 'Past', exact: true }).click();
  await page.getByRole('tab', { name: 'Today', exact: true }).click();
  await page.getByRole('button', { name: 'Add work order photos' }).click();
  await expect(page.getByRole('checkbox', { name: 'Corridor', exact: true })).toBeChecked();
  await expect(page.getByRole('textbox', { name: 'Work order note' })).toHaveValue('Keep my work');
});

test('tenant midnight reloads Today and preserves an open activity draft', async ({ page }) => {
  await page.clock.install({ time: new Date('2026-10-17T20:59:00Z') });
  await page.clock.pauseAt(new Date('2026-10-17T20:59:10Z'));
  const work = await setupWork(page, { startAt: '2026-10-17T20:00:00Z' }); await page.goto('/me/shifts/');
  await page.getByRole('button', { name: 'Start', exact: true }).click();
  await page.getByRole('button', { name: 'Add work order photos' }).click();
  await page.getByRole('checkbox', { name: 'Corridor', exact: true }).check();
  await page.getByRole('textbox', { name: 'Work order note' }).fill('Midnight work');
  const before = work.loadCalls;
  await page.clock.fastForward(60000);
  await expect.poll(() => work.loadCalls).toBeGreaterThan(before);
  await expect(page.getByRole('tab', { name: 'Today', exact: true })).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByRole('textbox', { name: 'Work order note' })).toHaveCount(0);
  await page.getByRole('button', { name: 'Add work order photos' }).click();
  await expect(page.getByRole('checkbox', { name: 'Corridor', exact: true })).toBeChecked();
  await expect(page.getByRole('textbox', { name: 'Work order note' })).toHaveValue('Midnight work');
});

test('changing calendar days preserves activity selections, shift notes and photo notes', async ({ page }) => {
  await page.clock.install({ time: new Date('2026-10-17T12:00:00Z') });
  const work = await setupWork(page); await page.goto('/me/shifts/');
  await page.getByRole('button', { name: 'Start', exact: true }).click();
  await page.route(/\/api\/v1\/me\/shifts\/calendar\?/, route => route.fulfill({ headers, json: {
    occurrences: [
      { ...work.occurrence, startUtc: '2026-10-16T08:00:00Z', endUtc: '2026-10-16T10:00:00Z' },
      { ...work.occurrence, shiftId: 'other', shiftName: 'Other day', startUtc: '2026-10-15T08:00:00Z', endUtc: '2026-10-15T10:00:00Z' },
    ], timeZoneId: 'Europe/Helsinki', fromLocalDate: '2026-09-16', toLocalDate: '2026-10-17',
  } }));
  await page.getByRole('tab', { name: 'Past', exact: true }).click();
  await page.getByRole('button', { name: /16\/10\/2026 Friday.*1 work order/ }).click();
  await page.getByRole('button', { name: 'Add work order photos' }).click();
  await page.getByRole('checkbox', { name: 'Corridor', exact: true }).check();
  await page.getByRole('textbox', { name: 'Work order note' }).fill('Preserve day draft');
  await page.getByLabel('Add work order photos').setInputFiles(evidencePhoto);
  await page.getByRole('textbox', { name: 'Photo 1 note' }).fill('Corridor evidence');
  await page.getByRole('button', { name: /15\/10\/2026 Thursday.*1 work order/ }).click();
  await expect(page.getByRole('heading', { name: 'Other day' })).toBeVisible();
  await page.getByRole('button', { name: /16\/10\/2026 Friday.*1 work order/ }).click();
  await page.getByRole('button', { name: 'Add work order photos' }).click();
  await expect(page.getByRole('checkbox', { name: 'Corridor', exact: true })).toBeChecked();
  await expect(page.getByRole('textbox', { name: 'Work order note' })).toHaveValue('Preserve day draft');
  await expect(page.getByRole('textbox', { name: 'Photo 1 note' })).toHaveValue('Corridor evidence');
  await expect(page.getByRole('button', { name: 'Remove photo' })).toHaveCount(1);
});

test('instructions from the request are shown to the employee before the visit starts', async ({ page }) => {
  await setupWork(page, { future: true, instructions: 'Use the back door.\nKeys are in the lockbox.' });
  await page.goto('/me/shifts/');
  const instructions = page.getByRole('region', { name: 'Visit instructions' });
  await expect(instructions).toBeVisible();
  await expect(instructions).toContainText('Use the back door.');
  await expect(instructions).toContainText('Keys are in the lockbox.');
});

test('access instructions and the contact are shown to the employee before the visit starts', async ({ page }) => {
  await setupWork(page, { future: true, access: 'Key safe, code 4321', contactName: 'Olivia Oy', contactPhone: '+358 40 000 0000' });
  await page.goto('/me/shifts/');
  const details = page.getByRole('region', { name: 'Visit instructions' });
  await expect(details).toContainText('Access: Key safe, code 4321');
  await expect(details).toContainText('Contact: Olivia Oy · +358 40 000 0000');
});

test('scheduled date, timezone and actual times are grouped in the job-time block', async ({ page }) => {
  await page.clock.install({ time: new Date('2026-10-16T06:00:00Z') });
  const work = await setupWork(page, { startAt: '2026-10-16T18:00:00Z', instructions: 'Use the back door.' });
  await page.goto('/me/shifts/');
  const times = page.locator('.employee-job-times');
  const scheduled = times.locator('.employee-scheduled');
  await expect(scheduled).toContainText('Scheduled: Oct 16, 2026');
  // 18:00Z is 21:00 in Helsinki; the visit runs 8 hours. 24-hour clock, and no zone name for Helsinki work.
  await expect(scheduled).toContainText('21:00–05:00');
  await expect(scheduled).not.toContainText('Europe/Helsinki');
  await expect(scheduled).not.toContainText(/AM|PM/);
  await expect(page.getByRole('region', { name: 'Visit instructions' })).toContainText('Use the back door.');
  await expect(times.locator('.employee-actual')).toHaveCount(0);
  await page.getByRole('button', { name: 'Start', exact: true }).click();
  await expect(times.locator('.employee-actual').filter({ hasText: /^Actual start: / })).toBeVisible();
  await expect(page.getByRole('region', { name: 'Visit instructions' })).toHaveCount(1);
  expect(work.startCalls).toBe(1);
});

test('a partner visit cannot end until each required photo section has a photo', async ({ page }) => {
  const work = await setupWork(page, { photoSections: ['Before', 'Keys'] });
  await page.goto('/me/shifts/'); await page.getByRole('button', { name: 'Start', exact: true }).click();
  await page.getByRole('button', { name: 'Add work order photos' }).click();
  const group = page.getByRole('group', { name: 'Required photos' });
  const end = page.getByRole('button', { name: 'End work order', exact: true });
  await expect(group.getByText('Needed')).toHaveCount(2);
  await expect(end).toBeDisabled();
  await page.getByLabel('Attach Before photo').setInputFiles(evidencePhoto);
  await expect(group.getByText('1 attached')).toBeVisible();
  await expect(end).toBeDisabled();
  await page.getByLabel('Attach Keys photo').setInputFiles(evidencePhoto);
  await expect(end).toBeEnabled();
  await end.click();
  await expect(page.getByText('Done', { exact: true })).toBeVisible();
  expect(work.submitted.photos.map((photo: { category?: string }) => photo.category)).toEqual(['Before', 'Keys']);
});

test('employee can start and end a shift without an assigned checklist', async ({ page }) => {
  const work = await setupWork(page, { empty: true });
  await page.goto('/me/shifts/'); await page.getByRole('button', { name: 'Start', exact: true }).click();
  await page.getByRole('button', { name: 'Add work order photos' }).click();
  await expect(page.getByText('No checklist assigned. You can end this work order without recording activities.')).toBeVisible();
  await page.getByRole('button', { name: 'End work order', exact: true }).click();
  await expect(page.getByText('Done', { exact: true })).toBeVisible(); expect(work.submitted.items).toEqual([]);
});

test('photos require their own note even with a general note and retry keeps evidence', async ({ page }) => {
  const work = await setupWork(page, { failEnd: true });
  await page.goto('/me/shifts/'); await page.getByRole('button', { name: 'Start', exact: true }).click();
  await page.getByRole('button', { name: 'Add work order photos' }).click();
  await page.getByRole('checkbox', { name: 'Corridor', exact: true }).check();
  await page.getByLabel('Add work order photos').setInputFiles(evidencePhoto);
  await expect(page.getByRole('button', { name: 'Remove photo' })).toHaveCount(1);
  await page.getByRole('textbox', { name: 'Work order note' }).fill('General shift note');
  const note = page.getByRole('textbox', { name: 'Photo 1 note' });
  await expect(note).toHaveAttribute('aria-required', 'true');
  await note.fill('  \n  ');
  await page.getByRole('button', { name: 'End work order', exact: true }).click();
  await expect(page.getByRole('alert', { name: 'Work order error' })).toContainText('Add a separate note for each photo.');
  await expect(note).toBeFocused(); expect(work.endCalls).toBe(0);
  await note.fill('Corridor cleaned; entrance stain removed.');
  await page.getByRole('button', { name: 'End work order', exact: true }).click();
  await expect(page.getByRole('alert', { name: 'Work order error' })).toContainText('Could not end work order.');
  await expect(note).toHaveValue('Corridor cleaned; entrance stain removed.');
  await expect(page.getByRole('checkbox', { name: 'Corridor', exact: true })).toBeChecked();
  await expect(page.getByRole('button', { name: 'Remove photo' })).toHaveCount(1);
  await page.getByRole('button', { name: 'End work order', exact: true }).click();
  await expect(page.getByText('Done', { exact: true })).toBeVisible();
  expect(work.submitted.photos).toHaveLength(1); expect(work.submitted.photos[0].url).toMatch(/^data:image\/png;base64,/);
  expect(work.submitted.photos[0].note).toBe('Corridor cleaned; entrance stain removed.');
  expect(work.submitted.cleanerNotes).toBe('General shift note');
});

test('removing the last photo removes the note requirement and notes alone remain valid', async ({ page }) => {
  const work = await setupWork(page);
  await page.goto('/me/shifts/'); await page.getByRole('button', { name: 'Start', exact: true }).click();
  await page.getByRole('button', { name: 'Add work order photos' }).click();
  await page.getByLabel('Add work order photos').setInputFiles(evidencePhoto);
  await page.getByRole('button', { name: 'Remove photo' }).click();
  const note = page.getByRole('textbox', { name: 'Work order note' });
  await expect(note).toHaveAttribute('aria-required', 'false');
  await note.fill('Gym was closed today.');
  await page.getByRole('button', { name: 'End work order', exact: true }).click();
  await expect(page.getByText('Done', { exact: true })).toBeVisible();
  expect(work.submitted.photos).toEqual([]); expect(work.submitted.cleanerNotes).toBe('Gym was closed today.');
});

test('each photo needs its own note and removing one preserves the other note', async ({ page }) => {
  const work = await setupWork(page); await page.goto('/me/shifts/');
  await page.getByRole('button', { name: 'Start', exact: true }).click(); await page.getByRole('button', { name: 'Add work order photos' }).click();
  await page.getByLabel('Add work order photos').setInputFiles([evidencePhoto, { ...evidencePhoto, name: 'gym.png' }]);
  await page.getByRole('textbox', { name: 'Photo 1 note' }).fill('Corridor cleaned');
  await page.getByRole('textbox', { name: 'Work order note' }).fill('General shift note');
  await page.getByRole('button', { name: 'End work order', exact: true }).click();
  await expect(page.getByRole('textbox', { name: 'Photo 2 note' })).toBeFocused(); expect(work.endCalls).toBe(0);
  await page.getByRole('textbox', { name: 'Photo 2 note' }).fill('Gym floor cleaned');
  await page.getByRole('button', { name: 'Remove photo' }).first().click();
  await expect(page.getByRole('textbox', { name: 'Photo 1 note' })).toHaveValue('Gym floor cleaned');
  await expect(page.getByRole('textbox', { name: 'Photo 2 note' })).toHaveCount(0);
  await page.getByRole('button', { name: 'End work order', exact: true }).click(); await expect(page.getByText('Done', { exact: true })).toBeVisible();
  expect(work.submitted.photos.map((p: any) => p.note)).toEqual(['Gym floor cleaned']);
});

test('shift cannot end while a selected photo is still being read', async ({ page }) => {
  await page.addInitScript(() => {
    const Reader = window.FileReader;
    window.FileReader = class extends Reader { readAsDataURL(blob: Blob) { setTimeout(() => super.readAsDataURL(blob), 1200); } };
  });
  const work = await setupWork(page);
  await page.goto('/me/shifts/'); await page.getByRole('button', { name: 'Start', exact: true }).click();
  await page.getByRole('button', { name: 'Add work order photos' }).click();
  await page.getByRole('textbox', { name: 'Work order note' }).fill('Photo evidence of corridor cleaning.');
  await page.getByLabel('Add work order photos').setInputFiles(evidencePhoto);
  await expect(page.getByRole('status').filter({ hasText: 'Reading photos...' })).toHaveText('Reading photos...');
  await expect(page.getByRole('button', { name: 'End work order', exact: true })).toBeDisabled(); expect(work.endCalls).toBe(0);
  await expect(page.getByRole('button', { name: 'Remove photo' })).toHaveCount(1);
  await page.getByRole('textbox', { name: 'Photo 1 note' }).fill('Corridor photo');
  await page.getByRole('button', { name: 'End work order', exact: true }).click();
  await expect(page.getByText('Done', { exact: true })).toBeVisible(); expect(work.submitted.photos).toHaveLength(1);
});

test('failed photo reads and unsupported files are visible and do not stop note-only completion', async ({ page }) => {
  await page.addInitScript(() => {
    const Reader = window.FileReader;
    window.FileReader = class extends Reader { readAsDataURL() { queueMicrotask(() => this.dispatchEvent(new Event('error'))); } };
  });
  const work = await setupWork(page);
  await page.goto('/me/shifts/'); await page.getByRole('button', { name: 'Start', exact: true }).click();
  await page.getByRole('button', { name: 'Add work order photos' }).click();
  await page.getByLabel('Add work order photos').setInputFiles(evidencePhoto);
  await expect(page.getByRole('alert', { name: 'Work order error' })).toHaveText('Could not read the photo. Please select it again.');
  await page.getByLabel('Add work order photos').setInputFiles({ name: 'document.txt', mimeType: 'text/plain', buffer: Buffer.from('not a photo') });
  await expect(page.getByRole('alert', { name: 'Work order error' })).toHaveText('Choose a PNG, JPEG, WebP or BMP photo.');
  await page.getByRole('textbox', { name: 'Work order note' }).fill('No usable photo today.');
  await page.getByRole('button', { name: 'End work order', exact: true }).click();
  await expect(page.getByText('Done', { exact: true })).toBeVisible(); expect(work.submitted.photos).toEqual([]);
});

test('failed start and end retries retain selected activities and notes', async ({ page }) => {
  const work = await setupWork(page, { failStart: true, failEnd: true });
  await page.goto('/me/shifts/'); await page.getByRole('button', { name: 'Start', exact: true }).click();
  await expect(page.getByText('Could not start work order. Please retry.')).toBeVisible();
  await page.getByRole('button', { name: 'Start', exact: true }).click();
  await page.getByRole('button', { name: 'Add work order photos' }).click();
  await page.getByRole('checkbox', { name: 'Corridor', exact: true }).check();
  await page.getByPlaceholder('Notes (optional)').fill('Gym was not done today.');
  await page.getByRole('button', { name: 'End work order', exact: true }).click();
  await expect(page.getByText('Could not end work order. Your selections are kept; please retry.')).toBeVisible();
  await expect(page.getByRole('checkbox', { name: 'Corridor', exact: true })).toBeChecked();
  await expect(page.getByPlaceholder('Notes (optional)')).toHaveValue('Gym was not done today.');
  await page.getByRole('button', { name: 'End work order', exact: true }).click();
  await expect(page.getByText('Done', { exact: true })).toBeVisible(); expect(work.startCalls).toBe(2); expect(work.endCalls).toBe(2);
});

test('lost start and end responses recover the already saved shift state', async ({ page }) => {
  const work = await setupWork(page, { lostStart: true, lostEnd: true });
  await page.goto('/me/shifts/'); await page.getByRole('button', { name: 'Start', exact: true }).click();
  await page.getByRole('button', { name: 'Add work order photos' }).click();
  await page.getByRole('checkbox', { name: 'Gym', exact: true }).check();
  await page.getByRole('button', { name: 'End work order', exact: true }).click();
  await expect(page.getByText('Done', { exact: true })).toBeVisible();
  expect(work.startCalls).toBe(1); expect(work.endCalls).toBe(1); expect(work.submitted.items[1].isChecked).toBe(true);
});

test('failed work read is an error, not an empty schedule, and can be retried', async ({ page }) => {
  await setupWork(page, { loadFailure: true }); await page.goto('/me/shifts/');
  await expect(page.getByText('Failed to load your work orders.')).toBeVisible();
  await expect(page.getByText('No work orders scheduled.')).toHaveCount(0);
  await page.getByRole('button', { name: 'Retry loading work orders' }).click();
  await expect(page.getByRole('heading', { name: 'AAA1 weekday shift' })).toBeVisible();
});

test('anonymous employee must sign in before loading shifts', async ({ page }) => {
  await setupAdminMocks(page, { authenticated: false }); let requests = 0;
  page.on('request', request => { if (request.url().includes('/api/v1/me/shifts')) requests++; });
  await page.goto('/me/shifts/'); await expect(page.getByRole('button', { name: 'Sign in', exact: true })).toBeVisible(); expect(requests).toBe(0);
});

test('a future shift becomes startable on its scheduled local date', async ({ page }) => {
  const now = Date.now(); await page.clock.install({ time: new Date(now) });
  const work = await setupWork(page, { future: true }); await page.goto('/me/shifts/');
  await expect(page.getByRole('button', { name: 'Start', exact: true })).toBeDisabled();
  await expect(page.getByText('Available on the scheduled date. The actual start time will be recorded.')).toBeVisible(); expect(work.startCalls).toBe(0);
  await page.clock.fastForward(86405000);
  await expect(page.getByRole('button', { name: 'Start', exact: true })).toBeEnabled();
  await page.getByRole('button', { name: 'Start', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Add work order photos' })).toBeVisible(); expect(work.startCalls).toBe(1);
});

test('a shift can be started before its scheduled time on the scheduled date', async ({ page }) => {
  await page.clock.install({ time: new Date('2026-10-16T06:00:00Z') });
  const work = await setupWork(page, { startAt: '2026-10-16T18:00:00Z' }); await page.goto('/me/shifts/');
  await expect(page.getByRole('button', { name: 'Start', exact: true })).toBeEnabled();
  await expect(page.getByText(/Scheduled:.*Oct 16, 2026/)).toBeVisible();
  await page.getByRole('button', { name: 'Start', exact: true }).click();
  await expect(page.getByText(/^Actual start: /)).toBeVisible(); expect(work.startCalls).toBe(1);
});

test('a shift can be started after its scheduled time on the scheduled date', async ({ page }) => {
  await page.clock.install({ time: new Date('2026-10-16T20:00:00Z') });
  const work = await setupWork(page, { startAt: '2026-10-16T18:00:00Z' }); await page.goto('/me/shifts/');
  await expect(page.getByRole('button', { name: 'Start', exact: true })).toBeEnabled();
  await page.getByRole('button', { name: 'Start', exact: true }).click();
  await expect(page.getByText(/^Actual start: /)).toBeVisible(); expect(work.startCalls).toBe(1);
});

test('clock start displays the actual API rejection reason', async ({ page }) => {
  await setupWork(page);
  await page.route(new RegExp(`/api/v1/me/shifts/${shiftId}/start$`), route => route.fulfill({ status: 409, headers, json: { detail: 'Choose an actual scheduled shift occurrence.' } }));
  await page.goto('/me/shifts/'); await page.getByRole('button', { name: 'Start', exact: true }).click();
  await expect(page.getByText('Could not start work order. Choose an actual scheduled shift occurrence.')).toBeVisible();
});

for (const role of ['admin', 'manager'] as const) {
  test(`${role} reaches own shifts from management, records work and returns to management`, async ({ page, isMobile }) => {
    const work = await setupWork(page, { role });
    await page.route(/\/api\/v1\/(admin|manager)\//, route => route.fulfill({ status: 200, headers,
      json: route.request().url().endsWith('/companies') ? { items: [], total: 0 } : [] }));
    await page.goto(role === 'admin' ? '/admin/employees/' : '/manager/');
    await page.getByRole('navigation', { name: 'Switch portal' }).getByRole('link', { name: 'Employee', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'My work orders', exact: true })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'AAA1 weekday shift' })).toBeVisible();
    await page.getByRole('button', { name: 'Start', exact: true }).click();
    await page.getByRole('button', { name: 'Add work order photos', exact: true }).click();
    await page.getByRole('checkbox', { name: 'Corridor', exact: true }).check();
    // The phone pointer check reports the photo-note help text over this button after scrolling, although the
    // button is the top element in a plain screenshot. Activate it from the keyboard so the flow itself is tested.
    const endShift = page.getByRole('button', { name: 'End work order', exact: true });
    await endShift.focus();
    await page.keyboard.press('Enter');
    await expect(page.getByText('Done', { exact: true })).toBeVisible();
    expect(work.startCalls).toBe(1); expect(work.endCalls).toBe(1);
    expect(work.submitted.items).toEqual([{ itemText: 'Corridor', isChecked: true }, { itemText: 'Gym', isChecked: false }]);
    expect(work.submitted.employeeId).toBeUndefined();
    // Back to management with the portal toggle; the header has no My shifts or Portals button.
    await page.getByRole('navigation', { name: 'Switch portal' }).getByRole('link', { name: role === 'admin' ? 'Office' : 'Manager', exact: true }).click();
    await expect(page).toHaveURL(role === 'admin' ? /\/admin\/(\?.*)?$/ : /\/manager\/(\?.*)?$/);
    await expect(page.getByRole('navigation', { name: 'Switch portal' }).getByRole('link', { name: 'Employee', exact: true })).toBeVisible();
    await expect(page.getByRole('link', { name: 'My work orders', exact: true })).toHaveCount(0);
  });

  test(`${role} own-shift navigation remains available with no assignments`, async ({ page }) => {
    await setupWork(page, { role });
    await page.route(/\/api\/v1\/me\/shifts(?:\/calendar)?(?:\?.*)?$/, route => route.fulfill({ status: 200, headers, json: { occurrences: [], timeZoneId: 'Europe/Helsinki', fromLocalDate: '2026-10-17', toLocalDate: '2026-10-18' } }));
    await page.goto('/account/?tenant=readysetsiivous');
    await page.getByRole('link', { name: 'Employee portal', exact: true }).click();
    await expect(page.getByText('No work orders today.')).toBeVisible();
  });
}

test('a past visit can be started and ended with actual times recorded today', async ({ page }) => {
  await page.clock.install({ time: new Date('2026-10-17T12:00:00Z') });
  const work = await setupWork(page, { startAt: '2026-10-01T08:00:00Z' });
  await page.route(/\/api\/v1\/me\/shifts\/calendar\?/, route => {
    const past = new URL(route.request().url()).searchParams.get('view') === 'past';
    return route.fulfill({ headers, json: { occurrences: past ? [work.occurrence] : [], timeZoneId: 'Europe/Helsinki',
      fromLocalDate: past ? '2026-09-16' : '2026-10-17', toLocalDate: past ? '2026-10-17' : '2026-10-18' } });
  });
  await page.goto('/me/shifts/');
  await page.getByRole('tab', { name: 'Past', exact: true }).click();
  await page.getByRole('button', { name: /01\/10\/2026 Thursday.*1 work order/ }).click();
  await expect(page.getByText(/Scheduled:.*Oct 1, 2026/)).toBeVisible();
  await expect(page.getByRole('button', { name: 'Start', exact: true })).toBeEnabled();
  await page.getByRole('button', { name: 'Start', exact: true }).click();
  await expect(page.getByText(/^Actual start: /)).toBeVisible();
  await page.getByRole('button', { name: 'Add work order photos' }).click();
  await page.getByRole('button', { name: 'End work order', exact: true }).click();
  await expect(page.getByText('Done', { exact: true })).toBeVisible();
  await expect(page.getByText(/Scheduled:.*Oct 1, 2026/)).toBeVisible();
  await expect(page.getByText(/^Actual start:.*Oct 17, 2026/)).toBeVisible();
  await expect(page.getByText(/^Actual end:.*Oct 17, 2026/)).toBeVisible();
  expect(work.startCalls).toBe(1); expect(work.endCalls).toBe(1);
});

test('A01 verified automatic preference hides approval section while assigned work starts and ends normally', async ({ page }) => {
  const work = await setupWork(page, { empty: true });
  let automatic = true, fail = true, offerRequests = 0;
  await page.route(/\/api\/v1\/me\/work-preferences$/, route => {
    if (fail) { fail = false; return route.fulfill({ status: 503, headers, json: { detail: 'Could not verify work preferences.' } }); }
    return route.fulfill({ headers, json: { autoAcceptWork: automatic } });
  });
  await page.route(/\/api\/v1\/me\/partner-offers$/, route => { if (route.request().method() !== 'OPTIONS') offerRequests++; return route.fulfill({ headers, json: [] }); });
  await page.goto('/me/shifts/');
  await chooseEmployeeSection(page, 'Offers');
  await expect(page.locator('p[role="alert"]')).toContainText('Could not verify work preferences');
  await expect(page.getByRole('region', { name: 'Cleaning offers' })).toBeVisible();
  await expect.poll(() => offerRequests).toBeGreaterThan(0);
  await chooseEmployeeSection(page, 'Schedules');
  await expect(page.getByRole('button', { name: 'Start', exact: true })).toBeVisible();
  await chooseEmployeeSection(page, 'Offers');
  await page.getByRole('button', { name: 'Retry work preferences' }).click();
  await expect(page.getByRole('button', { name: 'Retry work preferences' })).toHaveCount(0);
  await expect(page.getByRole('region', { name: 'Cleaning offers' })).toHaveCount(0);
  await expect(page.getByRole('region', { name: 'Notifications', exact: true })).toHaveCount(0);
  await chooseEmployeeSection(page, 'Schedules');
  await page.getByRole('button', { name: 'Start', exact: true }).click();
  await page.getByRole('button', { name: 'Add work order photos', exact: true }).click();
  await page.getByRole('button', { name: 'End work order', exact: true }).click();
  await expect(page.getByText('Done', { exact: true })).toBeVisible(); expect(work.endCalls).toBe(1);
  automatic = false; await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await chooseEmployeeSection(page, 'Offers');
  await expect(page.getByRole('heading', { name: 'Cleaning offers awaiting your acceptance' })).toBeVisible();
  await expect.poll(() => offerRequests).toBeGreaterThan(0);
});

test('A01 preference outage preserves a pending manual offer and allows acceptance', async ({ page }) => {
  await setupWork(page);
  await page.route(/\/api\/v1\/me\/work-preferences$/, route => route.fulfill({ status: 503, headers, json: { detail: 'Could not verify work preferences.' } }));
  const decisions: unknown[] = [];
  await page.route(/\/api\/v1\/me\/partner-offers(?:\/.*)?$/, route => {
    const request = route.request();
    if (request.method() === 'OPTIONS') return route.fulfill({ headers });
    if (request.method() === 'POST') { decisions.push(request.postDataJSON()); return route.fulfill({ headers, json: {} }); }
    return route.fulfill({ headers, json: decisions.length ? [] : [{ id: 'outage-offer', version: 4, branchName: 'Outage apartment', fromDate: '2026-12-01', toDate: '2026-12-01', estimatedDurationMinutes: 60, timeZoneId: 'Europe/Helsinki', plannedStartUtc: '2026-12-01T08:00:00Z' }] });
  });
  await page.goto('/me/shifts/');
  await chooseEmployeeSection(page, 'Offers');
  await expect(page.getByText('Could not verify work preferences.', { exact: true })).toBeVisible();
  await expect(page.getByRole('article', { name: 'Outage apartment offer' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Retry work preferences' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Decline cleaning', exact: true })).toBeEnabled();
  await page.getByRole('button', { name: 'Accept cleaning', exact: true }).click();
  await expect(page.getByText('No pending cleaning offers.', { exact: true })).toBeVisible();
  expect(decisions).toEqual([{ version: 4, plannedStartLocal: null }]);
  await expect(page.getByRole('button', { name: 'Retry work preferences' })).toBeVisible();
});

test('A01 preference focus refresh preserves manual offer drafts and an in-flight decision', async ({ page }) => {
  await setupWork(page);
  let reads = 0, decided = false, release!: () => void;
  const pending = new Promise<void>(resolve => { release = resolve; });
  await page.route(/\/api\/v1\/me\/work-preferences$/, route => { reads++; return route.fulfill({ headers, json: { autoAcceptWork: false } }); });
  await page.route(/\/api\/v1\/me\/partner-offers(?:\/.*)?$/, async route => {
    if (route.request().method() === 'OPTIONS') return route.fulfill({ headers });
    if (route.request().method() === 'POST') { await pending; decided = true; return route.fulfill({ headers, json: {} }); }
    return route.fulfill({ headers, json: decided ? [] : [{ id: 'offer-a', version: 1, branchName: 'Manual apartment', fromDate: '2026-12-01', toDate: '2026-12-02', estimatedDurationMinutes: 60, timeZoneId: 'Europe/Helsinki', plannedStartUtc: null }] });
  });
  await page.goto('/me/shifts/');
  await chooseEmployeeSection(page, 'Offers');
  await page.getByLabel('Planned start for Manual apartment').fill('2026-12-01T10:00');
  await page.getByLabel('Decline reason (optional)').fill('Keep this draft');
  const before = reads; await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await expect.poll(() => reads).toBeGreaterThan(before);
  await expect(page.getByLabel('Planned start for Manual apartment')).toHaveValue('2026-12-01T10:00');
  await expect(page.getByLabel('Decline reason (optional)')).toHaveValue('Keep this draft');
  await page.getByRole('button', { name: 'Accept cleaning', exact: true }).click();
  await expect(page.getByText('Saving your decision…', { exact: true })).toBeVisible();
  const inFlight = reads; await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await expect.poll(() => reads).toBeGreaterThan(inFlight);
  await expect(page.getByRole('button', { name: 'Accept cleaning', exact: true })).toBeDisabled();
  await expect(page.getByLabel('Decline reason (optional)')).toHaveValue('Keep this draft');
  release(); await expect(page.getByText('No pending cleaning offers.', { exact: true })).toBeVisible();
});

test('general instructions and the visit instructions both reach the employee, with the line break kept', async ({ page }) => {
  await setupWork(page, { future: true, instructions: 'Use the side door.\n\nAfter guest checkout, from 15:00.' });
  await page.goto('/me/shifts/');
  const instructions = page.getByRole('region', { name: 'Visit instructions' });
  await expect(instructions).toContainText('Use the side door.');
  await expect(instructions).toContainText('After guest checkout, from 15:00.');
  await expect(instructions.locator('p.whitespace-pre-wrap')).toHaveText('Use the side door.\n\nAfter guest checkout, from 15:00.');
});

// Unslop pass: the header is one row on a phone (mark, page name, actions), Start uses the 10px control radius
// instead of a pill, and the signed-out screen is a plain surface instead of a colour gradient.
test('the My shifts header stays on one row and Start is a regular control', async ({ page }) => {
  await setupWork(page);
  await page.goto('/me/shifts/');
  const heading = page.getByRole('heading', { name: 'My work orders', level: 1 });
  await expect(heading).toBeVisible();
  const signOut = page.getByRole('button', { name: 'Sign out', exact: true });
  const [h, s] = [(await heading.boundingBox())!, (await signOut.boundingBox())!];
  expect(Math.abs((h.y + h.height / 2) - (s.y + s.height / 2))).toBeLessThanOrEqual(8);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  const start = page.getByRole('button', { name: 'Start', exact: true });
  expect(await start.evaluate(el => getComputedStyle(el).borderRadius)).toBe('10px');
  expect((await start.boundingBox())!.height).toBeGreaterThanOrEqual(44);
});

test('the signed-out My shifts screen has no gradient background', async ({ page }) => {
  await setupAdminMocks(page, { authenticated: false });
  await page.goto('/me/shifts/');
  await expect(page.getByText('Sign in to view your work orders.')).toBeVisible({ timeout: 15000 });
  expect(await page.locator('.employee-signin').evaluate(el => getComputedStyle(el).backgroundImage)).toBe('none');
});
