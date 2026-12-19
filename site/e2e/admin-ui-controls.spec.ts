import { test, expect, type Locator, type Page } from '@playwright/test';
import { setupWorkQueue } from './work-queue-fixture';
import { setupScheduler } from './scheduler-fixture';

// Work queue and Scheduler controls look and respond like the Mantine fields and buttons on the other office pages.

const css = (locator: Locator, property: string) => locator.evaluate((el, name) => getComputedStyle(el).getPropertyValue(name), property);

async function expectMantineSelect(page: Page, select: Locator) {
  await expect(select).toBeVisible();
  expect(await css(select, 'appearance')).toBe('none');
  expect(await css(select, 'background-image')).toContain('svg');
  expect(await css(select, 'border-top-left-radius')).toBe('8px');
  await select.focus();
  await page.keyboard.press('Tab'); await page.keyboard.press('Shift+Tab');
  await expect(select).toBeFocused();
  expect(await css(select, 'box-shadow')).not.toBe('none');
}

test('Work queue filters have bold labels, a chevron select and a focus ring like the other office fields', async ({ page }) => {
  await setupWorkQueue(page);
  await page.goto('/admin/work-queue/');
  const source = page.getByRole('combobox', { name: 'Source' });
  await expectMantineSelect(page, source);
  const label = page.locator('label.field').filter({ has: source });
  expect(Number(await css(label, 'font-weight'))).toBe(600);
  // The chosen value stays a normal-weight value, and the native picker still works.
  expect(Number(await css(source, 'font-weight'))).toBe(400);
  const options = await source.locator('option').allTextContents();
  await source.selectOption({ label: options[1] });
  await expect(source).not.toHaveValue('all');
});

test('Scheduler buttons respond to a press and the employee picker matches the office fields', async ({ page, isMobile }) => {
  await setupScheduler(page);
  const today = page.getByRole('button', { name: 'Today', exact: true });
  expect(await css(today, 'transition-property')).toContain('transform');
  await expectMantineSelect(page, page.getByRole('combobox', { name: 'Employees' }));
  if (isMobile) {
    // On a phone the employee picker spans the row instead of sitting indented on the right.
    const box = (await page.getByRole('combobox', { name: 'Employees' }).boundingBox())!;
    const viewport = page.viewportSize()!;
    expect(box.x).toBeLessThan(24);
    expect(box.width).toBeGreaterThan(viewport.width * 0.4);
  }
});

test('the Scheduler help says to tap on a phone and to drag with a mouse', async ({ page, isMobile }) => {
  await setupScheduler(page);
  const help = page.locator('.scheduler header .note');
  if (isMobile) {
    await expect(help).toContainText('Tap a visit for its details and work times');
    await expect(help).not.toContainText('Drag a visit');
  } else {
    await expect(help).toContainText('Drag a visit to change its time or assignee.');
  }
});
