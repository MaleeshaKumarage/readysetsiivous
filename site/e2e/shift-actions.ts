import { expect, type Locator, type Page } from '@playwright/test';

/** Opens the More actions menu for the named shift row and clicks one item. */
export async function shiftAction(page: Page, shiftName: string, label: string) {
  await page.getByRole('button', { name: `Actions for ${shiftName}`, exact: true }).click();
  // Pick the item from this row's menu: another row's menu can still be closing on a phone.
  await page.getByRole('menu', { name: `Actions for ${shiftName}`, exact: true }).getByRole('menuitem', { name: label, exact: true }).click();
}

/** Opens the More actions menu for the shift row at index (0-based, data rows only) and clicks one item. */
export async function shiftActionAt(page: Page, label: string, index = 0) {
  await page.getByRole('button', { name: /^Actions for / }).nth(index).click();
  await page.getByRole('menuitem', { name: label, exact: true }).click();
}

/** Opens the More actions menu inside a known shift row locator and clicks one item. */
export async function shiftRowAction(page: Page, row: Locator, label: string) {
  await row.getByRole('button', { name: /^Actions for / }).click();
  await page.getByRole('menuitem', { name: label, exact: true }).click();
}

/** Opens the shift workspace for the named shift row from its More actions menu. */
export async function openShiftWorkspace(page: Page, shiftName: string) {
  await page.getByRole('row').filter({ hasText: shiftName }).getByRole('button', { name: /^Actions for / }).click();
  await page.getByRole('menuitem', { name: 'View details', exact: true }).click();
  // Wait for the menu to finish closing, so a later menu lookup is not ambiguous.
  await expect(page.getByRole('menu')).toHaveCount(0);
  await expect(page.getByRole('dialog', { name: `Manage — ${shiftName}`, exact: true })).toBeVisible();
}

/** Confirms the Deactivate, Reactivate or Delete popup opened from a shift's More actions menu. */
export async function confirmShiftPopup(page: Page, label: 'Deactivate' | 'Reactivate' | 'Delete') {
  const popup = page.getByRole('dialog', { name: new RegExp(`^${label} “`) });
  await expect(popup).toBeVisible();
  await popup.getByRole('button', { name: label, exact: true }).click();
}

/** Opens the actions menu of the visit at index (0-based, visit rows only) in the open visits panel and clicks one item. */
export async function visitActionAt(page: Page, label: string, index = 0) {
  const target = page.getByRole('dialog', { name: /^Visits of/ }).getByRole('button', { name: /^Actions for visit/ }).nth(index);
  await target.click();
  // The menu this target opens is the one named by its aria-controls, so another open menu cannot be picked up.
  const menuId = await target.getAttribute('aria-controls');
  await page.locator(`[id="${menuId}"]`).getByRole('menuitem', { name: label, exact: true }).click();
}
