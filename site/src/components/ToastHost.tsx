'use client';
import { useMediaQuery } from '@mantine/hooks';
import { Notifications } from '@mantine/notifications';

// Where toast pop-ups appear: top right on desktop. On phones, bottom centre, so they cover neither the header nor a
// page's Retry or Reload button; while a dialog is open they move to the top (portal-theme.css .admin-toasts).
export function ToastHost() {
  const phone = useMediaQuery('(max-width: 48em)');
  return <Notifications className="admin-toasts" position={phone ? 'bottom-center' : 'top-right'} />;
}
