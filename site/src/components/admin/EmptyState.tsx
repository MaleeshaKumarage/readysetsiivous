'use client';

import type { ReactNode } from 'react';
import { Stack, Text, ThemeIcon } from '@mantine/core';
import { Inbox, type LucideIcon } from 'lucide-react';

/** A list with nothing in it: a soft icon and one sentence, centred in a dashed card instead of a bare line of text. */
export function EmptyState({ children, icon: Icon = Inbox, action }: { children: ReactNode; icon?: LucideIcon; action?: ReactNode }) {
  return (
    <Stack className="admin-empty" align="center" gap="xs">
      <ThemeIcon variant="light" radius="xl" size={44} aria-hidden="true"><Icon size={22} strokeWidth={1.75} /></ThemeIcon>
      <Text c="dimmed" ta="center" maw={420}>{children}</Text>
      {action}
    </Stack>
  );
}
