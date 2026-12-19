'use client';

import { Alert, Button, Group, Text } from '@mantine/core';
import { TriangleAlert } from 'lucide-react';

/**
 * Something on the page could not be read. Said once, where the content would be, with a Retry: never also as a
 * toast, because nothing the user did failed. Dark text on a white card with a red edge keeps it readable.
 */
export function LoadError({ title, detail = 'Check your connection, then try again.', onRetry, retryLabel = 'Retry' }:
  { title: string; detail?: string; onRetry?: () => void; retryLabel?: string }) {
  return (
    <Alert className="admin-load-error" color="red" variant="outline" radius="md" icon={<TriangleAlert size={18} aria-hidden="true" />} title={title} role="alert">
      <Group gap="sm" justify="space-between" wrap="wrap">
        <Text size="sm">{detail}</Text>
        {onRetry && <Button size="xs" variant="default" onClick={onRetry}>{retryLabel}</Button>}
      </Group>
    </Alert>
  );
}
