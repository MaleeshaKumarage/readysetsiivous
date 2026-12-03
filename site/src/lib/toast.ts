import { notifications } from '@mantine/notifications';

// One place for error toasts, so every failed action is shown the same way.
export function showError(message: string, title = 'Something went wrong') {
  // Errors stay on screen until the user closes them, so a message is not lost while it is being read.
  notifications.show({ color: 'red', title, message, autoClose: false, withBorder: true });
}

export function showSuccess(message: string, title = 'Done') {
  notifications.show({ color: 'green', title, message, autoClose: 4000, withBorder: true });
}
