import { test, expect } from '@playwright/test';
import { setupScheduler, column, panel, DAY, PAST } from './scheduler-fixture';

// The Scheduler joins the employee schedule and the shift calendar, laid out as docs/design/office-portal/Scheduler.dc.html.

test('the page matches the design: header, controls, columns, visit cards and footer note', async ({ page, isMobile }) => {
  await setupScheduler(page);
  // Phones cannot drag visits, so their help says to tap instead.
  await expect(page.getByText(isMobile
    ? /^Day view, Tue 15 Jan\. Assigned visits only; unassigned work is in the Work queue\. Tap a visit for its details and work times/
    : /^Day view, Tue 15 Jan\. Assigned visits only; unassigned work is in the Work queue\. Drag a visit to change its time or assignee\./)).toBeVisible();
  await expect(page.getByRole('link', { name: 'Work queue', exact: true }).last()).toHaveAttribute('href', '/admin/work-queue/');
  for (const name of ['Previous', 'Today', 'Next']) await expect(page.getByRole('button', { name, exact: true })).toBeVisible();
  await expect(page.getByRole('combobox', { name: 'Employees' })).toHaveValue('all');
  await expect(page.getByRole('group', { name: 'View' }).getByRole('button', { name: 'Day' })).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByLabel('Show 24 h')).not.toBeChecked();
  await expect(page.getByLabel('Show weekends')).toHaveCount(0);
  // No date picker, no refresh, no review filter: the design removed them.
  await expect(page.getByRole('button', { name: /Refresh/ })).toHaveCount(0);
  await expect(page.getByLabel(/^Date/)).toHaveCount(0);
  await expect(page.getByText(/need review/i)).toHaveCount(0);

  const grid = page.getByRole('region', { name: 'Schedule grid' });
  await expect(grid.getByText('08:00–16:00 · 1 visit')).toBeVisible();
  await expect(grid.getByText('07:00–15:00 · 2 visits')).toBeVisible();
  await expect(grid.getByText('No hours set · 2 visits')).toBeVisible();
  await expect(column(page, 'Anna Korhonen').getByRole('button', { name: 'Espoo, weekly clean, 09:00–12:00, In progress, needs review' })).toBeVisible();
  await expect(column(page, 'Ville Rantanen').getByRole('button', { name: 'Hietaniemi office, 10:00–14:00, Scheduled, overlaps another visit' })).toHaveClass(/blk-over/);
  await expect(column(page, 'Minna Salo').getByRole('button', { name: 'Espoo, weekly clean, 07:30–09:30, Needs action, needs review' }).getByText('Needs review')).toBeVisible();
  // A cancelled visit stays on its assignee's column, struck through.
  await expect(column(page, 'Minna Salo').getByRole('button', { name: 'Helsinki showroom, 15:00–16:00, Cancelled' })).toHaveClass(/blk-cancelled/);
  // A short card still shows its title first.
  await expect(column(page, 'Minna Salo').getByRole('button', { name: /^Helsinki showroom/ }).getByText('Helsinki showroom')).toBeVisible();
  expect(await column(page, 'Minna Salo').getByRole('button', { name: /^Helsinki showroom/ }).locator('strong').evaluate(el => el.getBoundingClientRect().height)).toBeGreaterThan(10);
  await expect(page.getByText('Visits in progress, done or cancelled cannot be moved. Gold outline: overlaps another visit for the same assignee.')).toBeVisible();
});

test('clicking a visit opens the side panel with its details; Escape and × close it', async ({ page }) => {
  await setupScheduler(page);
  await column(page, 'Ville Rantanen').getByRole('button', { name: /^Hietaniemi office/ }).click();
  const details = panel(page);
  await expect(details.getByRole('heading', { name: 'Hietaniemi office' })).toBeVisible();
  await expect(details.getByText('Hietaniemi · Hietaniemi office Oy')).toBeVisible();
  for (const chip of ['Scheduled', 'Overlap']) await expect(details.getByText(chip, { exact: true })).toBeVisible();
  for (const [term, value] of [['Visit', 'Tue 15 Jan, 10:00–14:00'], ['Number', 'Visit 1'], ['Assignee', 'Ville Rantanen'], ['Duration', '4 h'], ['Actual', 'Not recorded'], ['Checklist', '0 of 9 done'], ['Notes', 'No notes']] as const) {
    await expect(details.getByRole('definition').filter({ hasText: value }).first()).toBeVisible();
    await expect(details.getByRole('term').filter({ hasText: term }).first()).toBeVisible();
  }
  await expect(details.getByText('This visit overlaps another visit by the same assignee. Move or reassign one of them.')).toBeVisible();
  // Today's visit that has not ended yet: work times and photos wait until its scheduled end has passed.
  await expect(details.getByRole('button', { name: 'Record start and end' })).toBeDisabled();
  await expect(details.getByRole('button', { name: 'Add photos' })).toBeDisabled();
  await expect(details.getByText("Start and end times and photos can be added once the visit's scheduled end has passed, if the assignee did not record them.")).toBeVisible();
  // No move or reassign controls in the panel: that is done by dragging.
  await expect(details.getByRole('button', { name: /15 min/ })).toHaveCount(0);
  await expect(details.getByLabel(/Move to/)).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(details).toHaveCount(0);
  await column(page, 'Minna Salo').getByRole('button', { name: /^Espoo, weekly clean/ }).click();
  await expect(details.getByText('Missing completion', { exact: true })).toBeVisible();
  await expect(details.getByText('No start or end recorded')).toBeVisible();
  await expect(details.getByText('Not started. Call the assignee.')).toBeVisible();
  await details.getByRole('button', { name: 'Close visit details' }).click();
  await expect(details).toHaveCount(0);
});

test('a locked visit says why it cannot be moved', async ({ page }) => {
  await setupScheduler(page);
  await column(page, 'Minna Salo').getByRole('button', { name: /^Helsinki showroom/ }).click();
  await expect(panel(page).getByText('Status: Cancelled. It cannot be moved or reassigned now.')).toBeVisible();
  await expect(panel(page).getByText('Cancelled visits have no work times or photos.')).toBeVisible();
  await panel(page).getByRole('button', { name: 'Close visit details' }).click();
  await column(page, 'Anna Korhonen').getByRole('button', { name: /^Espoo, weekly clean/ }).click();
  await expect(panel(page).getByText('Status: In progress. It cannot be moved or reassigned now.')).toBeVisible();
  await expect(panel(page).getByText('09:02 – Not ended')).toBeVisible();
});

test('Previous, Today and Next move by a day and load the calendar for the shown day', async ({ page }) => {
  const state = await setupScheduler(page);
  await expect.poll(() => state.calendarCalls).toContain(DAY);
  await page.getByRole('button', { name: 'Previous', exact: true }).click();
  await expect(page.getByText(/^Day view, Mon 14 Jan\./)).toBeVisible();
  await expect.poll(() => state.calendarCalls.at(-1)).toBe(PAST);
  await page.getByRole('button', { name: 'Next', exact: true }).click();
  await page.getByRole('button', { name: 'Next', exact: true }).click();
  await expect(page.getByText(/^Day view, Wed 16 Jan\./)).toBeVisible();
  await page.getByRole('button', { name: 'Today', exact: true }).click();
  const today = new Date().toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' });
  await expect(page.getByText(new RegExp(`^Day view, ${today}\\.`))).toBeVisible();
});

test('the Employees dropdown shows one employee or everyone', async ({ page }) => {
  await setupScheduler(page);
  await page.getByRole('combobox', { name: 'Employees' }).selectOption({ label: 'Ville Rantanen' });
  await expect(column(page, 'Ville Rantanen')).toBeVisible();
  await expect(column(page, 'Anna Korhonen')).toHaveCount(0);
  await page.getByRole('combobox', { name: 'Employees' }).selectOption('all');
  await expect(column(page, 'Anna Korhonen')).toBeVisible();
});

test('Week view shows one employee Monday to Friday, with weekends and 24 h on request', async ({ page }) => {
  await setupScheduler(page);
  await page.getByRole('group', { name: 'View' }).getByRole('button', { name: 'Week' }).click();
  await expect(page.getByText(/^Week of 14 January for Anna Korhonen\./)).toBeVisible();
  await expect(page.getByRole('combobox', { name: 'Employee', exact: true })).toHaveValue('anna');
  await expect(column(page, 'Anna Korhonen', PAST).getByRole('button', { name: /^Kallio, Lindqvist flat, 08:00–11:00, Done/ })).toBeVisible();
  await expect(page.getByRole('group', { name: /^Anna Korhonen, 2030-01-1[89]$/ })).toHaveCount(1);
  await expect(page.getByRole('group', { name: 'Anna Korhonen, 2030-01-20' })).toHaveCount(0);
  await page.getByLabel('Show weekends').check();
  await expect(page.getByRole('group', { name: 'Anna Korhonen, 2030-01-20' })).toBeVisible();
  await page.getByRole('combobox', { name: 'Employee', exact: true }).selectOption({ label: 'Ville Rantanen' });
  await expect(column(page, 'Ville Rantanen').getByRole('button', { name: /^Hietaniemi office/ })).toBeVisible();
  await page.getByLabel('Show 24 h').check();
  await expect(page.getByRole('region', { name: 'Schedule grid' }).getByText('00:00', { exact: true })).toBeVisible();
  await page.getByRole('group', { name: 'View' }).getByRole('button', { name: 'Day' }).click();
  await expect(page.getByRole('combobox', { name: 'Employees' })).toBeVisible();
});

test('a past visit records start and end times with a reason, then offers Edit work times', async ({ page }) => {
  const state = await setupScheduler(page, { query: `?date=${PAST}` });
  await column(page, 'Anna Korhonen', PAST).getByRole('button', { name: /^Kallio, Lindqvist flat/ }).click();
  await expect(panel(page).getByText('08:05 – 11:02 · 2.95 hours')).toBeVisible();
  await expect(panel(page).getByText('12 of 12 done')).toBeVisible();
  await panel(page).getByRole('button', { name: 'Edit work times' }).click();
  const dialog = page.getByRole('dialog', { name: 'Edit work times' });
  await expect(dialog.getByText('Anna Korhonen · Kallio, Lindqvist flat')).toBeVisible();
  await expect(dialog.getByText('Scheduled: Mon 14 Jan, 08:00 – 11:00')).toBeVisible();
  await expect(dialog.getByLabel('Actual start')).toHaveValue(`${PAST}T08:05`);
  await dialog.getByLabel('Actual start').selectOption(`${PAST}T08:15`);
  await dialog.getByLabel('Actual end').selectOption(`${PAST}T11:00`);
  await expect(dialog.getByText('Work duration: 2.75 hours')).toBeVisible();
  await dialog.getByRole('button', { name: 'Save work times' }).click();
  await expect(dialog.getByRole('alert')).toHaveText('Enter both times and a reason.');
  await dialog.getByLabel('Actual end').selectOption(`${PAST}T08:00`);
  await dialog.getByLabel('Reason').fill('Timesheet received');
  await dialog.getByRole('button', { name: 'Save work times' }).click();
  await expect(dialog.getByRole('alert')).toHaveText('End must be after start.');
  await dialog.getByLabel('Actual end').selectOption(`${PAST}T11:00`);
  await dialog.getByRole('button', { name: 'Save work times' }).click();
  await expect(page.getByRole('status')).toContainText('Work times saved.');
  expect(state.saved.find(item => item.path.endsWith('/calendar/work-time'))!.body).toMatchObject({ shiftId: 'kallio', employeeId: 'anna',
    occurrenceStartUtc: `${PAST}T06:00:00Z`, actualStartLocal: `${PAST}T08:15`, actualEndLocal: `${PAST}T11:00`, reason: 'Timesheet received', version: 'v-1' });
  await expect(panel(page).getByText('08:15 – 11:00 · 2.75 hours')).toBeVisible();
});

test('a visit today whose scheduled end has passed records start and end times when the assignee did not', async ({ page }) => {
  const state = await setupScheduler(page);
  await column(page, 'Minna Salo').getByRole('button', { name: /^Espoo, weekly clean/ }).click();
  const details = panel(page);
  await expect(details.getByRole('button', { name: 'Record start and end' })).toBeEnabled();
  await expect(details.getByText(/once the visit's scheduled end has passed/)).toHaveCount(0);
  await details.getByRole('button', { name: 'Record start and end' }).click();
  const dialog = page.getByRole('dialog', { name: 'Record start and end' });
  await dialog.getByLabel('Actual start').selectOption(`${DAY}T07:30`);
  await dialog.getByLabel('Actual end').selectOption(`${DAY}T09:30`);
  await dialog.getByLabel('Reason').fill('Minna forgot to clock in');
  await dialog.getByRole('button', { name: 'Save work times' }).click();
  await expect(page.getByRole('status')).toContainText('Work times saved.');
  expect(state.saved.find(item => item.path.endsWith('/calendar/work-time'))!.body).toMatchObject({ shiftId: 'espoo-minna', employeeId: 'minna',
    occurrenceStartUtc: `${DAY}T05:30:00Z`, actualStartLocal: `${DAY}T07:30`, actualEndLocal: `${DAY}T09:30`, reason: 'Minna forgot to clock in' });
});

test('a refused work-time save keeps the dialog open with the server reason', async ({ page }) => {
  const state = await setupScheduler(page, { query: `?date=${PAST}` });
  state.failWork = 409;
  await column(page, 'Anna Korhonen', PAST).getByRole('button', { name: /^Kallio, Lindqvist flat/ }).click();
  await panel(page).getByRole('button', { name: 'Edit work times' }).click();
  const dialog = page.getByRole('dialog', { name: 'Edit work times' });
  await dialog.getByLabel('Reason').fill('Timesheet');
  await dialog.getByRole('button', { name: 'Save work times' }).click();
  await expect(dialog.getByRole('alert')).toHaveText('Work times changed. Reload the calendar before saving.');
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await expect(dialog).toHaveCount(0);
});

test('Add photos needs a note per photo and a reason, then saves them to the visit', async ({ page }) => {
  const state = await setupScheduler(page, { query: `?date=${PAST}` });
  await column(page, 'Anna Korhonen', PAST).getByRole('button', { name: /^Kallio, Lindqvist flat/ }).click();
  await panel(page).getByRole('button', { name: 'Add photos' }).click();
  const dialog = page.getByRole('dialog', { name: 'Add photos' });
  await expect(dialog.getByText('Anna Korhonen · Kallio, Lindqvist flat')).toBeVisible();
  await dialog.getByRole('button', { name: 'Save photos' }).click();
  await expect(dialog.getByRole('alert')).toHaveText('Choose at least one photo.');
  // A 1×1 PNG stands in for a photo the employee sent.
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
  const chooser = page.waitForEvent('filechooser');
  await dialog.getByRole('button', { name: 'Add a photo' }).click();
  await (await chooser).setFiles({ name: 'kitchen.png', mimeType: 'image/png', buffer: png });
  await expect(dialog.getByRole('img', { name: 'Photo 1' })).toBeVisible();
  await dialog.getByLabel('Note for photo 1').fill('Kitchen after cleaning');
  await dialog.getByRole('button', { name: 'Save photos' }).click();
  await expect(dialog.getByRole('alert')).toHaveText('Enter a reason.');
  await dialog.getByLabel('Reason').fill('Sent by WhatsApp');
  await dialog.getByRole('button', { name: 'Save photos' }).click();
  await expect(page.getByRole('status')).toContainText('Photos added to the visit.');
  const saved = state.saved.find(item => item.path.endsWith('/calendar/work-photos'))!.body;
  expect(saved).toMatchObject({ shiftId: 'kallio', employeeId: 'anna', reason: 'Sent by WhatsApp', version: 'v-1' });
  expect(saved.photos).toHaveLength(1);
  expect(saved.photos[0].note).toBe('Kitchen after cleaning');
});

test('+ Visit lists a work order created after the scheduler was opened', async ({ page }) => {
  const state = await setupScheduler(page);
  await page.getByRole('button', { name: 'Add visit for Anna Korhonen' }).click();
  const dialog = page.getByRole('dialog', { name: 'New visit' });
  await expect(dialog.getByLabel('Work order').locator('option')).toHaveText(['Choose a work order', 'Kallio, Lindqvist flat', 'Helsinki showroom']);
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  // Created meanwhile on the Work orders page, without reloading the scheduler.
  state.newWorkOrders.push({ id: 'niemenkatu', companyId: 'virtanen', branchId: 'niemenkatu-branch', name: 'Niemenkatu 7 A 28', isActive: true, isBranchMain: true, schedule: {} });
  await page.getByRole('button', { name: 'Add visit for Anna Korhonen' }).click();
  await expect(dialog.getByLabel('Work order').locator('option')).toHaveText(['Choose a work order', 'Kallio, Lindqvist flat', 'Helsinki showroom', 'Niemenkatu 7 A 28']);
});

test('+ Visit schedules a work order visit for that assignee and day', async ({ page }) => {
  const state = await setupScheduler(page);
  await page.getByRole('button', { name: 'Add visit for Anna Korhonen' }).click();
  const dialog = page.getByRole('dialog', { name: 'New visit' });
  await expect(dialog.getByText('Anna Korhonen, Tue 15 Jan')).toBeVisible();
  // Only active work orders, the ones visits are added to.
  await expect(dialog.getByLabel('Work order').locator('option')).toHaveText(['Choose a work order', 'Kallio, Lindqvist flat', 'Helsinki showroom']);
  await dialog.getByRole('button', { name: 'Save visit' }).click();
  await expect(dialog.getByRole('alert')).toHaveText('Choose a work order.');
  await dialog.getByLabel('Work order').selectOption({ label: 'Helsinki showroom' });
  await dialog.getByLabel('Start').selectOption('10:30');
  await dialog.getByLabel('Length').selectOption({ label: '2 h' });
  await expect(dialog.getByText('Ends at 12:30.')).toBeVisible();
  await dialog.getByRole('button', { name: 'Save visit' }).click();
  await expect(page.getByRole('status')).toContainText('Scheduled Helsinki showroom for Anna Korhonen on Tue 15 Jan, 10:30–12:30.');
  expect(state.saved.find(item => item.path.endsWith('/branch-visits'))!.body).toMatchObject({ branchId: 'helsinki-branch', fromDate: DAY, toDate: DAY,
    startTime: '10:30', endTime: '12:30', employeeId: 'anna', useDefaultEmployee: false, cleaningType: 'Normal' });
  await page.getByRole('status').getByRole('button', { name: 'Dismiss message' }).click();
  await expect(page.getByRole('status')).toHaveCount(0);
});

test('+ Visit can schedule a deep clean', async ({ page }) => {
  const state = await setupScheduler(page);
  await page.getByRole('button', { name: 'Add visit for Anna Korhonen' }).click();
  const dialog = page.getByRole('dialog', { name: 'New visit' });
  await expect(dialog.getByRole('group', { name: 'Cleaning type' }).getByRole('button', { name: 'Normal' })).toHaveAttribute('aria-pressed', 'true');
  await dialog.getByLabel('Work order').selectOption({ label: 'Helsinki showroom' });
  await expect(dialog.getByRole('group', { name: 'Cleaning type' }).getByRole('button')).toHaveText(['Normal', 'Deep', 'Super deep']);
  await dialog.getByRole('group', { name: 'Cleaning type' }).getByRole('button', { name: 'Deep', exact: true }).click();
  await expect(dialog.getByText('Billed as a deep clean.')).toBeVisible();
  await dialog.getByRole('button', { name: 'Save visit' }).click();
  await expect(page.getByRole('status')).toContainText('Scheduled a deep clean at Helsinki showroom for Anna Korhonen');
  expect(state.saved.find(item => item.path.endsWith('/branch-visits'))!.body).toMatchObject({ branchId: 'helsinki-branch', cleaningType: 'Deep', employeeId: 'anna' });
});

test('+ Visit can schedule a super deep clean', async ({ page }) => {
  const state = await setupScheduler(page);
  await page.getByRole('button', { name: 'Add visit for Anna Korhonen' }).click();
  const dialog = page.getByRole('dialog', { name: 'New visit' });
  await dialog.getByLabel('Work order').selectOption({ label: 'Helsinki showroom' });
  await dialog.getByRole('group', { name: 'Cleaning type' }).getByRole('button', { name: 'Super deep', exact: true }).click();
  await expect(dialog.getByRole('group', { name: 'Cleaning type' }).getByRole('button', { name: 'Super deep', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await expect(dialog.getByText('Billed as a super deep clean.')).toBeVisible();
  await dialog.getByRole('button', { name: 'Save visit' }).click();
  await expect(page.getByRole('status')).toContainText('Scheduled a super deep clean at Helsinki showroom for Anna Korhonen');
  expect(state.saved.find(item => item.path.endsWith('/branch-visits'))!.body).toMatchObject({ branchId: 'helsinki-branch', cleaningType: 'SuperDeep', employeeId: 'anna' });
});

test('+ Visit creates a key handling request for the work order, shown on the schedule', async ({ page }) => {
  const state = await setupScheduler(page);
  await page.getByRole('button', { name: 'Add visit for Anna Korhonen' }).click();
  const dialog = page.getByRole('dialog', { name: 'New visit' });
  await dialog.getByRole('group', { name: 'Visit type' }).getByRole('button', { name: 'Key handling' }).click();
  await expect(dialog.getByRole('group', { name: 'Cleaning type' })).toHaveCount(0);
  await dialog.getByLabel('Work order').selectOption({ label: 'Helsinki showroom' });
  await dialog.getByRole('group', { name: 'Key task' }).getByRole('button', { name: 'Handover' }).click();
  await dialog.getByLabel('Start').selectOption('10:00');
  await dialog.getByLabel('Length').selectOption({ label: '0 h 30 min' });
  await dialog.getByLabel('Notes (optional)').fill('Keys to the reception desk');
  await dialog.getByRole('button', { name: 'Save key request' }).click();

  await expect(page.getByRole('status')).toContainText('Key handover at Helsinki showroom for Anna Korhonen on Tue 15 Jan, 10:00–10:30.');
  const body = state.saved.find(item => item.path.endsWith('/partner/key-requests'))!.body;
  expect(body).toMatchObject({ branchId: 'helsinki-branch', kind: 'Handover', date: DAY, startTime: '10:00', endTime: '10:30', employeeId: 'anna', notes: 'Keys to the reception desk' });
  expect(body.clientRequestId).toMatch(/^[0-9a-f-]{36}$/);
  expect(state.saved.some(item => item.path.endsWith('/branch-visits'))).toBe(false);

  const block = column(page, 'Anna Korhonen').getByRole('button', { name: 'Key handover, 10:00–10:30, Key handling' });
  await expect(block).toBeVisible();
  await block.click();
  await expect(panel(page)).toContainText('Helsinki showroom');
  await expect(panel(page)).toContainText('Keys to the reception desk');
  await expect(panel(page).getByRole('link', { name: 'Work queue' })).toBeVisible();
});

test('an admin completes a key request and adds its photo from the scheduler', async ({ page }) => {
  // The browser's clock is on the key's day, so completing it needs no early-completion confirmation.
  await page.clock.setFixedTime(new Date(`${DAY}T12:00:00`));
  const state = await setupScheduler(page);
  state.keyRequests.push({ id: 'key-9', revision: 3, companyId: 'c', branchId: 'helsinki-branch', branchName: 'Helsinki showroom', kind: 'Pickup', date: DAY,
    notes: null, feeNet: 10, vatRatePercent: 25.5, status: 'Requested', cancellationReason: null, assignedEmployeeId: 'anna', assignedEmployeeName: 'Anna Korhonen',
    photos: [], startUtc: `${DAY}T07:00:00Z`, endUtc: `${DAY}T07:30:00Z`,
    keyChoices: [{ id: 'hook-1', tag: 'K-001', number: '4721-1', opens: 'Apartment', place: 'Customer' }] });
  await page.reload();
  await column(page, 'Anna Korhonen').getByRole('button', { name: 'Key pickup, 09:00–09:30, Key handling' }).click();
  await panel(page).getByRole('checkbox', { name: /4721-1/ }).check();
  await panel(page).getByLabel('A key that is not in the list? Type its number').fill('F-208, F-209');
  await panel(page).getByRole('button', { name: 'Mark completed' }).click();
  await expect(page.getByRole('status')).toContainText('The key pickup at Helsinki showroom is completed.');
  expect(state.saved.find(item => item.path.endsWith('/key-requests/key-9/complete'))!.body).toEqual({ revision: 3, keyIds: ['hook-1'], newNumbers: ['F-208', 'F-209'] });

  // The open panel refreshes in place with the completed request.
  await expect(panel(page)).toContainText('Completed. Photos can still be added.');
  await expect(panel(page).getByRole('button', { name: 'Mark completed' })).toHaveCount(0);
  await panel(page).getByText('Add photo').locator('input[type=file]').setInputFiles({ name: 'keys.jpg', mimeType: 'image/jpeg', buffer: Buffer.from([0xff, 0xd8, 0xff]) });
  await expect(page.getByRole('status')).toContainText('Photo added to the key pickup.');
  expect(state.saved.some(item => item.path.endsWith('/key-requests/key-9/photos'))).toBe(true);
});

test('a failed key request load keeps the visits and says so', async ({ page }) => {
  const state = await setupScheduler(page);
  state.failKeys = true;
  await page.reload();
  await expect(page.getByRole('alert').filter({ hasText: 'Key requests could not be loaded' })).toBeVisible();
  await expect(column(page, 'Anna Korhonen').getByRole('button', { name: /^Espoo, weekly clean/ })).toBeVisible();
});

test('a refused new visit keeps the dialog open with the reason; Cancel closes it', async ({ page }) => {
  const state = await setupScheduler(page);
  state.failVisit = true;
  await page.getByRole('button', { name: 'Add visit for Anna Korhonen' }).click();
  const dialog = page.getByRole('dialog', { name: 'New visit' });
  await dialog.getByLabel('Work order').selectOption({ label: 'Kallio, Lindqvist flat' });
  await dialog.getByRole('button', { name: 'Save visit' }).click();
  await expect(dialog.getByRole('alert')).toHaveText('Anna Korhonen already has a visit at this time.');
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await expect(dialog).toHaveCount(0);
  await page.getByRole('button', { name: 'Add visit for Ville Rantanen' }).click();
  await page.getByRole('dialog', { name: 'New visit' }).getByRole('button', { name: 'Close' }).click();
  await expect(page.getByRole('dialog', { name: 'New visit' })).toHaveCount(0);
});

test('without shift calendar access the work-time actions explain how to get it and nothing is requested', async ({ page }) => {
  const state = await setupScheduler(page, { calendar: false, query: `?date=${PAST}` });
  await column(page, 'Anna Korhonen', PAST).getByRole('button', { name: /^Kallio, Lindqvist flat/ }).click();
  await expect(panel(page).getByRole('button', { name: 'Record start and end' })).toBeDisabled();
  await expect(panel(page).getByRole('button', { name: 'Add photos' })).toBeDisabled();
  await expect(panel(page).getByText('Work order calendar access is needed to record work times and add photos. Ask an owner to enable it, then reload.')).toBeVisible();
  expect(state.calendarCalls).toHaveLength(0);
});

test('the Scheduler navigation item opens the page, and old calendar links land on it', async ({ page }) => {
  await setupScheduler(page);
  await page.goto('/admin/');
  await page.getByRole('button', { name: 'Toggle navigation' }).click({ timeout: 3000 }).catch(() => undefined);
  await expect(page.getByRole('link', { name: 'Shift calendar', exact: true })).toHaveCount(0);
  await expect(page.getByRole('link', { name: 'Employee schedule', exact: true })).toHaveCount(0);
  await page.getByRole('link', { name: 'Scheduler', exact: true }).first().click();
  await expect(page).toHaveURL(/\/admin\/shifts\/scheduler\/?$/);
  await expect(page.getByRole('heading', { name: 'Scheduler', exact: true })).toBeVisible();
  await page.goto(`/admin/shifts/calendar/?date=${PAST}`);
  await expect(page).toHaveURL(new RegExp(`/admin/shifts/scheduler/\\?date=${PAST}$`));
  await expect(page.getByText(/^Day view, Mon 14 Jan\./)).toBeVisible();
  await page.goto(`/admin/shifts/employee-schedule/?employee=ville&date=${DAY}`);
  await expect(page).toHaveURL(new RegExp(`/admin/shifts/scheduler/\\?date=${DAY}&employee=ville$`));
  await expect(page.getByText(/^Week of 14 January for Ville Rantanen\./)).toBeVisible();
});

test('in week view + Visit schedules on that column’s day for the chosen employee', async ({ page }) => {
  const state = await setupScheduler(page);
  await page.getByRole('button', { name: 'Week', exact: true }).click();
  await page.getByRole('button', { name: 'Add visit for Anna Korhonen on Thu 17 Jan' }).click();
  const dialog = page.getByRole('dialog', { name: 'New visit' });
  await expect(dialog.getByText('Anna Korhonen, Thu 17 Jan')).toBeVisible();
  await dialog.getByLabel('Work order').selectOption({ label: 'Kallio, Lindqvist flat' });
  await dialog.getByRole('button', { name: 'Save visit' }).click();
  await expect(page.getByRole('status')).toContainText('Scheduled Kallio, Lindqvist flat for Anna Korhonen on Thu 17 Jan, 08:00–09:00.');
  expect(state.saved.find(item => item.path.endsWith('/branch-visits'))!.body).toMatchObject({ branchId: 'kallio-branch', fromDate: '2030-01-17', toDate: '2030-01-17', employeeId: 'anna' });
});

test('dialogs take focus, close with Escape and give focus back', async ({ page }) => {
  await setupScheduler(page, { query: `?date=${PAST}` });
  const add = page.getByRole('button', { name: 'Add visit for Anna Korhonen' });
  await add.click();
  // The first field, the visit type, takes focus.
  await expect(page.getByRole('dialog', { name: 'New visit' }).getByRole('group', { name: 'Visit type' }).getByRole('button', { name: 'Cleaning' })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(add).toBeFocused();
  await column(page, 'Anna Korhonen', PAST).getByRole('button', { name: /^Kallio, Lindqvist flat/ }).click();
  const photos = panel(page).getByRole('button', { name: 'Add photos' });
  await photos.click();
  await expect(page.getByRole('dialog', { name: 'Add photos' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(photos).toBeFocused();
  await photos.click();
  await page.getByRole('dialog', { name: 'Add photos' }).getByRole('button', { name: 'Close photos' }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await photos.click();
  await page.getByRole('dialog', { name: 'Add photos' }).getByRole('button', { name: 'Cancel' }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  // The panel is still open after the dialogs close.
  await expect(panel(page)).toBeVisible();
});

test('the page refreshes on its own when the window regains focus', async ({ page }) => {
  const state = await setupScheduler(page);
  await expect.poll(() => state.scheduleCalls.length).toBeGreaterThan(0);
  const before = state.scheduleCalls.length;
  const calendarBefore = state.calendarCalls.length;
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await expect.poll(() => state.scheduleCalls.length).toBeGreaterThan(before);
  await expect.poll(() => state.calendarCalls.length).toBeGreaterThan(calendarBefore);
});

test('the work order list is read fresh on each + Visit and only lists active work orders', async ({ page }) => {
  await setupScheduler(page);
  const reads: string[] = [];
  page.on('request', request => { if (/\/api\/v1\/admin\/shifts$/.test(new URL(request.url()).pathname) && request.method() === 'GET') reads.push(request.url()); });
  await page.getByRole('button', { name: 'Add visit for Ville Rantanen' }).click();
  await expect(page.getByRole('dialog', { name: 'New visit' }).getByLabel('Work order').locator('option')).toHaveCount(3);
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Add visit for Minna Salo' }).click();
  await expect(page.getByRole('dialog', { name: 'New visit' }).getByText('Minna Salo, Tue 15 Jan')).toBeVisible();
  // Each opening reads the list again, so a work order created meanwhile is offered.
  await expect.poll(() => reads.length).toBe(2);
});

test('overlapping visits shrink to share their column; the column keeps the same width as the others', async ({ page }) => {
  await setupScheduler(page, { thirdOverlap: true });
  const ville = column(page, 'Ville Rantanen');
  const cards = ville.getByRole('button', { name: /overlaps another visit|^Third overlapping/ });
  await expect(cards).toHaveCount(3);
  const lane = (await ville.boundingBox())!;
  const other = (await column(page, 'Anna Korhonen').boundingBox())!;
  // Every column is the same width, however many visits overlap in it.
  expect(Math.abs(lane.width - other.width)).toBeLessThanOrEqual(1);
  const boxes = await Promise.all([0, 1, 2].map(async index => (await cards.nth(index).boundingBox())!));
  for (const box of boxes) {
    // Each card stays inside its column and takes about a third of it.
    expect(box.x).toBeGreaterThanOrEqual(lane.x);
    expect(box.x + box.width).toBeLessThanOrEqual(lane.x + lane.width + 0.5);
    expect(box.width).toBeLessThan(lane.width / 3);
  }
  // Side by side: no two cards cover the same horizontal space.
  const sorted = [...boxes].sort((a, b) => a.x - b.x);
  for (let i = 1; i < sorted.length; i++) expect(sorted[i].x).toBeGreaterThanOrEqual(sorted[i - 1].x + sorted[i - 1].width - 0.5);
  // A long name is cut with an ellipsis instead of widening or spilling out of the card.
  const title = ville.getByRole('button', { name: /^Third overlapping/ }).locator('strong');
  expect(await title.evaluate(el => getComputedStyle(el).textOverflow)).toBe('ellipsis');
  expect(await title.evaluate(el => el.scrollWidth > el.clientWidth)).toBe(true);
  // Times are never cut: they wrap inside the narrow card instead.
  const time = ville.getByRole('button', { name: /^Hietaniemi office/ }).getByText('10:00–14:00');
  expect(await time.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
});

// ---- Visits offered to an employee who has not accepted yet ----

const offered = (page: import('@playwright/test').Page) => column(page, 'Anna Korhonen').getByRole('button', { name: /^Töölö, move-out, 13:00–15:00, Waiting for acceptance$/ });

test('a visit waiting for acceptance shows greyed in the offered employee’s column', async ({ page, isMobile }) => {
  await setupScheduler(page, { offered: true });
  await expect(offered(page)).toHaveClass(/blk-offered/);
  expect(Number(await offered(page).evaluate(el => getComputedStyle(el).opacity))).toBeLessThan(1);
  await expect(offered(page).getByText('Waiting for acceptance')).toBeVisible();
  // Its time is set by the offer, so it has no end-time handle.
  await expect(column(page, 'Anna Korhonen').getByRole('separator', { name: /Töölö/ })).toHaveCount(0);
  await expect(page.getByText('08:00–16:00 · 2 visits')).toBeVisible();
  await offered(page).click();
  const details = panel(page);
  await expect(details.getByText('Waiting for acceptance', { exact: true })).toBeVisible();
  await expect(details.getByText(isMobile ? 'Waiting for Anna Korhonen to accept.' : 'Waiting for Anna Korhonen to accept. Drag it to another employee to offer it to them instead.', { exact: true })).toBeVisible();
  await expect(details.getByText('Visit 2')).toBeVisible();
  await expect(details.getByRole('term').filter({ hasText: 'Offered to' })).toBeVisible();
  await expect(page.getByText('Grey dashed: offered, waiting for the employee to accept.', { exact: false })).toBeVisible();
  await expect(details.getByRole('button', { name: 'Record start and end' })).toBeDisabled();
  await expect(details.getByRole('button', { name: 'Add photos' })).toBeDisabled();
  await expect(details.getByText('Work times and photos can be added once the visit is accepted.')).toBeVisible();
  // The offer can go to anyone but the employee who already has it.
  await expect(details.getByRole('combobox', { name: 'Offer to someone else' }).locator('option')).toHaveText(['Choose an employee', 'Ville Rantanen', 'Minna Salo']);
  await expect(details.getByRole('button', { name: 'Send offer' })).toBeDisabled();
});

test('a waiting visit can be offered to someone else from its panel, and Undo offers it back', async ({ page }) => {
  const state = await setupScheduler(page, { offered: true });
  await offered(page).click();
  await panel(page).getByRole('combobox', { name: 'Offer to someone else' }).selectOption({ label: 'Minna Salo' });
  await panel(page).getByRole('button', { name: 'Send offer' }).click();
  await expect(page.getByRole('status')).toContainText('Offered Töölö, move-out to Minna Salo instead of Anna Korhonen. It waits for Minna Salo to accept.');
  const offers = () => state.saved.filter(item => item.path.endsWith('/branch-visits/shifts/toolo/visits/offer-1/employee'));
  expect(offers()[0].body).toEqual({ employeeId: 'minna', offerRevision: 2 });
  await page.getByRole('status').getByRole('button', { name: 'Undo' }).click();
  await expect(page.getByRole('status')).toContainText('Change undone.');
  expect(offers()[1].body).toEqual({ employeeId: 'anna', offerRevision: 3 });
});

test('offering a waiting visit to an employee who accepts automatically assigns it to them', async ({ page }) => {
  await setupScheduler(page, { offered: true });
  await offered(page).click();
  await panel(page).getByRole('combobox', { name: 'Offer to someone else' }).selectOption({ label: 'Ville Rantanen' });
  await panel(page).getByRole('button', { name: 'Send offer' }).click();
  await expect(page.getByRole('status')).toContainText('Ville Rantanen accepts work automatically, so Töölö, move-out is now assigned to them instead of waiting for Anna Korhonen.');
});

test('a refused re-offer shows the server reason and offers no undo', async ({ page }) => {
  const state = await setupScheduler(page, { offered: true });
  state.failOffer = true;
  await offered(page).click();
  await panel(page).getByRole('combobox', { name: 'Offer to someone else' }).selectOption({ label: 'Minna Salo' });
  await panel(page).getByRole('button', { name: 'Send offer' }).click();
  await expect(page.getByRole('status')).toContainText('The visit was offered to someone else. Reload and try again.');
  await expect(page.getByRole('status').getByRole('button', { name: 'Undo' })).toHaveCount(0);
});

test.describe('desktop drag', () => {
  test.skip(({ isMobile }) => isMobile, 'Drag and drop is off on phones.');
  test.use({ viewport: { width: 1400, height: 1400 } });

  test('dragging a waiting visit to another employee offers it to them; its own column does nothing', async ({ page }) => {
    const state = await setupScheduler(page, { offered: true });
    await expect(offered(page)).toHaveAttribute('draggable', 'true');
    // Dropped in its own column at another time: not allowed, nothing is saved.
    await offered(page).dragTo(column(page, 'Anna Korhonen'), { sourcePosition: { x: 20, y: 2 }, targetPosition: { x: 40, y: 500 } });
    await expect(page.getByRole('status')).toHaveCount(0);
    // Dropped on Minna's column: offered to Minna, at the same time.
    await offered(page).dragTo(column(page, 'Minna Salo'), { sourcePosition: { x: 20, y: 2 }, targetPosition: { x: 40, y: 400 } });
    await expect(page.getByRole('status')).toContainText('Offered Töölö, move-out to Minna Salo instead of Anna Korhonen.');
    const offers = state.saved.filter(item => item.path.endsWith('/employee'));
    expect(offers).toHaveLength(1);
    expect(offers[0].body).toEqual({ employeeId: 'minna', offerRevision: 2 });
    expect(state.saved.some(item => item.path.endsWith('/occurrence-exceptions'))).toBe(false);
  });
});

test('an admin marks a visit Deep from its panel; the company deep price is shown and the visit is labelled', async ({ page }) => {
  const state = await setupScheduler(page);
  await column(page, 'Ville Rantanen').getByRole('button', { name: /^Hietaniemi office/ }).click();
  const details = panel(page);
  const type = details.getByLabel('Cleaning type for this visit');
  await expect(type).toHaveValue('Normal');
  await expect(details.getByRole('button', { name: 'Save cleaning type' })).toBeDisabled();
  await type.selectOption('Deep');
  await expect(details.getByTestId('visit-deep-price')).toHaveText('Deep cleaning adds €20.00 excl. VAT to this visit.');
  await details.getByRole('button', { name: 'Save cleaning type' }).click();

  await expect(page.getByRole('status')).toContainText('Hietaniemi office is now a deep cleaning.');
  expect(state.saved.filter(entry => entry.path.endsWith('/cleaning-type'))).toEqual([{ method: 'PUT', path: '/api/v1/admin/branch-visits/shifts/hietaniemi/cleaning-type',
    body: { startUtc: `${DAY}T08:00:00Z`, cleaningType: 'Deep', exceptionId: null } }]);
  const card = column(page, 'Ville Rantanen').getByRole('button', { name: /^Hietaniemi office, 10:00–14:00, Scheduled, deep clean/ });
  await expect(card.getByText('Deep clean', { exact: true })).toBeVisible();
  await expect(details.getByText('Deep clean', { exact: true })).toBeVisible();
  await expect(type).toHaveValue('Deep');

  // And back to Normal: no price note, the label goes.
  await type.selectOption('Normal');
  await expect(details.getByTestId('visit-deep-price')).toHaveCount(0);
  await details.getByRole('button', { name: 'Save cleaning type' }).click();
  await expect(page.getByRole('status')).toContainText('Hietaniemi office is now a normal cleaning.');
  await expect(column(page, 'Ville Rantanen').getByRole('button', { name: /^Hietaniemi office, 10:00–14:00, Scheduled, overlaps/ })).toBeVisible();
});

test('an admin marks a visit Super deep from its panel; the company super deep price is shown and the visit is labelled', async ({ page }) => {
  const state = await setupScheduler(page);
  await column(page, 'Ville Rantanen').getByRole('button', { name: /^Hietaniemi office/ }).click();
  const details = panel(page);
  const type = details.getByLabel('Cleaning type for this visit');
  await expect(type.locator('option')).toHaveText(['Normal', 'Deep', 'Super deep']);
  await type.selectOption('SuperDeep');
  await expect(details.getByTestId('visit-deep-price')).toHaveText('Super deep cleaning adds €35.00 excl. VAT to this visit.');
  await details.getByRole('button', { name: 'Save cleaning type' }).click();

  await expect(page.getByRole('status')).toContainText('Hietaniemi office is now a super deep cleaning.');
  expect(state.saved.filter(entry => entry.path.endsWith('/cleaning-type'))).toEqual([{ method: 'PUT', path: '/api/v1/admin/branch-visits/shifts/hietaniemi/cleaning-type',
    body: { startUtc: `${DAY}T08:00:00Z`, cleaningType: 'SuperDeep', exceptionId: null } }]);
  const card = column(page, 'Ville Rantanen').getByRole('button', { name: /^Hietaniemi office, 10:00–14:00, Scheduled, super deep clean/ });
  await expect(card.getByText('Super deep clean', { exact: true })).toBeVisible();
  await expect(details.getByText('Super deep clean', { exact: true })).toBeVisible();
  await expect(type).toHaveValue('SuperDeep');
});

test('a company without a super deep price says so before saving', async ({ page }) => {
  const state = await setupScheduler(page);
  await column(page, 'Ville Rantanen').getByRole('button', { name: /^Kallio, Ville R\./ }).click();
  const details = panel(page);
  await details.getByLabel('Cleaning type for this visit').selectOption('SuperDeep');
  await expect(details.getByTestId('visit-deep-price')).toHaveText("This customer has no super deep cleaning price yet. Set it on the customer's page before choosing Super deep.");
  await details.getByRole('button', { name: 'Save cleaning type' }).click();
  await expect(details.getByRole('alert')).toBeVisible();
  expect(state.cleaning['kallio-ville']).toBeUndefined();
});

test('a company without a deep price says so, and the refused save shows where to set it', async ({ page }) => {
  const state = await setupScheduler(page);
  await column(page, 'Ville Rantanen').getByRole('button', { name: /^Kallio, Ville R\./ }).click();
  const details = panel(page);
  await details.getByLabel('Cleaning type for this visit').selectOption('Deep');
  await expect(details.getByTestId('visit-deep-price')).toHaveText("This customer has no deep cleaning price yet. Set it on the customer's page before choosing Deep.");
  await details.getByRole('button', { name: 'Save cleaning type' }).click();
  await expect(details.getByRole('alert')).toHaveText("Virtanen Oy has no deep cleaning price yet. Set it on the company's page under Deep cleaning price, then mark the visit Deep.");
  expect(state.cleaning['kallio-ville']).toBeUndefined();
  await expect(details.getByLabel('Cleaning type for this visit')).toHaveValue('Deep');
});

test('a visit waiting for acceptance cannot change its cleaning type yet', async ({ page }) => {
  await setupScheduler(page, { offered: true });
  await column(page, 'Anna Korhonen').getByRole('button', { name: /^Töölö, move-out/ }).click();
  const details = panel(page);
  await expect(details.getByLabel('Cleaning type for this visit')).toBeDisabled();
  await expect(details.getByText('The cleaning type can be changed once the visit is accepted.')).toBeVisible();
  await expect(details.getByRole('button', { name: 'Save cleaning type' })).toHaveCount(0);
});

test('the Day map button opens the same day on the 3D Day map', async ({ page }) => {
  await setupScheduler(page);
  await expect(page.getByText(/^Day view, Tue 15 Jan\./)).toBeVisible();
  const link = page.getByRole('link', { name: 'Day map', exact: true });
  await expect(link).toHaveAttribute('href', `/admin/day-map/?date=${DAY}`);
  expect((await link.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  await link.click();
  await expect(page).toHaveURL(new RegExp(`/admin/day-map/\\?date=${DAY}`));
  await expect(page.getByRole('heading', { level: 1, name: 'Day map' })).toBeVisible({ timeout: 30000 });
});

// Cancelling a visit from its panel: the office can call off a scheduled visit without leaving the Scheduler.
const hietaniemi = (page: import('@playwright/test').Page) => column(page, 'Ville Rantanen').getByRole('button', { name: /^Hietaniemi office/ });

test('an admin cancels a scheduled visit with who cancelled and a reason; it leaves the schedule', async ({ page }) => {
  const state = await setupScheduler(page);
  await hietaniemi(page).click();
  await panel(page).getByRole('button', { name: 'Cancel visit', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Cancel visit' });
  await expect(dialog.getByText('Hietaniemi office · Ville Rantanen')).toBeVisible();
  await expect(dialog.getByText('Tue 15 Jan, 10:00 – 14:00')).toBeVisible();
  await expect(dialog.getByRole('combobox', { name: 'Cancelled by' })).toHaveValue('3');
  // A reason is required.
  await dialog.getByRole('button', { name: 'Cancel visit', exact: true }).click();
  await expect(dialog.getByRole('alert')).toHaveText('Enter a reason.');
  await dialog.getByRole('combobox', { name: 'Cancelled by' }).selectOption({ label: 'Customer cancelled' });
  await dialog.getByLabel('Reason').fill('Office closed for inventory');
  await dialog.getByRole('button', { name: 'Cancel visit', exact: true }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page.getByRole('status')).toContainText('Cancelled Hietaniemi office on Tue 15 Jan 10:00 for Ville Rantanen. It will not be invoiced.');
  const saved = state.saved.find(item => item.path.endsWith('/admin/shifts/hietaniemi/occurrence-exceptions'))!;
  expect(saved.method).toBe('PUT');
  expect(saved.body).toMatchObject({ id: null, originalStartUtc: `${DAY}T08:00:00Z`, startUtc: `${DAY}T08:00:00Z`, endUtc: `${DAY}T12:00:00Z`, status: 2, reason: 'Office closed for inventory' });
  await expect(hietaniemi(page)).toHaveCount(0);
  await expect(panel(page)).toHaveCount(0);
});

test('Undo after cancelling a scheduled visit puts it back on the schedule', async ({ page }) => {
  const state = await setupScheduler(page);
  await hietaniemi(page).click();
  await panel(page).getByRole('button', { name: 'Cancel visit', exact: true }).click();
  await page.getByRole('dialog', { name: 'Cancel visit' }).getByLabel('Reason').fill('Customer away');
  await page.getByRole('dialog', { name: 'Cancel visit' }).getByRole('button', { name: 'Cancel visit', exact: true }).click();
  await expect(hietaniemi(page)).toHaveCount(0);
  await page.getByRole('status').getByRole('button', { name: 'Undo' }).click();
  await expect(page.getByRole('status')).toContainText('Change undone.');
  expect(state.saved.some(item => item.method === 'DELETE' && item.path.endsWith('/admin/shifts/hietaniemi/occurrence-exceptions/exc-hietaniemi'))).toBe(true);
  await expect(hietaniemi(page)).toBeVisible();
});

test('cancelling a moved visit keeps its change record, and Undo moves it back instead of removing it', async ({ page }) => {
  const state = await setupScheduler(page, { moved: true });
  await column(page, 'Ville Rantanen').getByRole('button', { name: /^Kallio, Ville R\./ }).click();
  await panel(page).getByRole('button', { name: 'Cancel visit', exact: true }).click();
  await page.getByRole('dialog', { name: 'Cancel visit' }).getByLabel('Reason').fill('Customer away');
  await page.getByRole('dialog', { name: 'Cancel visit' }).getByRole('button', { name: 'Cancel visit', exact: true }).click();
  await expect(page.getByRole('status')).toContainText('Cancelled Kallio, Ville R.');
  const writes = () => state.saved.filter(item => item.path.endsWith('/admin/shifts/kallio-ville/occurrence-exceptions'));
  expect(writes()[0].body).toMatchObject({ id: 'moved-1', originalStartUtc: `${DAY}T09:00:00Z`, startUtc: `${DAY}T10:00:00Z`, status: 3, employeeId: 'ville' });
  await page.getByRole('status').getByRole('button', { name: 'Undo' }).click();
  await expect(page.getByRole('status')).toContainText('Change undone.');
  expect(writes()[1].body).toMatchObject({ id: 'moved-1', originalStartUtc: `${DAY}T09:00:00Z`, startUtc: `${DAY}T10:00:00Z`, status: 1 });
  expect(state.saved.some(item => item.method === 'DELETE')).toBe(false);
});

test('a visit added by hand and still waiting for acceptance is cancelled by its id, and Undo restores it', async ({ page }) => {
  const state = await setupScheduler(page, { offered: true });
  await column(page, 'Anna Korhonen').getByRole('button', { name: /^Töölö, move-out/ }).click();
  await panel(page).getByRole('button', { name: 'Cancel visit', exact: true }).click();
  await page.getByRole('dialog', { name: 'Cancel visit' }).getByLabel('Reason').fill('Move-out postponed');
  await page.getByRole('dialog', { name: 'Cancel visit' }).getByRole('button', { name: 'Cancel visit', exact: true }).click();
  await expect(page.getByRole('status')).toContainText('Cancelled Töölö, move-out');
  expect(state.saved.find(item => item.path.endsWith('/admin/shifts/toolo/visits/offer-1/cancel'))!.body).toEqual({ status: 3, reason: 'Move-out postponed' });
  await page.getByRole('status').getByRole('button', { name: 'Undo' }).click();
  await expect(page.getByRole('status')).toContainText('Change undone.');
  expect(state.saved.some(item => item.path.endsWith('/admin/shifts/toolo/visits/offer-1/restore'))).toBe(true);
});

test('a refused cancel keeps the dialog open with the server reason; Keep visit closes it', async ({ page }) => {
  const state = await setupScheduler(page);
  state.failCancel = true;
  await hietaniemi(page).click();
  await panel(page).getByRole('button', { name: 'Cancel visit', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Cancel visit' });
  await dialog.getByLabel('Reason').fill('Customer away');
  await dialog.getByRole('button', { name: 'Cancel visit', exact: true }).click();
  await expect(dialog.getByRole('alert')).toHaveText('Activate the work order before changing its visits.');
  await dialog.getByRole('button', { name: 'Keep visit' }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(panel(page)).toBeVisible();
  await expect(hietaniemi(page)).toBeVisible();
});

test('started, done, cancelled and partner visits offer no Cancel visit', async ({ page }) => {
  await setupScheduler(page, { partner: true });
  await column(page, 'Anna Korhonen').getByRole('button', { name: /^Espoo, weekly clean/ }).click();
  await expect(panel(page).getByRole('button', { name: 'Cancel visit' })).toHaveCount(0);
  await panel(page).getByRole('button', { name: 'Close visit details' }).click();
  await column(page, 'Minna Salo').getByRole('button', { name: /^Helsinki showroom/ }).click();
  await expect(panel(page).getByRole('button', { name: 'Cancel visit' })).toHaveCount(0);
  await panel(page).getByRole('button', { name: 'Close visit details' }).click();
  // A partner booking is cancelled through its partner request.
  await column(page, 'Ville Rantanen').getByRole('button', { name: /^Kallio, Ville R\./ }).click();
  await expect(panel(page).getByRole('button', { name: 'Cancel visit' })).toBeDisabled();
  await expect(panel(page).getByText('Partner visit: cancel it through Partner requests.')).toBeVisible();
});
