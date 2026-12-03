import { useEffect, useRef } from 'react';
import { showError } from './toast';

// Shows a page's error message as a toast pop-up. It fires once each time the message changes to a
// new non-empty value, so a message that stays on screen is not repeated on every render.
export function useErrorToast(error: string | null | undefined, title?: string) {
  const shown = useRef<string | null>(null);
  useEffect(() => {
    if (!error) {
      shown.current = null;
      return;
    }
    if (error === shown.current) return;
    shown.current = error;
    showError(error, title);
  }, [error, title]);
}
