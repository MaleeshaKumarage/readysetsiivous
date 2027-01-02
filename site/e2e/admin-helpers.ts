import { test as baseTest, expect, Page } from '@playwright/test';

export async function setupAdminMocks(page: Page, options: { authenticated?: boolean } = {}) {
  const authed = options.authenticated ?? true;
  await page.route(/\/api\/v1\/admin\/inventory\/acknowledgments(?:\?.*)?$/, route => route.fulfill({
    headers: { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Methods': 'GET,OPTIONS', 'Access-Control-Allow-Headers': 'Authorization,Content-Type' },
    json: [],
  }));
  await page.route(/\/api\/v1\/admin\/partner\/(?:quotes|requests|change-requests)$/, route => route.fulfill({
    headers: { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Methods': 'GET,OPTIONS', 'Access-Control-Allow-Headers': 'Authorization,Content-Type' },
    json: [],
  }));
  // Supplies are not tracked unless a spec says so, so the employee portal shows no weekly check.
  await page.route(/\/api\/v1\/me\/supplies$/, route => route.fulfill({
    headers: { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*' },
    json: { employeeId: 'me', employeeName: '', version: '', tracked: false, items: [], checkedUtc: null, checkDue: false, checkLate: false },
  }));
  // No item is counted unless a spec says so, so the employee portal shows no stock tab.
  await page.route(/\/api\/v1\/me\/stock$/, route => route.fulfill({ headers: { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*' },
    json: { enabled: false, version: '', items: [], incoming: [], outgoing: [], history: [] } }));
  // No key or supply warnings above the Work queue.
  await page.route(/\/api\/v1\/admin\/office-warnings$/, route => route.fulfill({ headers: { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*' }, json: [] }));
  // Apartment keys on a customer's Branches tab, under Inventory and on an employee's Keys tab; none by default.
  await page.route(/\/api\/v1\/(?:admin|me)\/keys(?:\?.*)?$/, route => route.fulfill({
    headers: { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Methods': 'GET,OPTIONS', 'Access-Control-Allow-Headers': 'Authorization,Content-Type' },
    json: [],
  }));
  // The quote banner reads the company list to count only partner-enabled companies; empty by default.
  await page.route(/\/api\/v1\/admin\/companies(?:\?.*)?$/, route => route.fulfill({
    headers: { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Methods': 'GET,OPTIONS', 'Access-Control-Allow-Headers': 'Authorization,Content-Type' },
    json: { items: [], total: 0 },
  }));
  await page.route(/\/api\/v1\/admin\/tenant$/, route => route.fulfill({
    headers: { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Methods': 'GET,OPTIONS', 'Access-Control-Allow-Headers': 'Authorization,Content-Type' },
    json: { companyName: 'ReadySetSiivous', timeZoneId: 'Europe/Helsinki' },
  }));

  await page.route(/\/api\/v1\/me$/, route => route.fulfill({
    status: 200,
    headers: { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Methods': 'GET,OPTIONS', 'Access-Control-Allow-Headers': 'Authorization,Content-Type' },
    json: { realm: 'readysetsiivous', roles: [JSON.stringify({ roles: ['admin'] })], employee: null },
  }));

  await page.addInitScript(({ authed }) => {
    // A reload after logout must retain the logged-out state rather than
    // re-authenticating the mock user on every document load.
    if (authed && sessionStorage.getItem('__MOCK_LOGGED_OUT__') !== 'true') {
      (window as any).__MOCK_AUTHED__ = true;
    } else {
      sessionStorage.setItem('__MOCK_LOGGED_OUT__', 'true');
      (window as any).__MOCK_AUTHED__ = false;
    }

    const injectStyle = () => {
      if (document.head && !document.getElementById('mock-test-style')) {
        const style = document.createElement('style');
        style.id = 'mock-test-style';
        style.innerHTML = `
          @media (max-width: 768px) {
            .mantine-AppShell-navbar { display: none !important; pointer-events: none !important; }
          }
        `;
        document.head.appendChild(style);
      }
    };

    if (document.head) {
      injectStyle();
    } else {
      document.addEventListener('DOMContentLoaded', injectStyle);
    }

    const originalFetch = window.fetch;
    window.fetch = async (...args) => {
      const input = args[0];
      const url = typeof input === 'string' ? input : (input && typeof input === 'object' && 'url' in input ? String((input as any).url) : '');

      if (url.includes('auth.readysetsiivous.fi')) {
        return new Response(JSON.stringify({
          realm: 'readysetsiivous',
          public_key: 'mock',
          token_endpoint: 'http://localhost/token',
        }), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }

      return originalFetch(...args);
    };
  }, { authed });
}

export { expect };

/** Existing create-flow tests choose Daily deliberately instead of relying on the old implicit default. */
export async function selectDailyScheduleIfEmpty(page: Page) {
  // A missing picker is a test failure, not a silent skip: the create flows must always show the Schedule field.
  const schedule = page.getByRole('dialog').last().getByRole('textbox', { name: /^Schedule/ });
  await expect(schedule).toBeVisible();
  if (await schedule.inputValue() === '') {
    await schedule.click();
    await page.getByRole('listbox').getByRole('option', { name: 'Daily', exact: true }).click();
  }
}

/** Opens or closes the phone navigation drawer. The desktop sidebar has no toggle, so this is a no-op there. */
export async function setNavOpen(page: Page, open: boolean) {
  // Wait for the admin header first, so the toggle's visibility is known before deciding.
  await expect(page.getByRole('banner').getByRole('button', { name: 'Sign out', exact: true })).toBeVisible({ timeout: 15000 });
  const toggle = page.getByRole('button', { name: 'Toggle navigation', exact: true });
  if (!(await toggle.isVisible())) return;
  if ((await toggle.getAttribute('aria-expanded')) === String(open)) return;
  if (open) await toggle.click();
  else await page.keyboard.press('Escape'); // the open drawer covers the toggle, so close it with Escape
  await expect(toggle).toHaveAttribute('aria-expanded', String(open));
  // The drawer's links mount after the open animation starts; wait for them before the caller looks inside.
  if (open) await expect(page.locator('#admin-navigation a[href]').first()).toBeAttached({ timeout: 15000 });
}

// The shift list is answered by the same route as before, and the paged endpoint is answered by the same mock.
// A list call returns the array unchanged; a page call (has a tab parameter) returns one page with the tab counts.
export function isShiftsRoute(path: string): boolean {
  return path.endsWith('/shifts') || path.endsWith('/shifts/page');
}

export function shiftsResponse(list: any[], url: string): any[] | { items: any[]; total: number; counts: { active: number; completed: number; inactive: number } } {
  const params = new URL(url).searchParams;
  if (!new URL(url).pathname.endsWith('/shifts/page')) return list;
  const tab = params.get('tab') ?? 'active';
  const skip = Number(params.get('skip') ?? 0);
  const take = Number(params.get('take') ?? 25);
  // The work orders page has only Active and Inactive tabs; finished one-time shifts stay under Active.
  const tabOf = (s: any) => (!s.isActive ? 'inactive' : 'active');
  const inTab = list.filter(s => tabOf(s) === tab);
  return {
    items: inTab.slice(skip, skip + take),
    total: inTab.length,
    counts: {
      active: list.filter(s => tabOf(s) === 'active').length,
      completed: 0,
      inactive: list.filter(s => tabOf(s) === 'inactive').length,
    },
  };
}
