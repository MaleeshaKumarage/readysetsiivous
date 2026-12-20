import { test, expect, type Page } from '@playwright/test';
import { setupAdminMocks } from './admin-helpers';
import type { MyShiftOccurrence } from '../src/lib/meApi';

const headers = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Methods': 'GET,OPTIONS', 'Access-Control-Allow-Headers': 'Authorization,Content-Type' };
function shift(id: string, shiftName: string, startUtc: string, completed = false, isDeleted = false): MyShiftOccurrence {
  const endUtc = new Date(Date.parse(startUtc) + 7200000).toISOString();
  return { shiftId: id, shiftName, startUtc, endUtc, timeZoneId: 'Europe/Helsinki', isDeleted,
    form: completed ? { id: `form-${id}`, shiftId: id, shiftName, employeeId: 'self', employeeName: 'Employee', templateId: 'template', templateTitle: 'Activities',
      shiftOccurrenceUtc: startUtc, shiftOccurrenceEndUtc: endUtc, token: 'self-token', items: [{ itemText: 'Corridor', isChecked: true }],
      photoUrls: [], isSubmitted: true, startedAtUtc: startUtc, endedAtUtc: endUtc, submittedUtc: endUtc, createdUtc: startUtc } : null };
}

async function calendar(page: Page) {
  await setupAdminMocks(page);
  await page.clock.install({ time: new Date('2026-10-17T12:00:00Z') });
  const state = { failEarlier: false, holdPast: null as Promise<void> | null, calls: [] as { view: string; cursor: string | null; from: string | null; to: string | null }[] };
  await page.route(/\/api\/v1\/me\/shifts\/calendar\?/, async route => {
    if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 200, headers });
    const url = new URL(route.request().url()); const view = url.searchParams.get('view')!; const cursor = url.searchParams.get('cursor');
    state.calls.push({ view, cursor, from: url.searchParams.get('from'), to: url.searchParams.get('to') });
    if (view === 'past' && state.holdPast) await state.holdPast;
    if (view === 'past' && cursor && state.failEarlier) return route.fulfill({ status: 503, headers });
    const occurrences = view === 'today' ? [shift('today', 'Today cleaning', '2026-10-17T08:00:00Z')]
      : view === 'future' ? cursor ? [shift('later', 'Later cleaning', '2026-11-20T08:00:00Z')]
        : [shift('soon', 'Upcoming cleaning', '2026-10-20T08:00:00Z'), shift('next-month', 'Next month cleaning', '2026-11-03T08:00:00Z')]
      : cursor ? [shift('older', 'Older recorded work', '2026-09-10T08:00:00Z', true)]
        : [shift('gym', 'Past gym', '2026-10-16T12:00:00Z', true), shift('corridor', 'Past corridor', '2026-10-16T08:00:00Z', true, true),
          shift('thursday', 'Previous day', '2026-10-15T08:00:00Z', true), shift('old-week', 'Previous week', '2026-10-08T08:00:00Z', true, true)];
    const detachedStarted = occurrences.find(item => item.shiftId === 'old-week');
    if (detachedStarted?.form) detachedStarted.form.isSubmitted = false;
    return route.fulfill({ headers, json: { occurrences, timeZoneId: 'Europe/Helsinki',
      fromLocalDate: view === 'past' ? cursor ? '2026-08-16' : '2026-09-16' : view === 'future' ? cursor ?? '2026-10-18' : '2026-10-17',
      toLocalDate: view === 'past' ? cursor ?? '2026-10-17' : view === 'future' ? cursor ? '2026-12-19' : '2026-11-18' : '2026-10-18' } });
  });
  return state;
}

test('Today is default; past weeks show daily counts while folded, with only one week and day open', async ({ page }, testInfo) => {
  await calendar(page); await page.goto('/me/shifts/');
  await expect(page.getByRole('tab', { name: 'Today', exact: true })).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByRole('heading', { name: 'Today cleaning' })).toBeVisible();
  await page.getByRole('tab', { name: 'Past', exact: true }).click();
  const recent = page.getByTestId('shift-week-2026-10-12'); const older = page.getByTestId('shift-week-2026-10-05');
  await expect(recent.getByRole('button', { name: /Week of/ })).toHaveAttribute('aria-expanded', 'false');
  await expect(recent.getByRole('button', { name: /16\/10\/2026 Friday.*2 work orders/ })).toBeVisible();
  expect(await page.locator('[data-testid^="shift-week-"]').evaluateAll(nodes => nodes.map(node => node.getAttribute('data-testid'))))
    .toEqual(['shift-week-2026-10-12', 'shift-week-2026-10-05']);
  await recent.getByRole('button', { name: /16\/10\/2026 Friday.*2 work orders/ }).click();
  await expect(page.getByRole('heading', { name: 'Past gym' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Past corridor' })).toBeVisible();
  await expect(recent.getByText('Deleted work order · historical record')).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath('past-calendar.png'), fullPage: true });
  await recent.getByRole('button', { name: /15\/10\/2026 Thursday.*1 work order/ }).click();
  await expect(page.getByRole('heading', { name: 'Past corridor' })).toHaveCount(0);
  await expect(page.getByRole('heading', { name: 'Previous day' })).toBeVisible();
  const olderDay = older.getByRole('button', { name: /08\/10\/2026 Thursday.*1 work order/ });
  // The newer week is still settling after its expansion, so the older day can move under the pointer.
  // Scroll it into view, then wait until its box is unchanged between two checks before clicking.
  await olderDay.scrollIntoViewIfNeeded();
  let previousBox = '';
  await expect.poll(async () => {
    const box = JSON.stringify(await olderDay.boundingBox());
    const settled = box === previousBox;
    previousBox = box;
    return settled;
  }, { timeout: 10_000 }).toBe(true);
  try {
    await olderDay.click({ timeout: 10_000 });
  } catch (failure) {
    // Diagnostic for a CI-only pointer overlap: keep a screenshot and the boxes involved so the layout cause can be read from the report.
    await testInfo.attach('overlap-screenshot.png', { body: await page.screenshot({ fullPage: true }), contentType: 'image/png' });
    const layout = await page.evaluate(() => {
      const box = (element: Element | null) => { if (!element) return null; const r = element.getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height }; };
      const day = [...document.querySelectorAll('button[aria-controls^="day-"]')].find(b => (b.getAttribute('aria-label') ?? '').startsWith('08/10/2026')) ?? null;
      const center = day ? day.getBoundingClientRect() : null;
      const hit = center ? document.elementFromPoint(center.x + center.width / 2, center.y + center.height / 2) : null;
      return {
        viewport: { w: window.innerWidth, h: window.innerHeight, dpr: window.devicePixelRatio },
        olderDay: box(day),
        recentSection: box(document.querySelector('[data-testid="shift-week-2026-10-12"]')),
        olderSection: box(document.querySelector('[data-testid="shift-week-2026-10-05"]')),
        hitTag: hit?.tagName, hitClass: (hit?.className ?? '').toString().slice(0, 160), hitText: (hit?.textContent ?? '').slice(0, 80),
      };
    });
    console.log('OVERLAP_LAYOUT ' + JSON.stringify(layout));
    await testInfo.attach('overlap-layout.json', { body: JSON.stringify(layout, null, 2), contentType: 'application/json' });
    throw failure;
  }
  await expect(recent.getByRole('button', { name: /Week of/ })).toHaveAttribute('aria-expanded', 'false');
  await expect(page.getByRole('region', { name: /^Work orders on / })).toHaveCount(1);
  await expect(page.getByText('In progress', { exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Start', exact: true })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Add work order photos' })).toHaveCount(0);
  await older.getByRole('button', { name: /Week of/ }).click();
  await expect(page.getByRole('region', { name: /^Work orders on / })).toHaveCount(0);
  await expect(older.getByRole('button', { name: /08\/10\/2026 Thursday.*1 work order/ })).toBeVisible();
  await page.getByRole('tab', { name: 'Future', exact: true }).click();
  await expect.poll(() => page.locator('[data-testid^="shift-week-"]').evaluateAll(nodes => nodes.map(node => node.getAttribute('data-testid'))))
    .toEqual(['shift-week-2026-10-19', 'shift-week-2026-11-02']);
  const upcoming = page.getByRole('button', { name: /20\/10\/2026 Tuesday.*1 work order/ });
  await expect(upcoming.getByText('20/10/2026 Tuesday', { exact: true })).toBeVisible();
  await expect(upcoming.getByText('1 work order', { exact: true })).toBeVisible();
  const future = page.getByTestId('shift-week-2026-11-02');
  await future.getByRole('button', { name: /03\/11\/2026 Tuesday.*1 work order/ }).click();
  await expect(page.getByRole('heading', { name: 'Next month cleaning' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Start', exact: true })).toBeDisabled();
});

test('calendar loads earlier and later pages, retains history on failure, and retries the same cursor', async ({ page }) => {
  const state = await calendar(page); await page.goto('/me/shifts/');
  await page.getByRole('tab', { name: 'Past', exact: true }).click();
  state.failEarlier = true;
  await page.getByRole('button', { name: 'Load earlier work orders' }).click();
  await expect(page.getByRole('alert', { name: 'Work order error' })).toContainText('Could not load your work orders.');
  await expect(page.getByTestId('shift-week-2026-10-12')).toBeVisible();
  state.failEarlier = false;
  await page.getByRole('button', { name: 'Load earlier work orders' }).click();
  await expect(page.getByTestId('shift-week-2026-09-07')).toBeVisible();
  expect(state.calls.filter(call => call.cursor === '2026-09-16')).toHaveLength(2);
  await page.getByRole('tab', { name: 'Future', exact: true }).click();
  await page.getByRole('button', { name: 'Load later work orders' }).click();
  await expect(page.getByTestId('shift-week-2026-11-16')).toBeVisible();
  expect(state.calls.at(-1)).toEqual({ view: 'future', cursor: '2026-11-18', from: null, to: null });
});

test('future days and visits run nearest first even when the API returns them out of order', async ({ page }) => {
  await calendar(page);
  await page.route(/\/api\/v1\/me\/shifts\/calendar\?/, route => route.fulfill({ headers, json: {
    timeZoneId: 'Europe/Helsinki', fromLocalDate: '2026-10-18', toLocalDate: '2026-11-18',
    occurrences: [shift('late', 'Afternoon visit', '2026-10-20T12:00:00Z'),
      shift('next-day', 'Wednesday visit', '2026-10-21T08:00:00Z'),
      shift('early', 'Morning visit', '2026-10-20T08:00:00Z')],
  } }));
  await page.goto('/me/shifts/');
  await page.getByRole('tab', { name: 'Future', exact: true }).click();
  const week = page.getByTestId('shift-week-2026-10-19');
  await expect(week.getByLabel('Daily work order counts').getByRole('button').first()).toHaveAccessibleName('20/10/2026 Tuesday · 2 work orders');
  await week.getByRole('button', { name: /Week of/ }).click();
  await expect(page.getByRole('region', { name: 'Work orders on 2026-10-20' }).getByRole('heading')).toHaveText(['Morning visit', 'Afternoon visit']);
});

test('a delayed past response cannot replace the selected future calendar and tabs support keyboard navigation', async ({ page }) => {
  const state = await calendar(page); let release!: () => void;
  state.holdPast = new Promise(resolve => { release = resolve; });
  await page.goto('/me/shifts/'); await expect(page.getByRole('heading', { name: 'Today cleaning' })).toBeVisible();
  await page.getByRole('tab', { name: 'Today', exact: true }).focus();
  await page.keyboard.press('ArrowLeft'); await expect(page.getByRole('tab', { name: 'Past', exact: true })).toBeFocused();
  await page.keyboard.press('End');
  await expect(page.getByTestId('shift-week-2026-11-02')).toBeVisible();
  release();
  await expect(page.getByRole('tab', { name: 'Future', exact: true })).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByTestId('shift-week-2026-10-12')).toHaveCount(0);
  await page.keyboard.press('ArrowLeft');
  await expect(page.getByRole('tab', { name: 'Today', exact: true })).toBeFocused();
  await page.keyboard.press('ArrowRight');
  await expect(page.getByRole('tab', { name: 'Future', exact: true })).toBeFocused();
  await page.keyboard.press('Home');
  await expect(page.getByRole('tab', { name: 'Past', exact: true })).toBeFocused();
  await expect(page.getByTestId('shift-week-2026-10-12')).toBeVisible();
});

test('Past tab filters completed visits by from and to dates, and clearing returns to the default window', async ({ page }) => {
  const state = await calendar(page); await page.goto('/me/shifts/');
  await page.getByRole('tab', { name: 'Past', exact: true }).click();
  await expect(page.getByTestId('shift-week-2026-10-12')).toBeVisible();
  await page.getByLabel('From date', { exact: true }).fill('2026-10-10');
  await page.getByLabel('To date', { exact: true }).fill('2026-10-16');
  await expect.poll(() => state.calls.at(-1)).toEqual({ view: 'past', cursor: null, from: '2026-10-10', to: '2026-10-16' });
  await expect(page.getByRole('button', { name: 'Load earlier work orders', exact: true })).toHaveCount(0);
  await page.getByRole('button', { name: 'Clear dates', exact: true }).click();
  await expect.poll(() => state.calls.at(-1)).toEqual({ view: 'past', cursor: null, from: null, to: null });
  await expect(page.getByLabel('From date', { exact: true })).toHaveValue('');
});

// U27: on a phone the day chips sit under the week heading and wrap, so every day stays on screen inside its card.
test('every day chip of a busy week stays inside its card on the screen', async ({ page }) => {
  await calendar(page);
  await page.route(/\/api\/v1\/me\/shifts\/calendar\?/, route => route.fulfill({ headers, json: {
    timeZoneId: 'Europe/Helsinki', fromLocalDate: '2026-10-18', toLocalDate: '2026-11-18',
    occurrences: ['2026-10-19', '2026-10-20', '2026-10-21', '2026-10-22', '2026-10-23'].map((day, i) => shift(`d${i}`, `Visit ${i}`, `${day}T08:00:00Z`)),
  } }));
  await page.goto('/me/shifts/');
  await page.getByRole('tab', { name: 'Future', exact: true }).click();
  const week = page.getByTestId('shift-week-2026-10-19');
  const chips = week.getByLabel('Daily work order counts').getByRole('button');
  await expect(chips).toHaveCount(5);
  const card = (await week.boundingBox())!;
  for (const chip of await chips.all()) {
    const box = (await chip.boundingBox())!;
    expect(box.x).toBeGreaterThanOrEqual(card.x);
    expect(box.x + box.width).toBeLessThanOrEqual(card.x + card.width + 0.5);
  }
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});
