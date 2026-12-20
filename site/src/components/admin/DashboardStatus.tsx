'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { Button, Group, Paper, SimpleGrid, Text, ThemeIcon } from '@mantine/core';
import { Bell, CalendarCheck, Handshake, TriangleAlert, type LucideIcon } from 'lucide-react';
import { adminWorkQueue } from '@/lib/adminApi';
import { staffInboxApi } from '@/lib/staffInboxApi';
import { useQuoteRequests } from '@/components/QuoteRequests';

type Counts = { needsAction: number; scheduled: number; inbox: number };

/**
 * What needs attention now, from the same sources as the sidebar and the work queue. Each count links to its list.
 * A failed read shows a retry instead of a zero, so a count is never mistaken for "nothing to do".
 */
export function DashboardStatus() {
  const queue = useQuoteRequests();
  const [counts, setCounts] = useState<Counts | null>(null);
  const [failed, setFailed] = useState(false);

  const load = useCallback(async () => {
    setFailed(false);
    const [work, inbox] = await Promise.all([
      adminWorkQueue.page({ view: 'needs-action', source: 'all', skip: 0, take: 1 }).catch(() => null),
      staffInboxApi.list().catch(() => null),
    ]);
    if (!work || !inbox) { setFailed(true); return; }
    setCounts({ needsAction: work.counts['needs-action'] ?? 0, scheduled: work.counts.scheduled ?? 0, inbox: inbox.unread });
  }, []);

  useEffect(() => { void load(); }, [load]);

  const partner = queue ? queue.branches.length + queue.requestCount + queue.changeCount : null;
  // `urgent` tiles turn gold when their count is above zero, so work waiting on the office stands out.
  const tiles: { label: string; value: number | undefined; href: string; note: string; icon: LucideIcon; urgent?: boolean }[] = [
    { label: 'Visits needing action', value: counts?.needsAction, href: '/admin/work-queue/', note: 'Unassigned, overdue or not started', icon: TriangleAlert, urgent: true },
    { label: 'Scheduled visits', value: counts?.scheduled, href: '/admin/shifts/scheduler/', note: 'Accepted or assigned', icon: CalendarCheck },
    { label: 'Partner actions', value: partner ?? undefined, href: '/admin/work-queue/?source=partner', note: 'Quotes, requests and changes to arrange', icon: Handshake, urgent: true },
    { label: 'Unread notifications', value: counts?.inbox, href: '/account/', note: 'Office alerts in your inbox', icon: Bell, urgent: true },
  ];

  return <section aria-labelledby="dashboard-status-title">
    <Group justify="space-between" mb="sm"><Text id="dashboard-status-title" component="h2" fw={650} size="lg">What needs attention</Text>
      {failed && <Button size="xs" variant="light" onClick={() => void load()}>Retry status</Button>}</Group>
    <SimpleGrid cols={{ base: 2, sm: 4 }} spacing="sm">
      {tiles.map(tile => <Paper key={tile.label} component={Link} href={tile.href} withBorder radius="md" p={{ base: 'sm', sm: 'md' }}
        className="admin-destination admin-stat" data-attention={tile.urgent && (tile.value ?? 0) > 0 ? 'true' : undefined}>
        <Group justify="space-between" align="flex-start" wrap="nowrap" gap="xs">
          <Text size="xs" c="dimmed">{tile.label}</Text>
          <ThemeIcon className="admin-stat-icon" variant="light" radius="xl" size={30} aria-hidden="true"><tile.icon size={16} strokeWidth={2} /></ThemeIcon>
        </Group>
        <Text fw={700} size="xl" className="admin-stat-value" data-loading={tile.value === undefined && !failed ? 'true' : undefined}
          aria-label={`${tile.label}: ${tile.value ?? (failed ? 'unavailable' : 'loading')}`}>{tile.value ?? (failed ? '–' : '…')}</Text>
        <Text size="xs" c="dimmed" visibleFrom="sm">{tile.note}</Text>
      </Paper>)}
    </SimpleGrid>
  </section>;
}
