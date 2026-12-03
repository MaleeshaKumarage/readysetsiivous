'use client';
import { useMediaQuery } from '@mantine/hooks';
import { Notifications } from '@mantine/notifications';

// Where toast pop-ups appear: top right on desktop. On phones, top centre and pushed below the 76px header
// (portal-theme.css .admin-toasts) so they cover neither the header controls nor a dialog's bottom actions.
export function ToastHost() {
  const phone = useMediaQuery('(max-width: 48em)');
  return <Notifications className="admin-toasts" position={phone ? 'top-center' : 'top-right'} />;
}
