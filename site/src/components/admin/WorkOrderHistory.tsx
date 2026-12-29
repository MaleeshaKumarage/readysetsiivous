'use client';

import { useCallback, useEffect, useState } from 'react';
import { Button, Group, Paper, Stack, Text } from '@mantine/core';
import { adminShifts, type ActivityChange, type ActivityEntry } from '@/lib/adminApi';

export const ROLE_LABELS: Record<string, string> = { admin: 'Admin', manager: 'Manager', employee: 'Employee', partner: 'Partner', Public: 'Website' };

const when = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Helsinki', day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
const visitDay = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Helsinki', weekday: 'short', day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });

/** "Schedule.DailyStart" → "Schedule › Daily start". */
export function fieldLabel(field: string) {
  return field.split('.').map(part => {
    const words = part.replace(/([a-z0-9])([A-Z])/g, '$1 $2').replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2');
    return words.charAt(0).toUpperCase() + words.slice(1).toLowerCase();
  }).join(' › ');
}

const shown = (value: string | null) => (value === null || value === '' ? '—' : value);

function actorLine(entry: ActivityEntry) {
  const role = ROLE_LABELS[entry.actorRole];
  return role ? `${entry.actorName} (${role})` : entry.actorName;
}

export function ChangeLine({ change }: { change: ActivityChange }) {
  const label = `${change.record} · ${fieldLabel(change.field)}`;
  if (change.kind === 'Added') return <Text size="xs" component="li">{label}: {shown(change.after)}</Text>;
  if (change.kind === 'Removed') return <Text size="xs" component="li">{label}: removed (was {shown(change.before)})</Text>;
  return <Text size="xs" component="li">{label}: {shown(change.before)} → {shown(change.after)}</Text>;
}

function Entry({ entry, onVisit }: { entry: ActivityEntry; onVisit: (visitStartUtc: string) => void }) {
  const [open, setOpen] = useState(false);
  const detailsId = `activity-changes-${entry.id}`;
  return (
    <Paper component="li" withBorder p="xs" radius="sm" className="work-order-history-entry" style={{ listStyle: 'none' }}>
      <Stack gap={2}>
        <Text size="sm" fw={600}>{entry.summary}</Text>
        <Text size="xs" c="dimmed">{actorLine(entry)} · <time dateTime={entry.occurredUtc}>{when.format(new Date(entry.occurredUtc))}</time></Text>
        {entry.visitStartUtc && <Text size="xs">Visit: {visitDay.format(new Date(entry.visitStartUtc))}</Text>}
        {entry.reason && <Text size="xs">Reason: {entry.reason}</Text>}
        <Group gap="xs" wrap="wrap">
          {entry.changes.length > 0 && (
            <Button variant="subtle" size="compact-xs" aria-expanded={open} aria-controls={detailsId} onClick={() => setOpen(v => !v)}>
              {open ? 'Hide changes' : `Show changes (${entry.changes.length})`}
            </Button>
          )}
          {entry.visitStartUtc && (
            <Button variant="subtle" size="compact-xs" onClick={() => onVisit(entry.visitStartUtc!)}>Only this visit</Button>
          )}
        </Group>
        {open && <ul id={detailsId} style={{ margin: 0, paddingLeft: '1rem', overflowWrap: 'anywhere' }}>{entry.changes.map((c, i) => <ChangeLine key={i} change={c} />)}</ul>}
      </Stack>
    </Paper>
  );
}

/** The work order's history in its Manage window: newest first, a page at a time, optionally one visit only. */
export function WorkOrderHistory({ shiftId }: { shiftId: string }) {
  const [entries, setEntries] = useState<ActivityEntry[]>([]);
  const [next, setNext] = useState<string | null>(null);
  const [state, setState] = useState<'loading' | 'ready' | 'error'>('loading');
  const [loadingMore, setLoadingMore] = useState(false);
  const [visit, setVisit] = useState<string | null>(null);

  const load = useCallback(async () => {
    setState('loading');
    const page = await adminShifts.activity(shiftId, { visitStartUtc: visit });
    if (!page || !Array.isArray(page.items)) { setState('error'); return; }
    setEntries(page.items); setNext(page.nextBeforeUtc); setState('ready');
  }, [shiftId, visit]);

  useEffect(() => { void load(); }, [load]);

  const more = async () => {
    if (!next) return;
    setLoadingMore(true);
    const page = await adminShifts.activity(shiftId, { visitStartUtc: visit, beforeUtc: next });
    setLoadingMore(false);
    if (!page || !Array.isArray(page.items)) { setState('error'); return; }
    setEntries(current => [...current, ...page.items]); setNext(page.nextBeforeUtc);
  };

  if (state === 'loading') return <Text size="sm" role="status">Loading history…</Text>;
  if (state === 'error') return (
    <Group gap="xs"><Text size="sm" role="alert">History could not be loaded.</Text><Button variant="subtle" size="compact-sm" onClick={() => void load()}>Try again</Button></Group>
  );
  return (
    <Stack gap="xs">
      {visit && (
        <Group gap="xs" wrap="wrap">
          <Text size="sm">Showing the visit on {visitDay.format(new Date(visit))}</Text>
          <Button variant="subtle" size="compact-sm" onClick={() => setVisit(null)}>Show all</Button>
        </Group>
      )}
      {entries.length === 0
        ? <Text size="sm">No changes recorded yet. Changes are recorded from December 2026.</Text>
        : <Stack component="ol" gap="xs" aria-label="Work order history" style={{ margin: 0, padding: 0 }}>
            {entries.map(entry => <Entry key={entry.id} entry={entry} onVisit={setVisit} />)}
          </Stack>}
      {next && <Button variant="light" size="compact-sm" loading={loadingMore} onClick={() => void more()} style={{ alignSelf: 'flex-start' }}>Load older</Button>}
    </Stack>
  );
}
