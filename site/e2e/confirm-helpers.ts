import { expect, type Page } from '@playwright/test';

/** The office's own confirm dialog (ConfirmDialog), which replaced the browser's plain pop-up. */
export const confirmDialog = (page: Page) => page.locator('.admin-confirm[role="dialog"]');

/** Answers the open confirm dialog: the confirm button when `accept`, Cancel otherwise. Checks its text when given. */
export async function answerConfirm(page: Page, accept: boolean, expectText?: string) {
  const dialog = confirmDialog(page);
  await expect(dialog).toBeVisible();
  if (expectText) await expect(dialog).toContainText(expectText);
  if (accept) await dialog.getByRole('button').last().click();
  else await dialog.getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(dialog).toHaveCount(0);
}
