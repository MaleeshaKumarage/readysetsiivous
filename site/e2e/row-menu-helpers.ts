import { expect, type Locator, type Page } from '@playwright/test';

// Office tables keep each row's actions behind one "⋯" button named "Actions for <row>" (RowMenu). These helpers open
// that menu and pick or check an item. Given a row, they use that row's menu. Given the whole page, they use the first
// row whose menu has the item, as a test that once clicked "the" Invite button on the page meant.

const isPage = (scope: Locator | Page): scope is Page => typeof (scope as Page).goto === 'function';
const pageOf = (scope: Locator | Page): Page => isPage(scope) ? scope : scope.page();
const menuButtons = (scope: Locator | Page) => scope.getByRole('button', { name: /^Actions for / });

/** The "⋯" button of a row (or of the first row on the page). */
export const rowMenuButton = (scope: Locator | Page) => menuButtons(scope).first();

/** Closes an open row menu. */
export async function closeRowMenu(page: Page) {
  // A click outside closes the menu whether or not focus has moved into it yet.
  await page.mouse.click(2, 2);
  await expect(page.getByRole('menu')).toHaveCount(0);
}

/** Opens a row's menu and returns it. */
export async function openRowMenu(scope: Locator | Page): Promise<Locator> {
  const page = pageOf(scope);
  await expect(rowMenuButton(scope)).toBeVisible();
  await rowMenuButton(scope).click();
  const menu = page.getByRole('menu');
  await expect(menu).toBeVisible();
  return menu;
}

/**
 * Opens the menu that has the named item and returns that item, leaving the menu open (close it with closeRowMenu).
 * When no row offers the item, every menu is closed again and the returned locator matches nothing.
 */
export async function rowMenuItem(scope: Locator | Page, name: string | RegExp): Promise<Locator> {
  const page = pageOf(scope);
  const exact = typeof name === 'string';
  await expect(rowMenuButton(scope)).toBeVisible();
  const count = isPage(scope) ? await menuButtons(scope).count() : 1;
  for (let i = 0; i < count; i++) {
    await menuButtons(scope).nth(i).click();
    const menu = page.getByRole('menu');
    await expect(menu).toBeVisible();
    const item = menu.getByRole('menuitem', { name, exact });
    if (await item.count() > 0) return item;
    await closeRowMenu(page);
  }
  return page.getByRole('menu').getByRole('menuitem', { name, exact });
}

/** Picks an action from a row's "⋯" menu (or from the first row on the page that offers it). */
export async function rowAction(scope: Locator | Page, name: string | RegExp) {
  const item = await rowMenuItem(scope, name);
  await expect(item).toBeVisible();
  await item.click();
}
