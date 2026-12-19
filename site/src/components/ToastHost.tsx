'use client';
import { useMediaQuery } from '@mantine/hooks';
import { Notifications } from '@mantine/notifications';

// Where toast pop-ups appear: bottom right on desktop and bottom centre on phones, so they cover neither the header's
// bell and account buttons nor a page's main action. While a dialog is open, whose own actions sit at its bottom, they
// move to the top (portal-theme.css .admin-toasts).
export function ToastHost() {
  const phone = useMediaQuery('(max-width: 48em)');
  return <Notifications className="admin-toasts" position={phone ? 'bottom-center' : 'bottom-right'} />;
}
