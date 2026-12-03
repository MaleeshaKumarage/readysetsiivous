'use client';
import { useMediaQuery } from '@mantine/hooks';
import { Notifications } from '@mantine/notifications';

// Where toast pop-ups appear: top right on desktop, bottom centre on phones so they do not cover the header controls.
export function ToastHost() {
  const phone = useMediaQuery('(max-width: 48em)');
  return <Notifications position={phone ? 'top-center' : 'top-right'} />;
}
