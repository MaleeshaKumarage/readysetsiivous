import { test, expect, type Page } from '@playwright/test';

// U7: the signing link sent from the office opens /fi/sign. The page and its signature pad speak the link's language.
const headers = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*', 'Access-Control-Allow-Methods': '*' };

async function mockAgreement(page: Page) {
  await page.route(/\/api\/v1\/public\/[^/]+\/agreements\/[^/]+\/file/, route => route.fulfill({ headers, contentType: 'application/pdf', body: '%PDF-1.4' }));
  await page.route(/\/api\/v1\/public\/[^/]+\/agreements\/[^/]+$/, route => route.fulfill({ headers, json: { title: 'Siivoussopimus', status: 'Sent', active: true, totalSigners: 2, signedCount: 0, completed: false, signed: false } }));
}

test('the Finnish signing page is in Finnish, including the signature pad and its checks', async ({ page }) => {
  await mockAgreement(page);
  await page.goto('/fi/sign/?token=abc');
  await expect(page.getByRole('heading', { name: 'Siivoussopimus' })).toBeVisible();
  await expect(page.getByText('0/2 allekirjoittanut')).toBeVisible();
  await expect(page.getByLabel('Koko nimi')).toHaveAttribute('placeholder', 'Koko nimesi');
  await expect(page.getByRole('tab', { name: 'Piirrä' })).toBeVisible();
  await expect(page.getByRole('tab', { name: 'Kirjoita' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Tyhjennä allekirjoitus' })).toBeVisible();
  await page.getByRole('button', { name: 'Allekirjoita', exact: true }).click();
  await expect(page.getByText('Kirjoita koko nimesi.')).toBeVisible();
  await expect(page.getByText('Sign', { exact: true })).toHaveCount(0);
});

test('the Swedish signing page is in Swedish and the English one stays English', async ({ page }) => {
  await mockAgreement(page);
  await page.goto('/sv/sign/?token=abc');
  await expect(page.getByRole('button', { name: 'Signera', exact: true })).toBeVisible();
  await expect(page.getByLabel('Fullständigt namn')).toBeVisible();
  await page.goto('/en/sign/?token=abc');
  await expect(page.getByRole('button', { name: 'Sign', exact: true })).toBeVisible();
  await expect(page.getByLabel('Full name')).toBeVisible();
});

test('an unknown signing link says so in Finnish', async ({ page }) => {
  await page.route(/\/api\/v1\/public\/[^/]+\/agreements\/[^/]+$/, route => route.fulfill({ headers, status: 404, json: {} }));
  await page.goto('/fi/sign/?token=missing');
  await expect(page.getByRole('heading', { name: 'Linkkiä ei löytynyt' })).toBeVisible();
});
