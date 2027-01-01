'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { Badge, Button, Group, Paper, Select, Stack, Text, TextInput, Title } from '@mantine/core';
import { adminActivity, adminEmployees, type ActivityFeedFilters, type ActivityFeedItem, type ActivitySessionInfo, type Employee } from '@/lib/adminApi';
import { ChangeLine, ROLE_LABELS } from '@/components/admin/WorkOrderHistory';
import { FilterBar } from '@/components/admin/FilterBar';

// The whole app's activity log for administrators: who signed in, when, and everything they changed after that, newest
// first. Filters live in the address (?person=…) so a person's activity can be linked to.

const ZONE = 'Europe/Helsinki';
const time = new Intl.DateTimeFormat('en-GB', { timeZone: ZONE, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
const dayName = new Intl.DateTimeFormat('en-GB', { timeZone: ZONE, weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
const dayKey = new Intl.DateTimeFormat('en-CA', { timeZone: ZONE, year: 'numeric', month: '2-digit', day: '2-digit' });
const fullTime = new Intl.DateTimeFormat('en-GB', { timeZone: ZONE, day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
const visitDay = new Intl.DateTimeFormat('en-GB', { timeZone: ZONE, weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });

const AREA_LABELS: Record<string, string> = {
  Session: 'Sign-ins', WorkOrder: 'Work orders', Invoice: 'Invoices', Employee: 'Employees', Company: 'Customers', Branch: 'Branches',
  PartnerRequest: 'Partner requests', KeyRequest: 'Key requests', Key: 'Keys', Expense: 'Expenses', Inventory: 'Inventory', Lead: 'Leads', Booking: 'Bookings',
  Service: 'Services', Agreement: 'Agreements', Checklist: 'Checklists', QualityReport: 'Status reports', SpecialPay: 'Special pay',
  SupplyRequest: 'Supply requests', Partner: 'Partner settings', Settings: 'Settings', Profile: 'Own profile', Entertainment: 'Games',
};
const ROLE_OPTIONS = [{ value: '', label: 'Every role' }, ...['admin', 'manager', 'employee', 'partner', 'Public', 'System'].map(value => ({ value, label: ROLE_LABELS[value] ?? value }))];
const AREA_OPTIONS = [{ value: '', label: 'Everything' }, ...Object.entries(AREA_LABELS).map(([value, label]) => ({ value, label }))];

type Filters = { person: string; role: string; area: string; session: string; from: string; to: string; q: string };
const EMPTY: Filters = { person: '', role: '', area: '', session: '', from: '', to: '', q: '' };
const PARAMS: Record<keyof Filters, string> = { person: 'person', role: 'role', area: 'area', session: 'session', from: 'from', to: 'to', q: 'q' };

function readFilters(): Filters {
  if (typeof window === 'undefined') return EMPTY;
  const params = new URLSearchParams(window.location.search);
  return Object.fromEntries(Object.entries(PARAMS).map(([key, name]) => [key, params.get(name) ?? ''])) as Filters;
}

/** The UTC instant at which a Helsinki calendar day starts. */
function helsinkiDayStart(day: string): string {
  const [y, m, d] = day.split('-').map(Number);
  const guess = Date.UTC(y, m - 1, d);
  const parts = new Intl.DateTimeFormat('en-GB', { timeZone: ZONE, hour: '2-digit', minute: '2-digit', hourCycle: 'h23', day: '2-digit' }).formatToParts(new Date(guess));
  const hour = Number(parts.find(p => p.type === 'hour')?.value ?? 0);
  // Helsinki is 2 or 3 hours ahead of UTC, so local midnight is 22:00 or 21:00 UTC the day before.
  return new Date(guess - hour * 3_600_000).toISOString();
}
const nextDay = (day: string) => { const d = new Date(`${day}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + 1); return d.toISOString().slice(0, 10); };

function toQuery(f: Filters): ActivityFeedFilters {
  return {
    employeeId: f.person || null, role: f.role || null, area: f.area || null, sessionId: f.session || null, q: f.q.trim() || null,
    fromUtc: f.from ? helsinkiDayStart(f.from) : null, toUtc: f.to ? helsinkiDayStart(nextDay(f.to)) : null,
  };
}

const personName = (e: Employee) => `${e.firstName} ${e.lastName}`.trim() || e.email;
const actorLine = (item: ActivityFeedItem) => { const role = ROLE_LABELS[item.actorRole]; return role ? `${item.actorName} (${role})` : item.actorName; };

function Row({ item, session, onPerson, onSession }: {
  item: ActivityFeedItem; session?: ActivitySessionInfo; onPerson: (id: string) => void; onSession: (id: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const signIn = item.area === 'Session';
  const detailsId = `activity-changes-${item.id}`;
  return (
    <Paper component="li" withBorder p="xs" radius="sm" className={`activity-entry${signIn ? ' activity-sign-in' : ''}`}
      style={{ listStyle: 'none', background: signIn ? 'var(--mantine-color-blue-0)' : undefined }}>
      <Group gap="sm" wrap="nowrap" align="flex-start">
        <Text size="sm" fw={600} component="time" dateTime={item.occurredUtc} style={{ minWidth: '3.2rem', fontVariantNumeric: 'tabular-nums' }}>{time.format(new Date(item.occurredUtc))}</Text>
        <Stack gap={2} style={{ minWidth: 0, flex: 1 }}>
          <Group gap="xs" wrap="wrap">
            <Text size="sm" fw={600}>{item.summary}</Text>
            {!signIn && <Badge size="xs" variant="light" color="gray">{AREA_LABELS[item.area] ?? item.area}</Badge>}
          </Group>
          <Text size="xs" c="dimmed">{actorLine(item)}{signIn && item.device ? ` · ${item.device}` : ''}</Text>
          {signIn && session && <Text size="xs">Active until {fullTime.format(new Date(session.lastActiveUtc))}</Text>}
          {item.visitStartUtc && <Text size="xs">Visit: {visitDay.format(new Date(item.visitStartUtc))}</Text>}
          {item.reason && <Text size="xs" style={{ overflowWrap: 'anywhere' }}>Reason: {item.reason}</Text>}
          <Group gap="xs" wrap="wrap">
            {item.changes.length > 0 && (
              <Button variant="subtle" size="compact-xs" aria-expanded={open} aria-controls={detailsId} onClick={() => setOpen(v => !v)}>
                {open ? 'Hide changes' : `Show changes (${item.changes.length})`}
              </Button>
            )}
            {item.actorEmployeeId && <Button variant="subtle" size="compact-xs" onClick={() => onPerson(item.actorEmployeeId!)}>Only {item.actorName}</Button>}
            {signIn && item.sessionId && <Button variant="subtle" size="compact-xs" onClick={() => onSession(item.sessionId!)}>What they did in this sign-in</Button>}
          </Group>
          {open && <ul id={detailsId} style={{ margin: 0, paddingLeft: '1rem', overflowWrap: 'anywhere' }}>{item.changes.map((c, i) => <ChangeLine key={i} change={c} />)}</ul>}
        </Stack>
      </Group>
    </Paper>
  );
}

export default function ActivityPage() {
  const [filters, setFilters] = useState<Filters>(EMPTY);
  const [search, setSearch] = useState('');
  const [ready, setReady] = useState(false);
  const [people, setPeople] = useState<Employee[]>([]);
  const [items, setItems] = useState<ActivityFeedItem[]>([]);
  const [sessions, setSessions] = useState<Record<string, ActivitySessionInfo>>({});
  const [next, setNext] = useState<string | null>(null);
  const [state, setState] = useState<'loading' | 'ready' | 'error'>('loading');
  const [loadingMore, setLoadingMore] = useState(false);

  useEffect(() => {
    const initial = readFilters();
    setFilters(initial); setSearch(initial.q); setReady(true);
    const onPop = () => { const f = readFilters(); setFilters(f); setSearch(f.q); };
    window.addEventListener('popstate', onPop);
    void adminEmployees.list(true).then(list => setPeople(Array.isArray(list) ? list : []));
    return () => window.removeEventListener('popstate', onPop);
  }, []);

  const change = useCallback((patch: Partial<Filters>) => {
    setFilters(current => {
      const updated = { ...current, ...patch };
      const params = new URLSearchParams();
      for (const [key, name] of Object.entries(PARAMS)) { const value = updated[key as keyof Filters]; if (value) params.set(name, value); }
      const target = `${window.location.pathname}${params.size ? `?${params}` : ''}`;
      if (target !== `${window.location.pathname}${window.location.search}`) window.history.pushState(null, '', target);
      return updated;
    });
  }, []);

  // The search box waits for a pause in typing before it asks the server.
  useEffect(() => {
    if (!ready || search === filters.q) return;
    const timer = window.setTimeout(() => change({ q: search }), 400);
    return () => window.clearTimeout(timer);
  }, [search, filters.q, ready, change]);

  const load = useCallback(async () => {
    setState('loading');
    const page = await adminActivity.list(toQuery(filters));
    if (!page || !Array.isArray(page.items)) { setState('error'); return; }
    setItems(page.items); setSessions(page.sessions ?? {}); setNext(page.next); setState('ready');
  }, [filters]);

  useEffect(() => { if (ready) void load(); }, [ready, load]);

  const more = async () => {
    if (!next) return;
    setLoadingMore(true);
    const page = await adminActivity.list(toQuery(filters), next);
    setLoadingMore(false);
    if (!page || !Array.isArray(page.items)) { setState('error'); return; }
    setItems(current => [...current, ...page.items]); setSessions(current => ({ ...current, ...(page.sessions ?? {}) })); setNext(page.next);
  };

  const days = useMemo(() => {
    const groups: { key: string; label: string; items: ActivityFeedItem[] }[] = [];
    for (const item of items) {
      const at = new Date(item.occurredUtc);
      const key = dayKey.format(at);
      if (groups.at(-1)?.key !== key) groups.push({ key, label: dayName.format(at), items: [] });
      groups.at(-1)!.items.push(item);
    }
    return groups;
  }, [items]);

  const personOptions = useMemo(() => [{ value: '', label: 'Everyone' },
    ...people.map(p => ({ value: p.id, label: `${personName(p)} (${ROLE_LABELS[p.role] ?? p.role})` })).sort((a, b) => a.label.localeCompare(b.label))], [people]);
  const filtered = Object.entries(filters).some(([, v]) => v);

  return (
    <Stack gap="md">
      <div>
        <Title order={2} component="h1">Activity</Title>
        <Text size="sm" c="dimmed">Who signed in, and everything they changed, newest first. Times are Helsinki time.</Text>
      </div>
      <FilterBar label="Activity filters">
        <Select label="Person" data={personOptions} value={filters.person} onChange={v => change({ person: v ?? '', session: '' })} searchable allowDeselect={false} comboboxProps={{ withinPortal: true }} />
        <Select label="Role" data={ROLE_OPTIONS} value={filters.role} onChange={v => change({ role: v ?? '' })} allowDeselect={false} />
        <Select label="What" data={AREA_OPTIONS} value={filters.area} onChange={v => change({ area: v ?? '' })} searchable allowDeselect={false} />
        <TextInput label="From" type="date" value={filters.from} max={filters.to || undefined} onChange={e => change({ from: e.currentTarget.value })} />
        <TextInput label="To" type="date" value={filters.to} min={filters.from || undefined} onChange={e => change({ to: e.currentTarget.value })} />
        <TextInput label="Search" placeholder="Invoice, visit, a name…" value={search} onChange={e => setSearch(e.currentTarget.value)} />
      </FilterBar>
      {(filters.session || filtered) && (
        <Group gap="xs" wrap="wrap">
          {filters.session && <Text size="sm">Showing one sign-in only.</Text>}
          <Button variant="subtle" size="compact-sm" onClick={() => { setSearch(''); change(EMPTY); }}>Clear filters</Button>
        </Group>
      )}
      {state === 'loading' && <Text size="sm" role="status">Loading activity…</Text>}
      {state === 'error' && (
        <Group gap="xs"><Text size="sm" role="alert">Activity could not be loaded.</Text><Button variant="subtle" size="compact-sm" onClick={() => void load()}>Try again</Button></Group>
      )}
      {state === 'ready' && items.length === 0 && (
        <Text size="sm">{filtered ? 'Nothing matches these filters.' : 'No activity recorded yet.'} Work order changes are recorded from December 2026. Sign-ins and other changes are recorded from the day this page went live.</Text>
      )}
      {state === 'ready' && days.map(day => (
        <section key={day.key} aria-label={day.label}>
          <Title order={3} size="h5" mb={6}>{day.label}</Title>
          <Stack component="ol" gap={6} aria-label={`Activity on ${day.label}`} style={{ margin: 0, padding: 0 }}>
            {day.items.map(item => (
              <Row key={item.id} item={item} session={item.sessionId ? sessions[item.sessionId] : undefined}
                onPerson={id => change({ person: id, session: '' })} onSession={id => change({ session: id })} />
            ))}
          </Stack>
        </section>
      ))}
      {state === 'ready' && next && <Button variant="light" loading={loadingMore} onClick={() => void more()} style={{ alignSelf: 'flex-start' }}>Load older</Button>}
    </Stack>
  );
}
