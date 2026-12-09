'use client';

import { useEffect, useMemo, useState } from 'react';
import { Badge, Button, Group, Paper, Stack, Text, Tooltip } from '@mantine/core';
import { authorizedFetch } from '@/lib/adminApi';
import { useErrorToast } from '@/lib/useErrorToast';

type CompanyHours = { companyId: string; customerName: string; scheduledHours: number };
type Person = { employeeId: string; name: string; scheduledHours: number; companies: CompanyHours[] };
type Week = { weekStart: string; fullTimeHours: number; employees: Person[] };

/** Colours for the customers with the most hours this week; the rest share the "Other customers" grey. */
const COLORS = ['#14214d', '#c9a24a', '#0891b2', '#db2777', '#65a30d', '#7c3aed'];
const OTHER = { id: '__other', name: 'Other customers', color: '#94a3b8' };

function shiftWeek(weekStart: string, days: number) {
  const [y, m, d] = weekStart.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
}

function weekLabel(weekStart: string) {
  const [y, m, d] = weekStart.split('-').map(Number);
  const fmt = (date: Date) => date.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' });
  return `${fmt(new Date(Date.UTC(y, m - 1, d)))} – ${fmt(new Date(Date.UTC(y, m - 1, d + 6)))}`;
}

type Segment = { id: string; name: string; hours: number; color: string };

/** One employee's week as a stacked bar split by customer, drawn against a marker at the full-time week. */
function HoursRow({ person, segments, full, scale }: { person: Person; segments: Segment[]; full: number; scale: number }) {
  const total = person.scheduledHours;
  const over = full > 0 && total > full;
  const pct = (hours: number) => `${(hours / scale) * 100}%`;
  const label = `${person.name}: ${total.toFixed(1)} of ${full} scheduled hours, ${(person.companies ?? []).map(c => `${c.customerName} ${c.scheduledHours.toFixed(1)}`).join(', ') || 'no visits'}`;
  return <Stack gap={4}>
    <Group justify="space-between" wrap="nowrap" gap="sm">
      <Text size="sm" fw={600} style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{person.name}</Text>
      <Text size="sm" fw={650} c={over ? 'red.7' : 'dimmed'} style={{ fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' }}>{total.toFixed(1)} of {full} h{over ? ' · over' : ''}</Text>
    </Group>
    <div role="img" aria-label={label} style={{ position: 'relative', height: 14, borderRadius: 7, background: 'var(--mantine-color-gray-1)' }}>
      <div style={{ display: 'flex', height: '100%', width: pct(total), borderRadius: 7, overflow: 'hidden' }}>
        {segments.map(segment => <Tooltip key={segment.id} label={`${segment.name} · ${segment.hours.toFixed(1)} h`} withArrow openDelay={80}>
          <div style={{ width: `${(segment.hours / Math.max(total, 0.0001)) * 100}%`, background: segment.color, borderRight: '1px solid #fff' }} />
        </Tooltip>)}
      </div>
      {full > 0 && <div aria-hidden="true" title={`Full time ${full} h`} style={{ position: 'absolute', top: -4, bottom: -4, left: pct(full), borderLeft: '2px dashed var(--mantine-color-red-6)' }} />}
    </div>
  </Stack>;
}

export function EmployeeWeekHours() {
  const [week, setWeek] = useState<Week | null>(null);
  const [requested, setRequested] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  useErrorToast(failed ? 'Weekly hours could not be loaded.' : '');

  useEffect(() => {
    let current = true;
    setFailed(false);
    const query = requested ? `?weekStart=${requested}` : '';
    authorizedFetch(`/api/v1/admin/dashboard/employee-hours${query}`, { cache: 'no-store' })
      .then(response => { if (!response.ok) throw new Error(String(response.status)); return response.json(); })
      .then((value: Week) => {
        // Anything other than a week of hours is a failed load, not something to draw.
        if (!value || typeof value.weekStart !== 'string' || !Array.isArray(value.employees)) throw new Error('unexpected response');
        if (current) setWeek(value);
      })
      .catch(() => { if (current) setFailed(true); });
    return () => { current = false; };
  }, [requested, attempt]);

  // Customers ranked by their hours across everyone this week, so a customer has the same colour on every row.
  const view = useMemo(() => {
    if (!week) return null;
    const totals = new Map<string, { name: string; hours: number }>();
    for (const person of week.employees) for (const company of person.companies ?? []) {
      const entry = totals.get(company.companyId) ?? { name: company.customerName, hours: 0 };
      entry.hours += company.scheduledHours;
      totals.set(company.companyId, entry);
    }
    const ranked = [...totals.entries()].sort((a, b) => b[1].hours - a[1].hours || a[1].name.localeCompare(b[1].name));
    const colorOf = new Map(ranked.slice(0, COLORS.length).map(([id], index) => [id, COLORS[index]]));
    const legend = ranked.slice(0, COLORS.length).map(([id, entry]) => ({ id, name: entry.name, color: colorOf.get(id)! }));
    if (ranked.length > COLORS.length) legend.push(OTHER);
    const people = [...week.employees].sort((a, b) => b.scheduledHours - a.scheduledHours || a.name.localeCompare(b.name));
    const rows = people.map(person => {
      const segments: Segment[] = [];
      let other = 0;
      for (const company of [...(person.companies ?? [])].sort((a, b) => b.scheduledHours - a.scheduledHours)) {
        const color = colorOf.get(company.companyId);
        if (color) segments.push({ id: company.companyId, name: company.customerName, hours: company.scheduledHours, color });
        else other += company.scheduledHours;
      }
      if (other > 0) segments.push({ ...OTHER, hours: other });
      return { person, segments };
    });
    const most = Math.max(week.fullTimeHours, ...week.employees.map(p => p.scheduledHours));
    const overCount = week.employees.filter(p => week.fullTimeHours > 0 && p.scheduledHours > week.fullTimeHours).length;
    return { legend, rows, scale: most * 1.08 || 1, overCount };
  }, [week]);

  if (failed) return <Paper withBorder p="md" radius="md" className="office-card"><Group justify="space-between" wrap="wrap"><Text c="dimmed">Weekly hours are not available right now.</Text><Button variant="light" onClick={() => setAttempt(n => n + 1)}>Retry weekly hours</Button></Group></Paper>;
  if (!week || !view) return <Paper withBorder p="md" radius="md" className="office-card"><Text c="dimmed">Loading weekly hours…</Text></Paper>;

  return <Paper withBorder p="md" radius="md" className="office-card">
    <Group justify="space-between" mb="sm" wrap="wrap">
      <div>
        <Group gap="xs"><Text fw={650}>Scheduled hours per employee, by customer</Text>
          {view.overCount > 0 && <Badge tt="none" color="red" variant="light">{view.overCount} over {week.fullTimeHours} h</Badge>}</Group>
        <Text size="xs" c="dimmed">Week {weekLabel(week.weekStart)} · the dashed line is full time ({week.fullTimeHours} h)</Text>
      </div>
      <Group gap="xs">
        <Button size="xs" variant="default" onClick={() => setRequested(shiftWeek(week.weekStart, -7))}>Previous week</Button>
        <Button size="xs" variant="default" onClick={() => setRequested(null)}>This week</Button>
        <Button size="xs" variant="default" onClick={() => setRequested(shiftWeek(week.weekStart, 7))}>Next week</Button>
      </Group>
    </Group>
    {week.employees.length === 0 ? <Text c="dimmed" size="sm">No active employees.</Text> : <Stack gap="sm">
      {view.legend.length > 0 && <Group gap="md" wrap="wrap" role="list" aria-label="Customers">
        {view.legend.map(entry => <Group key={entry.id} gap={6} wrap="nowrap" role="listitem">
          <span aria-hidden="true" style={{ width: 10, height: 10, borderRadius: 3, background: entry.color, display: 'inline-block' }} />
          <Text size="xs">{entry.name}</Text>
        </Group>)}
      </Group>}
      <div role="region" aria-label="Employees' weekly hours" tabIndex={0} style={{ display: 'flex', flexDirection: 'column', gap: 12, maxHeight: 460, overflowY: 'auto', paddingRight: 4 }}>
        {view.rows.map(({ person, segments }) => <HoursRow key={person.employeeId} person={person} segments={segments} full={week.fullTimeHours} scale={view.scale} />)}
      </div>
    </Stack>}
  </Paper>;
}
