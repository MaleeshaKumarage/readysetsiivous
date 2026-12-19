'use client';

import { useEffect, useState, type ReactNode } from 'react';
import { Button, Group, Modal, Text } from '@mantine/core';

/** What to ask before a change that is hard to undo. */
export type ConfirmOptions = {
  title: string;
  message: ReactNode;
  confirmLabel: string;
  cancelLabel?: string;
  /** A destructive change: the confirm button is red. */
  danger?: boolean;
};
type Request = ConfirmOptions & { resolve: (answer: boolean) => void };

let show: ((request: Request) => void) | null = null;

/**
 * Asks the person to confirm, in the office's own dialog rather than the browser's plain pop-up, and resolves true
 * only if they choose the confirm button. Closing the dialog or pressing Escape answers no.
 */
export function confirmAction(options: ConfirmOptions): Promise<boolean> {
  if (!show) return Promise.resolve(typeof window !== 'undefined' && window.confirm(typeof options.message === 'string' ? options.message : options.title));
  return new Promise(resolve => show!({ ...options, resolve }));
}

/** Mounted once in the office shell; every confirmAction call opens here. */
export function ConfirmHost() {
  const [request, setRequest] = useState<Request | null>(null);
  useEffect(() => {
    show = next => setRequest(current => { current?.resolve(false); return next; });
    return () => { show = null; };
  }, []);
  const answer = (value: boolean) => { request?.resolve(value); setRequest(null); };
  // Escape answers "no" even in the moment before focus has moved into the dialog.
  useEffect(() => {
    if (!request) return;
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') { request.resolve(false); setRequest(null); } };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [request]);
  return (
    // Mantine closes every open dialog on Escape unless the focused element opts out. The confirm buttons opt out and
    // the dialog answers Escape itself, so Escape here never also closes a dialog underneath it.
    <Modal opened={request !== null} onClose={() => answer(false)} title={request?.title} centered zIndex={400} radius="lg"
      classNames={{ content: 'admin-confirm' }} withCloseButton={false} closeOnEscape={false}>
      {request && <div onKeyDown={event => { if (event.key === 'Escape') { event.stopPropagation(); answer(false); } }}>
        {typeof request.message === 'string' ? <Text size="sm">{request.message}</Text> : request.message}
        <Group justify="flex-end" mt="lg" gap="sm">
          <Button variant="default" onClick={() => answer(false)} data-mantine-stop-propagation="true">{request.cancelLabel ?? 'Cancel'}</Button>
          <Button color={request.danger ? 'red' : undefined} onClick={() => answer(true)} data-autofocus data-mantine-stop-propagation="true">{request.confirmLabel}</Button>
        </Group>
      </div>}
    </Modal>
  );
}
