import { test, expect } from '@playwright/test';
import { chooseEmployeeSection } from './employee-section';
import { OWNER_COMPANY, PartnerFlowBackend, openActor, prepareRolePage } from './partner-flow-backend';

// Deep cleaning is visible to every role that books, staffs or does the visit.

const WINDOW = { fromDate: '2026-12-01', toDate: '2026-12-02' };

function pricedBackend() {
  const backend = new PartnerFlowBackend();
  const branch = backend.addBranch({ name: 'Lake apartment', companyId: OWNER_COMPANY.id, priceNet: 85, estimatedDurationMinutes: 90 });
  return { backend, branch };
}

test('the employee sees Deep cleaning on the visit offer', async ({ page, browser }, testInfo) => {
  const { backend, branch } = pricedBackend();
  const request = backend.seedRequest(branch, WINDOW);
  request.cleaningType = 'Deep';
  backend.seedOffer(request, 'employee', null);
  const cleaner = await openActor(browser, testInfo, backend, 'employee');
  try {
    await cleaner.page.goto('/me/shifts/');
    await chooseEmployeeSection(cleaner.page, 'Offers');
    const offer = cleaner.page.getByRole('article', { name: 'Lake apartment offer', exact: true });
    await expect(offer.getByTestId('offer-cleaning-type')).toHaveText('Deep cleaning');
  } finally { await cleaner.context.close(); }
  void page;
});

test('the owner request form explains how to book one exact time', async ({ page }) => {
  const backend = new PartnerFlowBackend();
  backend.addBranch({ name: 'Lake apartment', companyId: OWNER_COMPANY.id, priceNet: 85, estimatedDurationMinutes: 90 });
  await prepareRolePage(page, backend, 'owner');
  await page.goto('/partner/');
  await page.getByRole('article', { name: 'Lake apartment', exact: true }).getByRole('button', { name: 'Request cleaning', exact: true }).click();
  await expect(page.getByText('Choose the first and last day the cleaning can happen. To book one exact time, tick Fixed appointment, pick that day and enter its start time.', { exact: true })).toBeVisible();
});

test('the owner sees the Deep price frozen on the request and the total under the agreed price', async ({ page }) => {
  const { backend, branch } = pricedBackend();
  const deep = backend.seedRequest(branch, WINDOW);
  deep.cleaningType = 'Deep';
  deep.deepSurchargeNet = 20;
  await prepareRolePage(page, backend, 'owner');
  await page.goto('/partner/');
  await page.getByRole('tab', { name: 'Cleaning requests', exact: true }).click();
  await expect(page.getByTestId('owner-deep-breakdown')).toHaveText('Deep cleaning surcharge €20.00 excl. VAT · Total €105.00 excl. VAT');
});

test('the employee sees Super deep cleaning on the visit offer', async ({ page, browser }, testInfo) => {
  const { backend, branch } = pricedBackend();
  const request = backend.seedRequest(branch, WINDOW);
  request.cleaningType = 'SuperDeep';
  backend.seedOffer(request, 'employee', null);
  const cleaner = await openActor(browser, testInfo, backend, 'employee');
  try {
    await cleaner.page.goto('/me/shifts/');
    await chooseEmployeeSection(cleaner.page, 'Offers');
    const offer = cleaner.page.getByRole('article', { name: 'Lake apartment offer', exact: true });
    await expect(offer.getByTestId('offer-cleaning-type')).toHaveText('Super deep cleaning');
  } finally { await cleaner.context.close(); }
  void page;
});

test('the owner sees the Super deep price frozen on the request and the total under the agreed price', async ({ page }) => {
  const { backend, branch } = pricedBackend();
  const superDeep = backend.seedRequest(branch, WINDOW);
  superDeep.cleaningType = 'SuperDeep';
  superDeep.deepSurchargeNet = 35;
  await prepareRolePage(page, backend, 'owner');
  await page.goto('/partner/');
  await page.getByRole('tab', { name: 'Cleaning requests', exact: true }).click();
  await expect(page.getByTestId('owner-deep-breakdown')).toHaveText('Super deep cleaning surcharge €35.00 excl. VAT · Total €120.00 excl. VAT');
  await expect(page.getByText('Cleaning type: Super deep', { exact: true })).toBeVisible();
});

test('a Normal request on the owner card shows no surcharge line', async ({ page }) => {
  const { backend, branch } = pricedBackend();
  backend.seedRequest(branch, WINDOW);
  await prepareRolePage(page, backend, 'owner');
  await page.goto('/partner/');
  await page.getByRole('tab', { name: 'Cleaning requests', exact: true }).click();
  await expect(page.getByText('Agreed price').first()).toBeVisible();
  await expect(page.getByTestId('owner-deep-breakdown')).toHaveCount(0);
});

test('an employee offer with a set time says it is fixed and how to decline', async ({ page, browser }, testInfo) => {
  const { backend, branch } = pricedBackend();
  const request = backend.seedRequest(branch, WINDOW);
  backend.seedOffer(request, 'employee', '2026-12-01T10:00');
  const cleaner = await openActor(browser, testInfo, backend, 'employee');
  try {
    await cleaner.page.goto('/me/shifts/');
    await chooseEmployeeSection(cleaner.page, 'Offers');
    const offer = cleaner.page.getByRole('article', { name: 'Lake apartment offer', exact: true });
    await expect(offer.getByTestId('offer-fixed-time')).toContainText('Fixed time:');
    await expect(offer.getByText('If you cannot attend, decline with a reason', { exact: false })).toBeVisible();
    await expect(offer.getByLabel(/^Planned start for/)).toHaveCount(0);
  } finally { await cleaner.context.close(); }
  void page;
});

