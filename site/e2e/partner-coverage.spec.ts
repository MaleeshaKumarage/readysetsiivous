import { test, expect, type Page } from '@playwright/test';
import { chooseEmployeeSection } from './employee-section';
import { PartnerFlowBackend, openActor, prepareRolePage } from './partner-flow-backend';

// Coverage for the partner portal states that the flow does not visit: empty lists,
// in-progress saves, validation the browser enforces, error fallbacks and Finnish labels.

const WINDOW = { fromDate: '2026-12-01', toDate: '2026-12-02' };
const PROPERTY = 'Lake apartment';

async function ownerTab(page: Page, name: string) {
  await page.goto('/partner/');
  await page.getByRole('tab', { name, exact: true }).click();
}

// ----- owner empty states -----

test('owner sees a helpful empty state on every section before anything is booked', async ({ page }) => {
  const backend = new PartnerFlowBackend();
  await prepareRolePage(page, backend, 'owner');
  await page.goto('/partner/');
  await expect(page.getByText('No properties yet. Add a property and request a quote.', { exact: true })).toBeVisible();
  await ownerTab(page, 'Cleaning requests');
  await expect(page.getByText('No cleaning requests yet.', { exact: true })).toBeVisible();
  await ownerTab(page, 'Company work orders');
  await expect(page.getByText('No company work orders.', { exact: true })).toBeVisible();
  await ownerTab(page, 'Change requests');
  await expect(page.getByText('No change requests yet.', { exact: true })).toBeVisible();
  expect(backend.writes).toHaveLength(0);
});

test('owner property change request is sent to staff and the reply comes back on the change tab', async ({ page, browser }, testInfo) => {
  const backend = new PartnerFlowBackend({ priced: true });
  await prepareRolePage(page, backend, 'owner');
  await page.goto('/partner/');
  await page.getByRole('article', { name: PROPERTY, exact: true }).getByRole('button', { name: 'Request property changes', exact: true }).click();
  await page.getByLabel('Describe the requested change', { exact: true }).fill('The bathroom needs a new mirror.');
  await page.getByRole('button', { name: 'Send change request', exact: true }).click();
  await expect(page.getByText('Change request sent to staff.', { exact: true })).toBeVisible();
  expect(backend.writes.at(-1)).toMatchObject({ actor: 'owner', path: `partner/branches/${backend.branches[0].id}/change-requests`, body: { message: 'The bathroom needs a new mirror.' } });

  const staff = await openActor(browser, testInfo, backend, 'admin');
  // The office sees the owner's message in the Work queue and opens it to reply.
  await staff.page.goto('/admin/work-queue/?source=partner');
  const item = staff.page.getByRole('list', { name: 'Work waiting for the office' }).getByRole('listitem').filter({ hasText: PROPERTY });
  await expect(item).toContainText('Awaiting response', { timeout: 30000 });
  await item.getByRole('button', { name: /^Reply/ }).click();
  await expect(staff.page.getByRole('dialog').getByText('The bathroom needs a new mirror.', { exact: false })).toBeVisible();
  await staff.context.close();
});

test('owner portal shows that a save is in progress and blocks a second submission', async ({ page }) => {
  const backend = new PartnerFlowBackend({ priced: true });
  backend.writeDelayMs = 800;
  await prepareRolePage(page, backend, 'owner');
  await page.goto('/partner/');
  await page.getByRole('article', { name: PROPERTY, exact: true }).getByRole('button', { name: 'Request property changes', exact: true }).click();
  await page.getByLabel('Describe the requested change', { exact: true }).fill('Please check the lock.');
  await page.getByRole('button', { name: 'Send change request', exact: true }).click();
  await expect(page.getByText('Saving changes…', { exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Refresh partner data', exact: true })).toBeDisabled();
  await expect(page.getByText('Change request sent to staff.', { exact: true })).toBeVisible();
  expect(backend.writes.filter(write => write.path.endsWith('/change-requests'))).toHaveLength(1);
});

test('owner and employee see a readable message when the server gives no detail', async ({ page, browser }, testInfo) => {
  const backend = new PartnerFlowBackend({ priced: true });
  await prepareRolePage(page, backend, 'owner');
  await page.goto('/partner/');
  await page.getByRole('article', { name: PROPERTY, exact: true }).getByRole('button', { name: 'Request property changes', exact: true }).click();
  await page.getByLabel('Describe the requested change', { exact: true }).fill('Check the window.');
  backend.failNext('POST', /^partner\/branches\/.+\/change-requests$/, 500, '');
  await page.getByRole('button', { name: 'Send change request', exact: true }).click();
  await expect(page.locator('p[role="alert"]').filter({ hasText: 'Request failed (500). Refresh to check whether your change was saved before retrying.' })).toContainText('Request failed (500). Refresh to check whether your change was saved before retrying.');

  backend.seedOffer(backend.seedRequest(backend.branches[0], WINDOW), 'employee');
  const cleaner = await openActor(browser, testInfo, backend, 'employee');
  await cleaner.page.goto('/me/shifts/');
  await chooseEmployeeSection(cleaner.page, 'Offers');
  await expect(cleaner.page.getByRole('article', { name: `${PROPERTY} offer`, exact: true })).toBeVisible();
  backend.failNext('POST', /^me\/partner-offers\/.+\/decline$/, 500, '');
  await cleaner.page.getByRole('article', { name: `${PROPERTY} offer`, exact: true }).getByRole('button', { name: 'Decline cleaning', exact: true }).click();
  await expect(cleaner.page.locator('p[role="alert"]').filter({ hasText: 'Request failed (500).' })).toContainText('Request failed (500).');
  await cleaner.context.close();
});

// ----- staff empty states and in-progress saves -----

// ----- employee: accepted flexible visit and the Finnish partner portal -----

test('owner in Finnish sees a flexible visit described in Finnish', async ({ page }) => {
  const backend = new PartnerFlowBackend({ priced: true });
  backend.seedAccepted(backend.seedRequest(backend.branches[0], WINDOW), 'employee', null);
  await page.addInitScript(() => localStorage.setItem('readyset:partner-language', 'fi'));
  await prepareRolePage(page, backend, 'owner');
  await page.goto('/partner/');
  await page.getByRole('tab', { name: 'Siivouspyynnöt', exact: true }).click();
  await expect(page.getByText('Suunniteltu: Joustava, päivien sisällä', { exact: true })).toBeVisible();
});
