import { test, expect, type Page } from '@playwright/test';
import { chooseEmployeeSection } from './employee-section';
import { OTHER_COMPANY, PartnerFlowBackend, openActor, prepareRolePage, type WriteRecord } from './partner-flow-backend';

// One visit travels through every role: owner portal → office Work queue → employee offers.
// Each test owns a fresh fake backend, so the flow test and the edge cases never share state.

const PROPERTY = 'Lake apartment';
const WINDOW = { fromDate: '2026-12-01', toDate: '2026-12-02' };
const PLANNED = '2026-12-01T10:00';
const OVERRUN = '2026-12-02T23:30';
// The office plans a window request at 09:00 on its first day unless it moves the time.
const OFFICE_START = '2026-12-01T09:00';

const ownerCard = (page: Page) => page.getByRole('article', { name: `${PROPERTY} ${WINDOW.fromDate}`, exact: true });
// The office handles partner requests in the Work queue: one list item per waiting request, acted on in its side panel.
const staffQueue = (page: Page) => page.getByRole('list', { name: 'Work waiting for the office' });
const staffItem = (page: Page, property = PROPERTY) => staffQueue(page).getByRole('listitem').filter({ hasText: property });
const staffPanel = (page: Page) => page.getByRole('dialog');
const staffToast = (page: Page, text: string | RegExp) => page.locator('.mantine-Notification-root').filter({ hasText: text });
const cleanerOffer = (page: Page) => page.getByRole('article', { name: `${PROPERTY} offer`, exact: true });

async function ownerOpenRequests(page: Page) {
  await page.goto('/partner/');
  await page.getByRole('tab', { name: 'Cleaning requests', exact: true }).click();
}
async function staffOpenRequests(page: Page) {
  await page.goto('/admin/work-queue/?source=partner');
  await expect(page.getByRole('status').filter({ hasText: /waiting/ })).toBeVisible({ timeout: 30000 });
}
// Cancelled owner bookings leave the active list and open from the collapsed section.
async function ownerOpenCancelled(page: Page) {
  await page.getByRole('tab', { name: /^Cancelled requests/ }).click();
}
async function cleanerOpenOffers(page: Page) {
  await page.goto('/me/shifts/');
  await chooseEmployeeSection(page, 'Offers');
  await expect(page.getByRole('region', { name: 'Cleaning offers' })).toBeVisible();
}
async function staffOpenOffer(page: Page) {
  await staffItem(page).getByRole('button', { name: /^Offer cleaning/ }).click();
  await expect(staffPanel(page)).toBeVisible();
  return staffPanel(page).getByTestId('assign-card');
}
async function staffArrange(page: Page, employeeId: string) {
  const card = await staffOpenOffer(page);
  await card.getByLabel('Employee').selectOption(employeeId);
  await card.getByRole('button', { name: /^Send offer to/ }).click();
}
// Write paths with server-generated identifiers replaced, so sequences can be compared exactly.
const shape = (writes: WriteRecord[]) => writes.map(write => `${write.actor} ${write.method} ${write.path.replace(/[a-z]+-\d+(-\d+)?/g, '<id>')}`);

// ----- the flow -----

test('one visit from owner request to employee acceptance and back to the owner', async ({ page, browser }, testInfo) => {
  // Three browser sessions in one flow; it takes about 15s alone and can exceed the default 30s when a CI shard is busy.
  test.setTimeout(90_000);
  const backend = new PartnerFlowBackend();
  await prepareRolePage(page, backend, 'owner');
  const staff = await openActor(browser, testInfo, backend, 'admin');
  const cleaner = await openActor(browser, testInfo, backend, 'employee');
  try {
    // 1. Owner adds a property and asks staff for a quote.
    await page.goto('/partner/');
    await page.getByRole('button', { name: 'Add property', exact: true }).click();
    await page.getByLabel('Property name', { exact: true }).fill(PROPERTY);
    await page.getByLabel('Street', { exact: true }).fill('Lake road 1');
    await page.getByLabel('Postal code', { exact: true }).fill('33100');
    await page.getByLabel('City', { exact: true }).fill('Tampere');
    await page.getByLabel('Rooms (optional)', { exact: true }).fill('2');
    await page.getByLabel('Beds (optional)', { exact: true }).fill('3');
    await page.getByRole('button', { name: 'Save property', exact: true }).click();
    await expect(page.getByText('Property created. Request a quote to enable cleaning requests.', { exact: true })).toBeVisible();
    const property = page.getByRole('article', { name: PROPERTY, exact: true });
    await property.getByRole('button', { name: 'Request quote', exact: true }).click();
    await expect(page.getByText('Quote requested.', { exact: true })).toBeVisible();
    await expect(property.getByText('Quote requested — awaiting staff pricing', { exact: true })).toBeVisible();
    await expect(property.getByRole('button', { name: 'Request cleaning', exact: true })).toBeDisabled();

    // 2. Staff sets the fixed price from the quote queue.
    // The office prices it in the Work queue, reached from the quote banner.
    await staff.page.goto('/admin/companies/');
    await expect(staff.page.getByText('1 branch awaiting a quote', { exact: true })).toBeVisible();
    await staff.page.getByRole('link', { name: 'Review quotes in the Work queue', exact: true }).click();
    await expect(staff.page).toHaveURL(/type=quote/);
    await staff.page.getByRole('listitem').filter({ hasText: PROPERTY }).getByRole('button', { name: /^Set price/ }).click();
    const pricing = staff.page.getByRole('dialog', { name: `Price ${PROPERTY}` });
    await expect(pricing.locator('.facts')).toContainText('Rooms2');
    await expect(pricing.locator('.facts')).toContainText('Beds3');
    await pricing.getByLabel('Price excl. VAT (€)', { exact: true }).fill('85');
    await pricing.getByLabel('Estimated duration (minutes)', { exact: true }).fill('90');
    await pricing.getByRole('button', { name: 'Save price', exact: true }).click();
    await expect(staff.page.locator('.mantine-Notification-root').filter({ hasText: `${PROPERTY} is priced at €85.00 excl. VAT.` })).toBeVisible();
    await expect(staff.page.getByRole('listitem').filter({ hasText: PROPERTY })).toHaveCount(0);

    // 3. Owner sees the price and books one visit inside the date window.
    await ownerOpenRequests(page);
    await page.getByRole('tab', { name: 'Properties', exact: true }).click();
    await expect(property.getByText('€85.00', { exact: false })).toBeVisible();
    await property.getByRole('button', { name: 'Request cleaning', exact: true }).click();
    await page.getByLabel('From date', { exact: true }).fill(WINDOW.fromDate);
    await page.getByLabel('To date', { exact: true }).fill(WINDOW.toDate);
    await page.getByLabel('Cleaning instructions', { exact: true }).fill('Clean after checkout.');
    await page.getByRole('button', { name: 'Save cleaning request', exact: true }).click();
    await expect(page.getByText('Cleaning request saved. Staff will arrange an employee.', { exact: true })).toBeVisible();
    await page.getByRole('tab', { name: 'Cleaning requests', exact: true }).click();
    await expect(ownerCard(page).getByText('Requested', { exact: true })).toBeVisible();
    await expect(ownerCard(page).getByText('Employee:', { exact: false })).toHaveCount(0); // partners never see the employee

    // 4. The office offers the visit to an employee at a planned time, from the Work queue.
    await staffOpenRequests(staff.page);
    await expect(staffItem(staff.page)).toContainText('Needs an employee');
    await staffArrange(staff.page, 'employee');
    await expect(staffToast(staff.page, `Offer for ${PROPERTY}, Tue 1 Dec 09:00–10:30, sent to Test Employee.`)).toBeVisible();
    await expect(staffItem(staff.page)).toContainText('Awaiting acceptance · offered to Test Employee');

    // 5. Owner sees the offer is out, but the employee is not confirmed yet.
    await ownerOpenRequests(page);
    await expect(ownerCard(page).getByText('Offered', { exact: true })).toBeVisible();
    await expect(ownerCard(page).getByText('Employee:', { exact: false })).toHaveCount(0); // partners never see the employee

    // 6. Employee accepts the visit at the time the office planned.
    await cleanerOpenOffers(cleaner.page);
    const offer = cleanerOffer(cleaner.page);
    await expect(offer.getByTestId('offer-fixed-time')).toContainText('Fixed time:');
    await offer.getByRole('button', { name: 'Accept cleaning', exact: true }).click();
    await expect(cleaner.page.getByRole('status').filter({ hasText: 'Cleaning accepted' })).toBeVisible();
    await expect(cleaner.page.getByText('No pending cleaning offers.', { exact: true })).toBeVisible();
    expect(backend.writes.at(-1)).toMatchObject({ actor: 'employee', method: 'POST', body: { version: 2 } });

    // 7. The accepted visit has left the office's Work queue.
    await staffOpenRequests(staff.page);
    await expect(staffItem(staff.page)).toHaveCount(0);

    // 8. Owner sees the employee and planned time, and the request is locked to staff changes.
    await ownerOpenRequests(page);
    await expect(ownerCard(page).getByText('Accepted', { exact: true })).toBeVisible();
    await expect(ownerCard(page).getByText('Employee:', { exact: false })).toHaveCount(0);
    await expect(ownerCard(page).getByText('Test Employee')).toHaveCount(0);
    await expect(ownerCard(page).getByText(/Planned: .*09:00/)).toBeVisible();
    await expect(ownerCard(page).getByRole('button', { name: 'Edit request', exact: true })).toHaveCount(0);
    await expect(ownerCard(page).getByRole('button', { name: 'Cancel request', exact: true })).toHaveCount(0);

    // 9. Owner asks staff for a later visit instead of editing the booking.
    await ownerCard(page).getByRole('button', { name: 'Request a change or cancellation', exact: true }).click();
    await page.getByLabel('Describe the requested change', { exact: true }).fill('Please arrange a later visit.');
    await page.getByRole('button', { name: 'Send change request', exact: true }).click();
    await expect(page.getByText('Change request sent to staff.', { exact: true })).toBeVisible();

    // 10. The office answers the change request in the Work queue.
    await staffOpenRequests(staff.page);
    await expect(staffItem(staff.page)).toContainText('Awaiting response');
    await staffItem(staff.page).getByRole('button', { name: /^Reply/ }).click();
    await staffPanel(staff.page).getByLabel('Reply to the partner').fill('Later visit is not available; the employee stays booked for 09:00.');
    await staffPanel(staff.page).getByRole('button', { name: 'Send reply and resolve', exact: true }).click();
    await expect(staffItem(staff.page)).toHaveCount(0);

    // 11. Owner reads the staff response and the company shift created by the acceptance.
    await ownerOpenRequests(page);
    await page.getByRole('tab', { name: 'Change requests', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'Staff response' })).toBeVisible();
    await expect(page.getByText('Later visit is not available; the employee stays booked for 09:00.', { exact: true })).toBeVisible();
    await page.getByRole('tab', { name: 'Company work orders', exact: true }).click();
    await expect(page.getByRole('heading', { name: `Cleaning — ${PROPERTY}` })).toBeVisible();

    // Every write happened exactly once, in order, by the expected actor.
    expect(shape(backend.writes)).toEqual([
      'owner POST partner/branches',
      'owner POST partner/branches/<id>/quote-request',
      'admin PUT admin/partner/branches/<id>/pricing',
      'owner POST partner/requests',
      'admin POST admin/partner/requests/<id>/offer',
      'employee POST me/partner-offers/offer-<id>/accept',
      'owner POST partner/requests/<id>/change-requests',
      'admin POST admin/partner/change-requests/<id>/resolve',
    ]);
    expect(backend.writes.every(write => write.status === 200)).toBe(true);
    expect(Object.keys(backend.writes.find(write => write.path === 'partner/requests')!.body).sort())
      .toEqual(['branchId', 'cleaningType', 'clientRequestId', 'exactStartLocalTime', 'fromDate', 'notes', 'toDate']);
    expect(backend.writes.find(write => write.path.endsWith('/offer'))!.body).toEqual({ version: 1, employeeId: 'employee', plannedStartLocal: OFFICE_START });
  } finally {
    await staff.context.close();
    await cleaner.context.close();
  }
});

// ----- property creation and quote requests -----

test('owner property creation explains missing and invalid fields and saves exactly once', async ({ page }) => {
  const backend = new PartnerFlowBackend();
  await prepareRolePage(page, backend, 'owner');
  await page.goto('/partner/');
  await page.getByRole('button', { name: 'Add property', exact: true }).click();
  await page.getByRole('button', { name: 'Save property', exact: true }).click();
  await expect(page.locator('p[role="alert"]').filter({ hasText: 'Complete the required fields before saving.' })).toContainText('Complete the required fields before saving.');
  expect(backend.writes).toHaveLength(0);

  await page.getByLabel('Property name', { exact: true }).fill('Harbour flat');
  await page.getByLabel('Contact email', { exact: true }).fill('owner-at-example');
  await page.getByRole('button', { name: 'Save property', exact: true }).click();
  await expect(page.locator('p[role="alert"]').filter({ hasText: 'Enter a valid property contact email.' })).toContainText('Enter a valid property contact email.');
  expect(backend.writes).toHaveLength(0);
  await expect(page.getByLabel('Property name', { exact: true })).toHaveValue('Harbour flat');

  await page.getByLabel('Contact email', { exact: true }).fill('owner@example.invalid');
  await page.getByRole('button', { name: 'Save property', exact: true }).click();
  await expect(page.getByText('Property created. Request a quote to enable cleaning requests.', { exact: true })).toBeVisible();
  expect(backend.branches.filter(branch => branch.name === 'Harbour flat')).toHaveLength(1);
  await expect(page.getByRole('article', { name: 'Harbour flat', exact: true }).getByRole('button', { name: 'Request quote', exact: true })).toBeEnabled();
});

test('a property with a quote request cannot be quoted twice and the staff queue shows how long it has waited', async ({ page, browser }, testInfo) => {
  const backend = new PartnerFlowBackend();
  backend.addBranch({ name: 'Forest flat', companyId: 'company-one', quoteRequestedUtc: '2026-11-02T09:00:00Z' });
  backend.addBranch({ name: 'Lake apartment', companyId: 'company-one', quoteRequestedUtc: '2026-10-28T09:00:00Z' });
  const staff = await openActor(browser, testInfo, backend, 'admin');
  await staff.page.goto('/admin/work-queue/?type=quote');
  const queue = staffQueue(staff.page).getByRole('listitem');
  await expect(queue).toHaveCount(2, { timeout: 30000 });
  await expect(queue.nth(0)).toContainText('Lake apartment');
  await expect(queue.nth(0)).toContainText('Waiting since 28 Oct 2026');
  await expect(queue.nth(1)).toContainText('Waiting since 2 Nov 2026');

  await prepareRolePage(page, backend, 'owner');
  await page.goto('/partner/');
  await page.getByRole('tab', { name: 'Properties', exact: true }).click();
  const forest = page.getByRole('article', { name: 'Forest flat', exact: true });
  await expect(forest.getByRole('button', { name: 'Request quote', exact: true })).toBeDisabled();
  await expect(forest.getByText('Quote requested — awaiting staff pricing', { exact: true })).toBeVisible();
  expect(backend.writes.filter(write => write.path.endsWith('/quote-request'))).toHaveLength(0);
  await staff.context.close();
});

// ----- edge cases, each from a seeded state -----

test('a staff offer built on an outdated request is refused and succeeds after reloading', async ({ page, browser }, testInfo) => {
  const backend = new PartnerFlowBackend({ priced: true });
  backend.seedRequest(backend.branches[0], { ...WINDOW, notes: 'Before checkout.' });
  const staff = await openActor(browser, testInfo, backend, 'admin');
  await staffOpenRequests(staff.page);
  await expect(staffItem(staff.page)).toContainText('Needs an employee');

  // Owner changes the instructions while staff still holds version 1.
  await prepareRolePage(page, backend, 'owner');
  await ownerOpenRequests(page);
  await ownerCard(page).getByRole('button', { name: 'Edit request', exact: true }).click();
  await page.getByRole('textbox', { name: 'Cleaning instructions', exact: true }).fill('After checkout, from 15:00.');
  await page.getByRole('button', { name: 'Save cleaning request', exact: true }).click();
  await expect(page.getByText('Cleaning request saved. Staff will arrange an employee.', { exact: true })).toBeVisible();

  await staffArrange(staff.page, 'employee');
  await expect(staffToast(staff.page, 'This request changed. Reload it before making another change.')).toBeVisible();
  await expect(staffPanel(staff.page)).toBeVisible();
  expect(backend.requests[0]).toMatchObject({ status: 'Requested', offeredEmployeeId: null, version: 2 });

  await staffOpenRequests(staff.page);
  await staffArrange(staff.page, 'employee');
  await expect(staffToast(staff.page, /sent to Test Employee/)).toBeVisible();
  expect(backend.writes.filter(write => write.path.endsWith('/offer')).map(write => [write.body.version, write.status])).toEqual([[1, 409], [2, 200]]);
  await staff.context.close();
});

test('rescheduling an offered visit withdraws the employee offer and a stale acceptance is refused', async ({ browser }, testInfo) => {
  const backend = new PartnerFlowBackend({ priced: true });
  backend.seedOffer(backend.seedRequest(backend.branches[0], WINDOW), 'employee');
  const cleaner = await openActor(browser, testInfo, backend, 'employee');
  await cleanerOpenOffers(cleaner.page);
  await expect(cleanerOffer(cleaner.page)).toBeVisible();

  // Staff reschedules while the employee still sees the old offer.
  const staff = await openActor(browser, testInfo, backend, 'admin');
  await staffOpenRequests(staff.page);
  await staffItem(staff.page).getByRole('button', { name: /^Offer cleaning/ }).click();
  await staffPanel(staff.page).getByRole('button', { name: 'Edit or reschedule' }).click();
  await staffPanel(staff.page).getByLabel('From', { exact: true }).fill('2026-12-03');
  await staffPanel(staff.page).getByLabel('To', { exact: true }).fill('2026-12-04');
  await staffPanel(staff.page).getByRole('button', { name: 'Save changes', exact: true }).click();
  await expect(staffItem(staff.page)).toContainText('Needs an employee');
  expect(backend.request(backend.requests[0].id)).toMatchObject({ status: 'Requested', offeredEmployeeId: null, offerId: null });

  // The stale offer can no longer be accepted.
  const offer = cleanerOffer(cleaner.page);
  await offer.getByLabel(`Planned start for ${PROPERTY}`, { exact: true }).fill(PLANNED);
  await offer.getByRole('button', { name: 'Accept cleaning', exact: true }).click();
  await expect(cleaner.page.locator('p[role="alert"]')).toBeVisible();
  expect(backend.requests[0].acceptedEmployeeId).toBeNull();
  await cleaner.page.getByRole('button', { name: 'Refresh offers', exact: true }).click();
  await expect(cleaner.page.getByText('No pending cleaning offers.', { exact: true })).toBeVisible();

  await staff.context.close();
  await cleaner.context.close();
});

test('employee declines with a reason; an over-long reason is refused and the visit returns to staff', async ({ page, browser }, testInfo) => {
  const backend = new PartnerFlowBackend({ priced: true });
  backend.seedOffer(backend.seedRequest(backend.branches[0], WINDOW), 'employee');
  const cleaner = await openActor(browser, testInfo, backend, 'employee');
  const staff = await openActor(browser, testInfo, backend, 'admin');
  await cleanerOpenOffers(cleaner.page);

  await cleanerOffer(cleaner.page).getByLabel('Decline reason (optional)', { exact: true }).fill('x'.repeat(1001));
  await cleanerOffer(cleaner.page).getByRole('button', { name: 'Decline cleaning', exact: true }).click();
  await expect(cleaner.page.locator('p[role="alert"]').filter({ hasText: 'Use at most 1000 characters for the reason.' })).toContainText('Use at most 1000 characters for the reason.');
  await expect(cleanerOffer(cleaner.page)).toBeVisible();

  await cleanerOffer(cleaner.page).getByLabel('Decline reason (optional)', { exact: true }).fill('Already booked that morning.');
  await cleanerOffer(cleaner.page).getByRole('button', { name: 'Decline cleaning', exact: true }).click();
  await expect(cleaner.page.getByRole('status').filter({ hasText: 'Offer declined' })).toBeVisible();
  await expect(cleaner.page.getByText('No pending cleaning offers.', { exact: true })).toBeVisible();
  expect(backend.writes.filter(write => write.path.includes('/decline')).map(write => write.body)).toEqual([
    { version: 2, reason: 'x'.repeat(1001) },
    { version: 2, reason: 'Already booked that morning.' },
  ]);

  await staffOpenRequests(staff.page);
  await expect(staffItem(staff.page)).toContainText('Needs an employee');
  await expect(staffItem(staff.page).getByRole('button', { name: /^Offer cleaning/ })).toBeVisible();
  await prepareRolePage(page, backend, 'owner');
  await ownerOpenRequests(page);
  await expect(ownerCard(page).getByText('Requested', { exact: true })).toBeVisible();
  await staff.context.close();
  await cleaner.context.close();
});

test('an automatic-acceptance employee takes the visit straight away at the time the office planned, and the owner sees it', async ({ page, browser }, testInfo) => {
  const backend = new PartnerFlowBackend({ priced: true });
  backend.seedRequest(backend.branches[0], WINDOW);
  const staff = await openActor(browser, testInfo, backend, 'admin');
  await staffOpenRequests(staff.page);
  const card = await staffOpenOffer(staff.page);
  await card.getByLabel('Employee').selectOption('auto-cleaner');
  await expect(card.locator('.pp-sub')).toContainText('Accepts automatically');
  await card.getByRole('button', { name: 'Send offer to Auto Employee', exact: true }).click();
  await expect(staffToast(staff.page, `Auto Employee accepts work automatically, so ${PROPERTY} (Tue 1 Dec 09:00–10:30) is accepted`)).toBeVisible();
  expect(backend.writes.find(write => write.path.endsWith('/offer'))!.body).toEqual({ version: 1, employeeId: 'auto-cleaner', plannedStartLocal: OFFICE_START });
  expect(backend.requests[0]).toMatchObject({ status: 'Accepted', acceptedEmployeeId: 'auto-cleaner' });
  await expect(staffItem(staff.page)).toHaveCount(0);

  const autoCleaner = await openActor(browser, testInfo, backend, 'autoCleaner');
  await autoCleaner.page.goto('/me/shifts/');
  await chooseEmployeeSection(autoCleaner.page, 'Offers');
  await autoCleaner.page.waitForLoadState('networkidle');
  await expect(autoCleaner.page.getByRole('region', { name: 'Cleaning offers' })).toHaveCount(0);

  await prepareRolePage(page, backend, 'owner');
  await ownerOpenRequests(page);
  await expect(ownerCard(page).getByText('Accepted', { exact: true })).toBeVisible();
  await expect(ownerCard(page).getByText(/Planned: .*09:00/)).toBeVisible();
  await staff.context.close();
  await autoCleaner.context.close();
});

test('a visit that runs past the requested dates cannot be planned by the office and is refused for the employee', async ({ browser }, testInfo) => {
  const backend = new PartnerFlowBackend({ priced: true });
  const request = backend.seedRequest(backend.branches[0], WINDOW);
  const staff = await openActor(browser, testInfo, backend, 'admin');
  await staffOpenRequests(staff.page);
  // The office can only plan the visit on the requested days: the day picker stops at the last one.
  const card = await staffOpenOffer(staff.page);
  await expect(card.locator('.pp-day strong')).toHaveText('Tue 1 Dec');
  await card.getByRole('button', { name: /Next day for/ }).click();
  await expect(card.locator('.pp-day strong')).toHaveText('Wed 2 Dec');
  await expect(card.getByRole('button', { name: /Next day for/ })).toBeDisabled();
  expect(backend.writes).toHaveLength(0);
  await staff.context.close();

  // An offer left open for the employee to time is refused when the visit would run past the dates.
  backend.seedOffer(request, 'employee');
  const cleaner = await openActor(browser, testInfo, backend, 'employee');
  await cleanerOpenOffers(cleaner.page);
  await cleanerOffer(cleaner.page).getByLabel(`Planned start for ${PROPERTY}`, { exact: true }).fill(OVERRUN);
  await cleanerOffer(cleaner.page).getByRole('button', { name: 'Accept cleaning', exact: true }).click();
  await expect(cleaner.page.locator('p[role="alert"]').filter({ hasText: 'The entire visit must fit within the requested dates.' })).toContainText('The entire visit must fit within the requested dates.');
  await expect(cleanerOffer(cleaner.page)).toBeVisible();
  expect(backend.requests[0].status).toBe('Offered');

  await cleanerOffer(cleaner.page).getByLabel(`Planned start for ${PROPERTY}`, { exact: true }).fill('2026-12-01T09:00');
  await cleanerOffer(cleaner.page).getByRole('button', { name: 'Accept cleaning', exact: true }).click();
  await expect(cleaner.page.getByText('No pending cleaning offers.', { exact: true })).toBeVisible();
  expect(backend.requests[0]).toMatchObject({ status: 'Accepted', plannedStartUtc: '2026-12-01T07:00:00.000Z' });
  await cleaner.context.close();
});

test('owner cancels an unaccepted request only after confirming, and the employee loses the offer', async ({ page, browser }, testInfo) => {
  const backend = new PartnerFlowBackend({ priced: true });
  backend.seedOffer(backend.seedRequest(backend.branches[0], WINDOW), 'employee');
  const cleaner = await openActor(browser, testInfo, backend, 'employee');
  await cleanerOpenOffers(cleaner.page);
  await prepareRolePage(page, backend, 'owner');
  await ownerOpenRequests(page);

  // Cancelling asks for confirmation on the card; keeping the request sends nothing.
  await ownerCard(page).getByRole('button', { name: 'Cancel request', exact: true }).click();
  await ownerCard(page).getByRole('button', { name: 'Keep request', exact: true }).click();
  await expect(ownerCard(page).getByText('Offered', { exact: true })).toBeVisible();
  expect(backend.writes.filter(write => write.path.endsWith('/cancel'))).toHaveLength(0);

  await ownerCard(page).getByRole('button', { name: 'Cancel request', exact: true }).click();
  await ownerCard(page).getByLabel('Reason for cancellation', { exact: true }).fill('Owner cancelled travel.');
  await ownerCard(page).getByRole('button', { name: 'Yes, cancel request', exact: true }).click();
  await expect(page.getByText('Request cancelled.', { exact: true })).toBeVisible();
  expect(backend.writes.find(write => write.path.endsWith('/cancel'))!.body).toEqual({ version: expect.any(Number), reason: 'Owner cancelled travel.' });
  await expect(ownerCard(page)).toHaveCount(0);
  await expect(page.getByRole('tab', { name: /^Active requests \(0\)/ })).toBeVisible();
  await ownerOpenCancelled(page);
  await expect(ownerCard(page).getByText('Cancelled', { exact: true })).toBeVisible();
  expect(shape(backend.writes.filter(write => write.path.endsWith('/cancel')))).toEqual(['owner POST partner/requests/<id>/cancel']);

  await cleaner.page.getByRole('button', { name: 'Refresh offers', exact: true }).click();
  await expect(cleaner.page.getByText('No pending cleaning offers.', { exact: true })).toBeVisible();
  await cleaner.context.close();
});

test('a deactivated property blocks the owner from booking it until the office reactivates it', async ({ page, browser }, testInfo) => {
  // Partner operations and its property editor are gone; the office changes a property through the same staff route.
  const backend = new PartnerFlowBackend({ priced: true });
  const staff = await openActor(browser, testInfo, backend, 'admin');
  await staffOpenRequests(staff.page);
  const setActive = (isActive: boolean) => staff.page.evaluate(async ([id, active]) => {
    const response = await fetch(`/api/v1/admin/partner/branches/${id}`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ isActive: active }) });
    return response.status;
  }, [backend.branches[0].id, isActive] as const);
  expect(await setActive(false)).toBe(200);
  expect(backend.writes.at(-1)!.body).toMatchObject({ isActive: false });

  await prepareRolePage(page, backend, 'owner');
  await page.goto('/partner/');
  await expect(page.getByRole('article', { name: PROPERTY, exact: true }).getByRole('button', { name: 'Request cleaning', exact: true })).toBeDisabled();

  expect(await setActive(true)).toBe(200);
  expect(backend.writes.at(-1)!.body).toMatchObject({ isActive: true });
  await page.reload();
  await page.getByRole('tab', { name: 'Properties', exact: true }).click();
  await expect(page.getByRole('article', { name: PROPERTY, exact: true }).getByRole('button', { name: 'Request cleaning', exact: true })).toBeEnabled();
  await staff.context.close();
});

test('a failed acceptance is shown, the offer stays open and a single retry books the visit once', async ({ page, browser }, testInfo) => {
  const backend = new PartnerFlowBackend({ priced: true });
  backend.seedOffer(backend.seedRequest(backend.branches[0], WINDOW), 'employee');
  backend.failNext('POST', /^me\/partner-offers\/.+\/accept$/, 503, 'Temporarily unavailable. Try again.');
  const cleaner = await openActor(browser, testInfo, backend, 'employee');
  await cleanerOpenOffers(cleaner.page);
  await cleanerOffer(cleaner.page).getByLabel(`Planned start for ${PROPERTY}`, { exact: true }).fill(PLANNED);
  await cleanerOffer(cleaner.page).getByRole('button', { name: 'Accept cleaning', exact: true }).click();
  await expect(cleaner.page.locator('p[role="alert"]').filter({ hasText: 'Temporarily unavailable. Try again.' })).toContainText('Temporarily unavailable. Try again.');
  await expect(cleanerOffer(cleaner.page)).toBeVisible();

  await cleanerOffer(cleaner.page).getByRole('button', { name: 'Accept cleaning', exact: true }).click();
  await expect(cleaner.page.getByText('No pending cleaning offers.', { exact: true })).toBeVisible();
  const accepts = backend.writes.filter(write => write.path.endsWith('/accept'));
  expect(accepts.map(write => write.status)).toEqual([503, 200]);
  expect(backend.requests[0]).toMatchObject({ status: 'Accepted', version: 3 });
  await cleaner.context.close();
});

test('a double click on send offer creates one offer', async ({ browser }, testInfo) => {
  const backend = new PartnerFlowBackend({ priced: true });
  backend.seedRequest(backend.branches[0], WINDOW);
  const staff = await openActor(browser, testInfo, backend, 'admin');
  await staffOpenRequests(staff.page);
  const card = await staffOpenOffer(staff.page);
  await card.getByLabel('Employee').selectOption('employee');
  await card.getByRole('button', { name: 'Send offer to Test Employee', exact: true }).dblclick();
  await expect(staffToast(staff.page, /sent to Test Employee/)).toBeVisible();
  await staff.page.waitForLoadState('networkidle');
  expect(backend.writes.filter(write => write.path.endsWith('/offer'))).toHaveLength(1);
  await staff.context.close();
});

test('an employee may accept a visit without a start time, which becomes flexible within the requested dates', async ({ page, browser }, testInfo) => {
  const backend = new PartnerFlowBackend({ priced: true });
  backend.seedOffer(backend.seedRequest(backend.branches[0], WINDOW), 'employee');
  const cleaner = await openActor(browser, testInfo, backend, 'employee');
  await cleanerOpenOffers(cleaner.page);
  await expect(cleanerOffer(cleaner.page).getByText('Accept cleaning saves this start time. Leave it blank to choose any time from 2026-12-01 to 2026-12-02. The visit takes 90 minutes and must finish by the end of 2026-12-02.', { exact: true })).toBeVisible();
  await cleanerOffer(cleaner.page).getByRole('button', { name: 'Accept cleaning', exact: true }).click();
  await expect(cleaner.page.getByRole('status').filter({ hasText: 'Cleaning accepted for Lake apartment. Choose your start any time from 2026-12-01 to 2026-12-02.' })).toBeVisible();
  expect(backend.writes.at(-1)).toMatchObject({ actor: 'employee', body: { version: 2, plannedStartLocal: null } });
  expect(backend.requests[0]).toMatchObject({ status: 'Accepted', plannedStartUtc: null });

  await prepareRolePage(page, backend, 'owner');
  await ownerOpenRequests(page);
  await expect(ownerCard(page).getByText(/Planned: Flexible during the requested dates/)).toBeVisible();
  await cleaner.context.close();
});

test('owner keeps the agreed price when staff reprice the property', async ({ page, browser }, testInfo) => {
  // Repricing an already priced property happens outside the Work queue; the staff pricing route is called directly.
  const backend = new PartnerFlowBackend({ priced: true });
  backend.seedRequest(backend.branches[0], WINDOW);
  await prepareRolePage(page, backend, 'owner');
  const staff = await openActor(browser, testInfo, backend, 'admin');
  await staffOpenRequests(staff.page);
  const status = await staff.page.evaluate(async id => {
    const response = await fetch(`/api/v1/admin/partner/branches/${id}/pricing`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ priceNet: 120, vatRatePercent: 25.5, estimatedDurationMinutes: 90 }) });
    return response.status;
  }, backend.branches[0].id);
  expect(status).toBe(200);

  await ownerOpenRequests(page);
  await expect(ownerCard(page).getByText(/Agreed price €85\.00/)).toBeVisible();
  await page.getByRole('tab', { name: 'Properties', exact: true }).click();
  await expect(page.getByText('€120.00', { exact: false })).toBeVisible();
  await staff.context.close();
});

test('staff never list requests from a company without partner access', async ({ browser }, testInfo) => {
  const backend = new PartnerFlowBackend({ priced: true });
  const other = backend.addBranch({ name: 'Harbour flat', companyId: OTHER_COMPANY.id, priceNet: 60, estimatedDurationMinutes: 60 });
  backend.seedRequest(other, WINDOW);
  backend.seedRequest(backend.branches[0], WINDOW);
  const staff = await openActor(browser, testInfo, backend, 'admin');
  await staffOpenRequests(staff.page);
  // Wait for the owner-company request so the absence check runs after the list has loaded.
  await expect(staffItem(staff.page)).toHaveCount(1);
  await expect(staffItem(staff.page, 'Harbour flat')).toHaveCount(0);
  await staff.context.close();
});

test('employees and owners cannot reach partner operations pages', async ({ page, browser }, testInfo) => {
  const backend = new PartnerFlowBackend({ priced: true });
  backend.seedRequest(backend.branches[0], WINDOW);
  const cleaner = await openActor(browser, testInfo, backend, 'employee');
  await cleaner.page.goto('/partner/');
  await expect(cleaner.page.getByText('Access denied.', { exact: false })).toBeVisible();
  await cleaner.page.goto('/admin/work-queue/');
  await expect(cleaner.page.getByRole('heading', { name: 'Admin access required' })).toBeVisible();
  await expect(cleaner.page.getByRole('article', { name: `${PROPERTY} request`, exact: true })).toHaveCount(0);

  await prepareRolePage(page, backend, 'owner');
  await page.goto('/admin/work-queue/');
  await expect(page.getByRole('heading', { name: 'Admin access required' })).toBeVisible();
  expect(backend.writes).toHaveLength(0);
  await cleaner.context.close();
});

// ----- defaults -----

test('a new employee defaults to automatic approval, and automatic only applies once they can sign in', async ({ page, browser }, testInfo) => {
  const backend = new PartnerFlowBackend({ priced: true });
  backend.seedRequest(backend.branches[0], WINDOW);
  const newcomer = await openActor(browser, testInfo, backend, 'newCleaner');
  await newcomer.page.goto('/account/profile/?tenant=readysetsiivous');
  await expect(newcomer.page.getByRole('checkbox', { name: 'Automatically accept cleaning offers' })).toBeChecked();
  await newcomer.context.close();

  const staff = await openActor(browser, testInfo, backend, 'admin');
  await staffOpenRequests(staff.page);
  const card = await staffOpenOffer(staff.page);
  await card.getByLabel('Employee').selectOption('new-cleaner');
  await expect(card.locator('.pp-sub')).toContainText('Accepts automatically');
  await card.getByLabel('Employee').selectOption('unlinked');
  await expect(card.locator('.pp-sub')).not.toContainText('Accepts automatically');
  await card.getByRole('button', { name: 'Send offer to Ola Pending', exact: true }).click();
  await expect(staffToast(staff.page, /sent to Ola Pending/)).toBeVisible();
  expect(backend.requests[0]).toMatchObject({ status: 'Offered', offeredEmployeeId: 'unlinked' });
  await staff.context.close();
});

