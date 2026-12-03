'use client';
import { Notifications } from '@mantine/notifications';
import { useMediaQuery } from '@mantine/hooks';

// Toasts sit top-right on desktop. On phones they sit at the bottom so they never cover the header's
// menu, notifications and sign-out buttons or the page title.
export function AdminNotifications() {
  const desktop = useMediaQuery('(min-width: 48em)', true);
  return <Notifications position={desktop ? 'top-right' : 'bottom-center'}/>;
}
