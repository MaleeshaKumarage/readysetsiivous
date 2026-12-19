'use client';

import type { ReactNode } from 'react';
import { Group, Paper } from '@mantine/core';

/** The search and filters of a list, together on one white bar above it: the same on every office list. */
export function FilterBar({ children, label = 'Filters' }: { children: ReactNode; label?: string }) {
  return (
    <Paper className="admin-filter-bar" withBorder radius="md" p="md" mb="md" role="search" aria-label={label}>
      <Group grow align="flex-end" wrap="wrap" gap="md" preventGrowOverflow={false}>{children}</Group>
    </Paper>
  );
}
