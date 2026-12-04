import { test, expect, type Page } from '@playwright/test';
import { setupAdminMocks } from './admin-helpers';

// B10: a partner books one cleaning, so the property card shows what one cleaning costs. An hourly property shows the
// rate times the estimated hours; a monthly-fee property cannot be booked directly and says to ask the office.
const headers = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Methods': 'GET,POST,PUT,OPTIONS', 'Access-Control-Allow-Headers': 'Authorization,Content-Type' };
const base = { companyId: 'company-one', street: 'Lake road 1', city: 'Tampere', isActive: true, roomCount: 2, bedCount: 3, vatRatePercent: 25.5, estimatedDurationMinutes: 120, pricingReady: true };
const branches = [
  { ...base, id: 'visit', name: 'Visit flat', priceNet: 120, cleaningPriceNet: 120, pricingMode: 'PerOccurrence' },
  { ...base, id: 'hourly', name: 'Hourly flat', priceNet: 35, cleaningPriceNet: 70, pricingMode: 'Hourly' },
  { ...base, id: 'monthly', name: 'Monthly office', priceNet: 800, cleaningPriceNet: null, pricingMode: 'Monthly' },
];

async function partnerSetup(page: Page) {
  await setupAdminMocks(page);
  await page.addInitScript(() => { (window as any).__MOCK_ROLES__ = ['partner']; });
  await page.route(/\/api\/v1\/partner\//, route => {
    const req = route.request(), path = new URL(req.url()).pathname.split('/partner')[1];
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 200, headers });
    if (path === '/me') return route.fulfill({ headers, json: { realm: 'readysetsiivous', person: { id: 'owner', firstName: 'Test', lastName: 'Owner', role: 'partner', isActive: true }, company: { id: 'company-one', name: 'Owner company', isActive: true, isPartnerEnabled: true }, timeZoneId: 'Europe/Helsinki' } });
    if (path === '/branches') return route.fulfill({ headers, json: branches });
    return route.fulfill({ headers, json: [] });
  });
}

test('each property card shows the price of one cleaning with its unit', async ({ page }) => {
  await partnerSetup(page); await page.goto('/partner/');
  const visit = page.getByRole('article', { name: 'Visit flat', exact: true });
  await expect(visit.getByTestId('property-price')).toContainText(/120[.,]00\s*per cleaning/);
  await expect(visit.getByRole('button', { name: 'Request cleaning' })).toBeEnabled();

  const hourly = page.getByRole('article', { name: 'Hourly flat', exact: true });
  await expect(hourly.getByTestId('property-price')).toContainText(/70[.,]00\s*per cleaning/);
  await expect(hourly.getByTestId('property-price')).toContainText(/35[.,]00\s*per hour/);
  await expect(hourly.getByRole('button', { name: 'Request cleaning' })).toBeEnabled();
});

test('a monthly-fee property cannot be booked directly and tells the partner to ask the office', async ({ page }) => {
  await partnerSetup(page); await page.goto('/partner/');
  const monthly = page.getByRole('article', { name: 'Monthly office', exact: true });
  await expect(monthly.getByTestId('property-price')).toContainText(/800[.,]00\s*per month/);
  await expect(monthly.getByText('This property has a monthly fee. Ask the office for the price of an extra cleaning.')).toBeVisible();
  await expect(monthly.getByRole('button', { name: 'Request cleaning' })).toBeDisabled();
  await expect(monthly.getByText('Ready to book')).toHaveCount(0);
});

// U22: the "for this visit only" hint belongs to the cleaning instructions, not to the fixed appointment checkbox.
test('the visit-only hint describes the cleaning instructions field', async ({ page }) => {
  await partnerSetup(page); await page.goto('/partner/');
  await page.getByRole('article', { name: 'Visit flat', exact: true }).getByRole('button', { name: 'Request cleaning' }).click();
  const instructions = page.getByLabel('Cleaning instructions', { exact: true });
  await expect(instructions).toHaveAccessibleDescription('Added after your general instructions, for this visit only.');
  const checkbox = page.getByRole('checkbox', { name: 'Fixed appointment', exact: false });
  await expect(checkbox).not.toHaveAccessibleDescription(/for this visit only/);
});
