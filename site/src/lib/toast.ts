import { notifications } from '@mantine/notifications';

// The close button is named for screen readers; without it Mantine renders an unlabelled icon button.
const CLOSE = { 'aria-label': 'Dismiss notification' };

// One place for error toasts, so every failed action is shown the same way.
export function showError(message: string, title = 'Something went wrong') {
  // The same error replaces its earlier toast instead of stacking a copy. Errors stay for ten seconds
  // and can be closed at once: long enough to read, short enough not to cover controls for good.
  const id = `error:${title}:${message}`;
  notifications.hide(id);
  notifications.show({ id, color: 'red', title, message, autoClose: 10000, withBorder: true, closeButtonProps: CLOSE });
}

export function showSuccess(message: string, title = 'Done') {
  notifications.show({ color: 'green', title, message, autoClose: 4000, withBorder: true, closeButtonProps: CLOSE });
}
