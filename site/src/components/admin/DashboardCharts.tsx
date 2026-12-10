'use client';

import { useEffect, useMemo, useState } from 'react';
import { Badge, Button, Group, Paper, Select, Stack, Text } from '@mantine/core';
import { authorizedFetch } from '@/lib/adminApi';
import { DailyChart, type ChartSeries } from '@/components/admin/DailyChart';
import { EmployeeWeekHours } from '@/components/admin/EmployeeWeekHours';
import { useErrorToast } from '@/lib/useErrorToast';

type CompanyDay = { companyId: string; customerName: string; scheduledVisits: number; scheduledHours: number };
type Day = { date: string; scheduledVisits: number; scheduledHours: number; actualHours: number; companies: CompanyDay[] };
type Month = { month: string; days: Day[] };
type SortKey = 'name' | 'visits' | 'hours';

const SORTS: { value: SortKey; label: string }[] = [
  { value: 'visits', label: 'Most visits' },
  { value: 'hours', label: 'Most scheduled hours' },
  { value: 'name', label: 'Customer name' },
];
const CUSTOMER_COLORS = ['#14214d', '#c9a24a', '#0891b2', '#db2777'];
/** How many customers get their own colour in the visits chart; the rest stack as "Other customers". */
const SHOWN_CUSTOMERS = 4;

function currentMonth() {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
}

function shiftMonth(month: string, delta: number) {
  const [y, m] = month.split('-').map(Number);
  const date = new Date(y, m - 1 + delta, 1);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`;
}

function monthTitle(month: string) {
  const [y, m] = month.split('-').map(Number);
  return new Date(y, m - 1, 1).toLocaleDateString('en-GB', { month: 'long', year: 'numeric' });
}

export function DashboardCharts() {
  const [month, setMonth] = useState(currentMonth);
  const [data, setData] = useState<Month | null>(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  useErrorToast(failed ? 'Charts could not be loaded.' : '');
  const [sort, setSort] = useState<SortKey>('visits');

  useEffect(() => {
    let current = true;
    setFailed(false);
    setData(null);
    authorizedFetch(`/api/v1/admin/dashboard/daily?month=${month}`, { cache: 'no-store' })
      .then(response => { if (!response.ok) throw new Error(String(response.status)); return response.json(); })
      .then((value: Month) => {
        if (!value || !Array.isArray(value.days)) throw new Error('unexpected response');
        if (current) setData(value);
      })
      .catch(() => { if (current) setFailed(true); });
    return () => { current = false; };
  }, [month, attempt]);

  const days = useMemo(() => data?.days ?? [], [data]);
  const labels = days.map(d => d.date.slice(8, 10).replace(/^0/, ''));

  // Customers for the month, ordered by the chosen sort; the first few get their own line.
  const customers = useMemo(() => {
    const totals = new Map<string, { id: string; name: string; visits: number; hours: number; perDay: Map<string, CompanyDay> }>();
    for (const day of days) for (const company of day.companies) {
      const entry = totals.get(company.companyId) ?? { id: company.companyId, name: company.customerName, visits: 0, hours: 0, perDay: new Map() };
      entry.visits += company.scheduledVisits; entry.hours += company.scheduledHours; entry.perDay.set(day.date, company);
      totals.set(company.companyId, entry);
    }
    return [...totals.values()].sort((a, b) => sort === 'name' ? a.name.localeCompare(b.name)
      : sort === 'hours' ? b.hours - a.hours || a.name.localeCompare(b.name) : b.visits - a.visits || a.name.localeCompare(b.name));
  }, [days, sort]);

  const shownCustomers = customers.slice(0, SHOWN_CUSTOMERS);
  const visitSeries: ChartSeries[] = [
    ...shownCustomers.map((customer, index) => ({
      label: customer.name, color: CUSTOMER_COLORS[index % CUSTOMER_COLORS.length],
      values: days.map(d => customer.perDay.get(d.date)?.scheduledVisits ?? 0),
    })),
    ...(customers.length > SHOWN_CUSTOMERS ? [{
      label: 'Other customers', color: '#cbd5e1',
      values: days.map(d => d.scheduledVisits - shownCustomers.reduce((sum, c) => sum + (c.perDay.get(d.date)?.scheduledVisits ?? 0), 0)),
    }] : []),
  ];
  // Only days that have passed can have actual hours, so the gap is measured against those.
  const today = new Date().toLocaleDateString('en-CA');
  const hourSeries: ChartSeries[] = [
    { label: 'Scheduled hours', color: '#adb5d4', kind: 'bar', values: days.map(d => d.scheduledHours) },
    { label: 'Actual hours', color: '#16a34a', kind: 'line', values: days.map(d => (d.date <= today ? d.actualHours : null)) },
  ];
  const totalVisits = days.reduce((sum, d) => sum + d.scheduledVisits, 0);
  const busiest = days.reduce<Day | null>((best, d) => (!best || d.scheduledVisits > best.scheduledVisits ? d : best), null);
  const scheduledTotal = days.reduce((sum, d) => sum + d.scheduledHours, 0);
  const actualTotal = days.reduce((sum, d) => sum + d.actualHours, 0);
  const pastScheduled = days.filter(d => d.date < today).reduce((sum, d) => sum + d.scheduledHours, 0);
  const pastActual = days.filter(d => d.date < today).reduce((sum, d) => sum + d.actualHours, 0);
  const gap = pastScheduled > 0 ? Math.round(((pastActual - pastScheduled) / pastScheduled) * 100) : null;
  const shortDays = days.filter(d => d.date < today && d.scheduledHours > 0 && d.actualHours < d.scheduledHours * 0.9).length;
  const hasData = days.some(d => d.scheduledVisits > 0 || d.actualHours > 0);

  const monthSwitcher = <Group gap="xs" wrap="nowrap">
    <Button size="xs" variant="default" aria-label="Previous month" onClick={() => setMonth(shiftMonth(month, -1))}>‹</Button>
    <Text size="sm" fw={600} style={{ minWidth: 150, textAlign: 'center' }}>{monthTitle(month)}</Text>
    <Button size="xs" variant="default" aria-label="Next month" onClick={() => setMonth(shiftMonth(month, 1))}>›</Button>
  </Group>;

  if (failed) return <Stack gap="md">
    <Paper withBorder p="md" radius="md" className="office-card"><Group justify="space-between" wrap="wrap"><Text c="dimmed">Charts are not available right now.</Text><Button variant="light" onClick={() => setAttempt(n => n + 1)}>Retry charts</Button></Group></Paper>
    <EmployeeWeekHours />
  </Stack>;
  if (!data) return <Paper withBorder p="md" radius="md" className="office-card"><Text c="dimmed">Loading charts…</Text></Paper>;

  return <Stack gap="md">
    <Paper withBorder p="md" radius="md" className="office-card">
      <Group justify="space-between" mb="sm" wrap="wrap">
        <div>
          <Text fw={650}>Visits per day</Text>
          <Text size="xs" c="dimmed">{totalVisits} visits{busiest && busiest.scheduledVisits > 0 ? ` · busiest day ${Number(busiest.date.slice(8))} ${monthTitle(month).split(' ')[0].slice(0, 3)} (${busiest.scheduledVisits})` : ''} · bars stack the top customers for the chosen sort</Text>
        </div>
        <Group gap="sm" wrap="wrap">
          {monthSwitcher}
          <Select aria-label="Sort customers by" size="xs" w={200} allowDeselect={false} value={sort} onChange={value => setSort((value ?? 'visits') as SortKey)} data={SORTS} />
        </Group>
      </Group>
      {!hasData ? <Text c="dimmed" size="sm">No visits in {monthTitle(month)}.</Text>
        : <DailyChart labels={labels} series={visitSeries}
          label={`Visits per day in ${monthTitle(month)}. All customers: ${totalVisits} in total. ${visitSeries.map(s => `${s.label}: ${s.values.reduce<number>((a, b) => a + (b ?? 0), 0)} in total`).join('. ')}`} />}
    </Paper>

    <Paper withBorder p="md" radius="md" className="office-card">
      <Group justify="space-between" mb={4} wrap="wrap">
        <div>
          <Text fw={650}>Scheduled hours vs actual hours per day</Text>
          <Text size="xs" c="dimmed">Bars: scheduled visit length. Line: submitted employee time. A visit without a valid submitted time adds no actual hours.</Text>
          {hasData && <Group gap="xs" mt={6}>
            <Badge tt="none" variant="light" color="brand">{scheduledTotal.toFixed(1)} h scheduled</Badge>
            <Badge tt="none" variant="light" color="green">{actualTotal.toFixed(1)} h actual</Badge>
            {gap !== null && <Badge tt="none" variant="light" color={gap < -10 ? 'red' : gap < 0 ? 'orange' : 'green'}>{gap > 0 ? '+' : ''}{gap}% vs scheduled so far</Badge>}
            {shortDays > 0 && <Badge tt="none" variant="light" color="orange">{shortDays} {shortDays === 1 ? 'day' : 'days'} under 90%</Badge>}
          </Group>}
        </div>
        {monthSwitcher}
      </Group>
      {!hasData ? <Text c="dimmed" size="sm">No hours in {monthTitle(month)}.</Text>
        : <DailyChart labels={labels} series={hourSeries} unit=" h"
          label={`Scheduled and actual hours per day in ${monthTitle(month)}. Scheduled hours in total: ${scheduledTotal.toFixed(1)}. Actual hours in total: ${actualTotal.toFixed(1)}.`} />}
    </Paper>

    <EmployeeWeekHours />
  </Stack>;
}
