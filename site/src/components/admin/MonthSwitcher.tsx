'use client';

import { Button, Group, Text } from '@mantine/core';
import { ChevronLeft, ChevronRight } from 'lucide-react';

/** Previous / this month / next, in a bordered box: the same switcher on the Ledger and on Expenses. */
export function MonthSwitcher({ label, title, onPrevious, onNext }: { label: string; title: string; onPrevious: () => void; onNext: () => void }) {
  return (
    <Group gap={4} role="group" aria-label={label} className="admin-month-switcher" wrap="nowrap">
      <Button variant="subtle" aria-label="Previous month" onClick={onPrevious}><ChevronLeft size={18} /></Button>
      <Text fw={700} miw={130} ta="center" aria-live="polite">{title}</Text>
      <Button variant="subtle" aria-label="Next month" onClick={onNext}><ChevronRight size={18} /></Button>
    </Group>
  );
}
