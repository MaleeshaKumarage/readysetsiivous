'use client';
import { Notifications } from '@mantine/notifications';
import { useMediaQuery } from '@mantine/hooks';

// Toasts sit top-right on desktop. On phones they sit centred just below the 76px header (portal-theme.css .admin-toasts), so they
// never cover the menu, notifications and sign-out buttons, nor the save buttons at the foot of a dialog.
export function AdminNotifications() {
  const desktop = useMediaQuery('(min-width: 48em)', true);
  return <Notifications className="admin-toasts" position={desktop ? 'top-right' : 'top-center'} />;
}
