'use client';

import type { ReactNode } from 'react';
import { Group, Text, Title } from '@mantine/core';

/**
 * The top of every office page: the page name, one line saying what the page is for, and the page's own actions on
 * the right. Every page uses it, so titles, spacing and the main button sit in the same place everywhere.
 */
export function PageHeader({ title, description, actions, eyebrow }: { title: ReactNode; description?: ReactNode; actions?: ReactNode; eyebrow?: ReactNode }) {
  return (
    <Group className="admin-page-header" justify="space-between" align="flex-start" wrap="wrap" gap="md" mb="lg">
      <div className="admin-page-header-text">
        {eyebrow && <Text size="sm" fw={600} c="dimmed" className="admin-page-header-eyebrow">{eyebrow}</Text>}
        <Title order={2} component="h1">{title}</Title>
        {description && <Text c="dimmed" size="sm" mt={4} className="admin-page-header-description">{description}</Text>}
      </div>
      {actions && <Group gap="xs" wrap="wrap" className="admin-page-header-actions">{actions}</Group>}
    </Group>
  );
}
