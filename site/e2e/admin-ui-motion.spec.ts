import { test, expect, type Page } from '@playwright/test';
import { setupWorkQueue } from './work-queue-fixture';
import { setupScheduler, column } from './scheduler-fixture';

// Motion in the office tools: the Work queue side panel slides in and out, a held time block follows the pointer and
// settles onto the 15-minute grid when let go, and a visit dropped in the Scheduler shows in its new place at once.

const list = (page: Page) => page.getByRole('list', { name: 'Work waiting for the office' });
const panels = (page: Page) => page.locator('.work-queue aside.drawer');

async function openQueue(page: Page) {
  await page.goto('/admin/work-queue/');
  await expect(list(page).getByRole('listitem').first()).toBeVisible({ timeout: 30000 });
}
const animationNames = (page: Page) => panels(page).first().evaluate(el => el.getAnimations().map(a => (a as CSSAnimation).animationName));

test('the side panel slides in, slides out when closed, and opening another row cuts the exit short', async ({ page }) => {
  await setupWorkQueue(page);
  await openQueue(page);
  await list(page).getByRole('button', { name: /Assign cleaning Kallio flat/ }).click();
  await expect(page.getByRole('dialog')).toBeVisible();
  expect(await animationNames(page)).toContain('wq-drawer-in');
  await panels(page).first().evaluate(el => Promise.all(el.getAnimations().map(a => a.finished)));

  await page.keyboard.press('Escape');
  // At once the panel is no longer a dialog anyone can use; it is still on screen, sliding out.
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(panels(page)).toHaveCount(1);
  await expect(panels(page)).toHaveAttribute('aria-hidden', 'true');
  expect(await animationNames(page)).toContain('wq-drawer-out');
  await expect(panels(page)).toHaveCount(0);

  // Close, then open another row during the exit: only the new panel remains, and it takes focus.
  await list(page).getByRole('button', { name: /Assign cleaning Kallio flat/ }).click();
  await expect(page.getByRole('dialog')).toBeVisible();
  await page.getByRole('dialog').getByRole('button', { name: 'Close', exact: true }).click();
  const second = list(page).getByRole('listitem').nth(1).getByRole('button').last();
  await second.click();
  await expect(page.getByRole('dialog')).toHaveCount(1);
  await expect(panels(page)).toHaveCount(1);
  await expect(page.getByRole('dialog').getByRole('button', { name: 'Close', exact: true })).toBeFocused();
});

test('with reduce motion on, the side panel appears and goes without sliding', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await setupWorkQueue(page);
  await openQueue(page);
  await list(page).getByRole('button', { name: /Assign cleaning Kallio flat/ }).click();
  await expect(page.getByRole('dialog')).toBeVisible();
  expect(await animationNames(page)).toEqual([]);
  await page.keyboard.press('Escape');
  await expect(panels(page)).toHaveCount(0, { timeout: 100 });
});

test('a held time block follows the pointer, then settles onto the 15-minute grid when let go', async ({ page, isMobile }) => {
  test.skip(isMobile, 'Phones move the block by tapping the bar; the settle on tap is covered below.');
  await setupWorkQueue(page);
  await openQueue(page);
  await list(page).getByRole('button', { name: /Assign cleaning Kallio flat/ }).click();
  const dialog = page.getByRole('dialog');
  await dialog.evaluate(el => Promise.all(el.getAnimations().map(a => a.finished)));
  const bar = dialog.getByTestId('day-bar');
  const block = dialog.getByRole('slider', { name: /Time for/ });
  const box = (await bar.boundingBox())!;
  const from = (await block.boundingBox())!;
  const hour = box.width / 24;
  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
  await page.mouse.down();
  // Move by 2 h 05 min: the block is held exactly under the pointer, off the 15-minute grid.
  await page.mouse.move(from.x + from.width / 2 + hour * (125 / 60), from.y + from.height / 2, { steps: 5 });
  await expect(block).toHaveClass(/held/);
  const held = (await block.boundingBox())!;
  expect(Math.abs(held.x - (from.x + hour * (125 / 60)))).toBeLessThan(2);
  // The time it will save is already the snapped one.
  const startBefore = Number(await block.getAttribute('aria-valuenow'));
  await page.mouse.up();
  await expect(block).not.toHaveClass(/held/);
  // It settles onto 2 h 00 min later, and the saved time matches what it shows.
  await expect.poll(async () => Math.round(((await block.boundingBox())!.x - box.x) / hour * 4) / 4, { timeout: 2000 })
    .toBe(startBefore);
  await expect.poll(async () => Math.abs((await block.boundingBox())!.x - (box.x + startBefore * hour)), { timeout: 2000 }).toBeLessThan(1.5);
});

test('tapping the bar moves the block with a short settle instead of a jump', async ({ page }) => {
  await setupWorkQueue(page);
  await openQueue(page);
  await list(page).getByRole('button', { name: /Assign cleaning Kallio flat/ }).click();
  const dialog = page.getByRole('dialog');
  await dialog.evaluate(el => Promise.all(el.getAnimations().map(a => a.finished)));
  const block = dialog.getByRole('slider', { name: /Time for/ });
  expect(await block.evaluate(el => getComputedStyle(el).transitionProperty)).toContain('left');
  const bar = dialog.getByTestId('day-bar');
  const box = (await bar.boundingBox())!;
  await bar.click({ position: { x: box.width * (18 / 24), y: box.height / 2 } });
  await expect(block).toHaveAttribute('aria-valuetext', /^1[67]:/);
});

test.describe('Scheduler drop', () => {
  test.skip(({ isMobile }) => isMobile, 'Drag and drop is off on phones.');
  test.use({ viewport: { width: 1400, height: 1400 } });

  const holdWrites = async (page: Page) => {
    let release!: () => void;
    const held = new Promise<void>(resolve => { release = resolve; });
    await page.route(/\/api\/v1\/admin\//, async route => {
      if (route.request().method() !== 'GET' && route.request().method() !== 'OPTIONS') await held;
      await route.fallback();
    });
    return () => release();
  };
  const hietaniemi = (page: Page, name: string) => column(page, name).getByRole('button', { name: /^Hietaniemi office/ });

  test('a dropped visit shows in its new column at once while the change saves', async ({ page }) => {
    const state = await setupScheduler(page);
    const release = await holdWrites(page);
    await hietaniemi(page, 'Ville Rantanen').dragTo(column(page, 'Minna Salo'), { sourcePosition: { x: 20, y: 2 }, targetPosition: { x: 40, y: 300 } });
    // Before the server answers, the visit is already in Minna's column, marked as just placed.
    await expect(hietaniemi(page, 'Minna Salo')).toHaveClass(/blk-placed/);
    await expect(hietaniemi(page, 'Ville Rantanen')).toHaveCount(0);
    expect(state.saved).toHaveLength(0);
    release();
    await expect.poll(() => state.saved.length).toBeGreaterThan(0);
    // Once saved, the reloaded schedule takes over (this mock does not move the visit) and nothing is marked as placed.
    await expect(page.locator('.blk-placed')).toHaveCount(0, { timeout: 10000 });
  });

  test('a refused drop puts the visit back where it was', async ({ page }) => {
    await setupScheduler(page);
    await page.route(/\/api\/v1\/admin\//, route => ['GET', 'OPTIONS'].includes(route.request().method()) ? route.fallback()
      : route.fulfill({ status: 409, headers: { 'Access-Control-Allow-Origin': '*' }, json: { title: 'The roster changed.' } }));
    await hietaniemi(page, 'Ville Rantanen').dragTo(column(page, 'Minna Salo'), { sourcePosition: { x: 20, y: 2 }, targetPosition: { x: 40, y: 300 } });
    await expect(page.getByRole('status')).toBeVisible();
    await expect(hietaniemi(page, 'Ville Rantanen')).toBeVisible();
    await expect(hietaniemi(page, 'Minna Salo')).toHaveCount(0);
  });
});
