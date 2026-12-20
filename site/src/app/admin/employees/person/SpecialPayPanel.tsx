'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { Alert, ActionIcon, Button, Group, Loader, Menu, Modal, NumberInput, Paper, SegmentedControl, Select, Stack, Table, Text, Textarea, TextInput, Title, VisuallyHidden } from '@mantine/core';
import { Ellipsis, Plus, TriangleAlert } from 'lucide-react';
import { adminShifts, adminTenant, type Employee, type Shift } from '@/lib/adminApi';
import { isEnded, specialPayApi, versionOn, type SpecialPay } from '@/lib/specialPayApi';
import { showSuccess } from '@/lib/toast';

const money = (value: number) => `€${value.toFixed(2)}`;
const localToday = (zone: string) => new Intl.DateTimeFormat('en-CA', { year: 'numeric', month: '2-digit', day: '2-digit', timeZone: zone }).format(new Date());
const dayText = (date: string) => new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${date}T00:00:00Z`));
const amount = (value: number | '') => (value === '' ? null : Number(value));

type Editing = { kind: 'add' } | { kind: 'change' | 'end' | 'history'; agreement: SpecialPay };

/**
 * An employee's pay: the profile rate, and special pay agreed for particular work orders or visits. Admin only; the API refuses
 * managers too. Agreements are never deleted: a change starts from a date and an agreement is closed with an end date.
 */
export function SpecialPayPanel({ employee }: { employee: Employee }) {
  const [zone, setZone] = useState('Europe/Helsinki');
  const [agreements, setAgreements] = useState<SpecialPay[] | null | undefined>(undefined);
  const [show, setShow] = useState<'active' | 'ended'>('active');
  const [editing, setEditing] = useState<Editing | null>(null);
  const name = employee.firstName || employee.email;

  const load = useCallback(async () => {
    setAgreements(undefined);
    setAgreements(await specialPayApi.list(employee.id));
  }, [employee.id]);
  useEffect(() => { void load(); }, [load]);
  useEffect(() => {
    let live = true;
    void adminTenant.get().then(profile => {
      const tz = profile?.timeZoneId?.trim();
      if (!tz || !live) return;
      try { new Intl.DateTimeFormat('en-GB', { timeZone: tz }); setZone(tz); } catch { /* keep the default */ }
    });
    return () => { live = false; };
  }, []);

  const today = localToday(zone);
  const visitText = (iso: string) => new Intl.DateTimeFormat('en-GB', { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZone: zone }).format(new Date(iso));
  const active = (agreements ?? []).filter(a => !isEnded(a, today));
  const ended = (agreements ?? []).filter(a => isEnded(a, today));
  const rows = show === 'active' ? active : ended;
  const saved = (message: string) => { setEditing(null); showSuccess(message, 'Special pay saved'); void load(); };

  return (
    <Stack gap="md">
      <Paper withBorder radius="md" p="md">
        <Group justify="space-between" wrap="wrap" gap="sm">
          <Stack gap={2}>
            <Text size="xs" fw={600} c="dimmed" tt="uppercase">Profile pay rate</Text>
            <Title order={3} component="p" size="h3">{employee.payRate != null ? `${money(employee.payRate)} / hour` : 'Not set'}</Title>
            <Text size="sm" c="dimmed">Used for all of {name}&apos;s work unless special pay below applies. Change it under Employees › Edit.</Text>
          </Stack>
        </Group>
      </Paper>

      <Paper withBorder radius="md" p="md">
        <Stack gap="md">
          <Group justify="space-between" align="flex-start" wrap="wrap" gap="sm">
            <Stack gap={2} style={{ flex: '1 1 260px' }}>
              <Title order={2} size="h3">Special pay</Title>
              <Text size="sm" c="dimmed">Higher rates or extra amounts agreed with {name} for particular work orders or visits.</Text>
            </Stack>
            <Button leftSection={<Plus size={16} />} onClick={() => setEditing({ kind: 'add' })}>Add special pay</Button>
          </Group>
          {agreements === undefined ? <Loader size="sm" aria-label="Loading special pay" /> : agreements === null ? (
            <Alert color="red" title="Special pay could not be loaded" styles={{ title: { color: '#7a1d14' } }}>
              <Group gap="sm"><Text size="sm">Pay in the finance ledger is unchanged.</Text><Button size="xs" variant="light" onClick={() => void load()}>Retry</Button></Group>
            </Alert>
          ) : (
            <>
              <SegmentedControl aria-label="Show special pay" value={show} onChange={value => setShow(value as 'active' | 'ended')} style={{ alignSelf: 'flex-start' }}
                data={[{ value: 'active', label: `In force (${active.length})` }, { value: 'ended', label: `Ended (${ended.length})` }]} />
              {rows.length === 0 ? (
                <Text size="sm" c="dimmed">{show === 'active' ? `No special pay. ${name} is paid the profile rate for all work.` : 'No ended special pay.'}</Text>
              ) : (
                <Table.ScrollContainer minWidth={720}>
                  <Table className="admin-card-table" aria-label={`Special pay for ${name}`} verticalSpacing="sm">
                    <Table.Thead><Table.Tr><Table.Th>Applies to</Table.Th><Table.Th>Hourly rate</Table.Th><Table.Th>Extra per visit</Table.Th><Table.Th>In force</Table.Th><Table.Th>Reason</Table.Th><Table.Th><VisuallyHidden>Actions</VisuallyHidden></Table.Th></Table.Tr></Table.Thead>
                    <Table.Tbody>
                      {rows.map(a => {
                        const current = versionOn(a, today) ?? a.versions[a.versions.length - 1];
                        const upcoming = a.scope === 'WorkOrder' && a.versions.find(v => v.effectiveFrom > today);
                        return (
                          <Table.Tr key={a.id}>
                            <Table.Td><Text fw={600} size="sm">{a.shiftName}</Text>
                              <Text size="xs" c="dimmed">{a.scope === 'Visit' ? `One visit · ${a.visitStartUtc ? visitText(a.visitStartUtc) : 'visit no longer scheduled'}` : 'Work order · all visits'}</Text></Table.Td>
                            <Table.Td>{current?.hourlyRateNet != null ? <Text size="sm"><b>{money(current.hourlyRateNet)}</b>{employee.payRate != null && <Text component="span" size="xs" c="dimmed"> (profile {money(employee.payRate)})</Text>}</Text> : <Text size="sm" c="dimmed">Profile rate</Text>}</Table.Td>
                            <Table.Td><Text size="sm">{current?.extraPerVisitNet != null ? money(current.extraPerVisitNet) : '—'}</Text></Table.Td>
                            <Table.Td><Text size="sm">{a.scope === 'Visit' ? 'That visit only' : `From ${dayText(a.versions[0].effectiveFrom)}`}</Text>
                              {a.scope === 'WorkOrder' && <Text size="xs" c="dimmed">{a.endsOn ? `Until ${dayText(a.endsOn)}` : 'No end date'}{upcoming ? ` · changes ${dayText(upcoming.effectiveFrom)}` : ''}</Text>}</Table.Td>
                            <Table.Td maw={240}><Text size="sm" c="dimmed">{current?.reason}</Text></Table.Td>
                            <Table.Td ta="right">
                              <Menu position="bottom-end" withinPortal>
                                <Menu.Target><ActionIcon variant="default" size={44} aria-label={`Actions for special pay on ${a.shiftName}`}><Ellipsis size={18} /></ActionIcon></Menu.Target>
                                <Menu.Dropdown>
                                  <Menu.Item onClick={() => setEditing({ kind: 'change', agreement: a })}>{a.scope === 'Visit' ? 'Change' : 'Change from a date'}</Menu.Item>
                                  {a.scope === 'WorkOrder' && !a.endsOn && <Menu.Item onClick={() => setEditing({ kind: 'end', agreement: a })}>End agreement</Menu.Item>}
                                  <Menu.Item onClick={() => setEditing({ kind: 'history', agreement: a })}>History</Menu.Item>
                                </Menu.Dropdown>
                              </Menu>
                            </Table.Td>
                          </Table.Tr>
                        );
                      })}
                    </Table.Tbody>
                  </Table>
                </Table.ScrollContainer>
              )}
              <Text size="xs" c="dimmed">Past months keep the pay they had; special pay is never deleted.</Text>
            </>
          )}
        </Stack>
      </Paper>

      {editing?.kind === 'add' && <TermsDialog employee={employee} today={today} onClose={() => setEditing(null)} onSaved={() => saved('The finance ledger now uses it.')} />}
      {editing?.kind === 'change' && <TermsDialog employee={employee} today={today} agreement={editing.agreement} onClose={() => setEditing(null)} onSaved={() => saved('The change is in the finance ledger.')} />}
      {editing?.kind === 'end' && <EndDialog employee={employee} today={today} agreement={editing.agreement} onClose={() => setEditing(null)} onSaved={() => saved('Special pay ends on the date you chose.')} />}
      {editing?.kind === 'history' && <HistoryDialog agreement={editing.agreement} onClose={() => setEditing(null)} />}
    </Stack>
  );
}

/** Add special pay for a work order, or change an agreement's terms (from a date, for a work order). */
function TermsDialog({ employee, today, agreement, onClose, onSaved }: { employee: Employee; today: string; agreement?: SpecialPay; onClose: () => void; onSaved: () => void }) {
  const current = agreement ? versionOn(agreement, today) ?? agreement.versions[agreement.versions.length - 1] : null;
  const [shifts, setShifts] = useState<Shift[] | null | undefined>(agreement ? [] : undefined);
  const [shiftId, setShiftId] = useState<string | null>(agreement?.shiftId ?? null);
  const [rate, setRate] = useState<number | ''>(current?.hourlyRateNet ?? '');
  const [extra, setExtra] = useState<number | ''>(current?.extraPerVisitNet ?? '');
  const [from, setFrom] = useState(agreement ? (today > agreement.versions[agreement.versions.length - 1].effectiveFrom ? today : agreement.versions[agreement.versions.length - 1].effectiveFrom) : today);
  const [until, setUntil] = useState('');
  const [reason, setReason] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const visit = agreement?.scope === 'Visit';
  const name = employee.firstName || employee.email;

  useEffect(() => {
    if (agreement) return;
    let live = true;
    void adminShifts.list(undefined, undefined, false, false).then(list => { if (live) setShifts(list ?? null); }).catch(() => { if (live) setShifts(null); });
    return () => { live = false; };
  }, [agreement]);

  const options = useMemo(() => (shifts ?? []).filter(s => s.isActive).sort((a, b) => a.name.localeCompare(b.name)).map(s => ({ value: s.id, label: s.name })), [shifts]);
  const profile = employee.payRate;
  const exampleRate = rate === '' ? profile : Number(rate);
  const example = exampleRate == null ? null : 2 * exampleRate + (extra === '' ? 0 : Number(extra));
  const backdated = !visit && from.slice(0, 7) < today.slice(0, 7);

  const save = async () => {
    setError('');
    if (!agreement && !shiftId) { setError('Choose the work order.'); return; }
    if (rate === '' && extra === '') { setError('Enter an hourly rate, an extra per visit, or both.'); return; }
    if (!reason.trim()) { setError('Give the reason for the special pay.'); return; }
    if (!visit && !from) { setError('Choose the date it starts from.'); return; }
    if (until && until < from) { setError('The end date cannot be before the start date.'); return; }
    setBusy(true);
    const terms = { hourlyRateNet: amount(rate), extraPerVisitNet: amount(extra), reason: reason.trim() };
    const result = agreement
      ? await specialPayApi.change(employee.id, agreement.id, { ...terms, effectiveFrom: visit ? null : from })
      : await specialPayApi.create(employee.id, { ...terms, shiftId: shiftId!, effectiveFrom: from, endsOn: until || null });
    setBusy(false);
    if (result.ok) onSaved(); else setError(result.message);
  };

  const title = agreement ? `${visit ? 'Change special pay' : 'Change special pay from a date'} — ${agreement.shiftName}` : `Add special pay — ${employee.firstName} ${employee.lastName}`.trim();
  return (
    <Modal opened onClose={() => !busy && onClose()} title={title} size="lg">
      <Stack gap="md">
        {!agreement && (shifts === undefined ? <Loader size="sm" aria-label="Loading work orders" /> : shifts === null
          ? <Text role="alert" c="red" size="sm">Work orders could not be loaded. Close and try again.</Text>
          : <Select label="Work order" description={`Applies to all of ${name}'s visits on it.`} placeholder="Search work orders" searchable required
              data={options} value={shiftId} onChange={setShiftId} nothingFoundMessage="No active work order matches" />)}
        <Group grow align="flex-start" wrap="wrap">
          <NumberInput label="Hourly rate (€, before VAT)" description={profile != null ? `Leave empty to keep the profile rate (${money(profile)}).` : 'Leave empty to keep the profile rate.'}
            min={0} decimalScale={2} fixedDecimalScale value={rate} onChange={value => setRate(typeof value === 'number' ? value : '')} miw={200} />
          <NumberInput label="Extra per visit (€, before VAT)" description={`Paid for each completed visit, to ${name} only.`}
            min={0} decimalScale={2} fixedDecimalScale value={extra} onChange={value => setExtra(typeof value === 'number' ? value : '')} miw={200} />
        </Group>
        {!visit && (
          <Group grow align="flex-start" wrap="wrap">
            <TextInput label={agreement ? 'Change starts from' : 'From'} type="date" required value={from} onChange={event => setFrom(event.currentTarget.value)} miw={200} />
            {!agreement && <TextInput label="Until (optional)" type="date" value={until} min={from} onChange={event => setUntil(event.currentTarget.value)} miw={200} />}
          </Group>
        )}
        <Textarea label="Reason" required autosize minRows={2} maxLength={500} placeholder="For example: far-away branch, agreed on 28 Nov" value={reason} onChange={event => setReason(event.currentTarget.value)} />
        <Paper radius="md" p="sm" data-testid="special-pay-preview" style={{ background: 'var(--brand-gold-soft, #fbf6ea)', border: '1px solid var(--brand-gold-border, #ebdba0)' }}>
          <Text size="sm" fw={600}>Pay for a 2 h visit {visit ? '' : 'there'}</Text>
          <Group justify="space-between" gap="xs"><Text size="sm" c="dimmed">Profile rate</Text><Text size="sm">{profile != null ? `2 h × ${money(profile)} = ${money(2 * profile)}` : 'Not set'}</Text></Group>
          <Group justify="space-between" gap="xs"><Text size="sm" c="dimmed">With special pay</Text>
            <Text size="sm" fw={700}>{example == null ? 'Set a rate' : `2 h × ${money(exampleRate!)}${extra !== '' ? ` + ${money(Number(extra))}` : ''} = ${money(example)}`}</Text></Group>
          <Text size="xs" c="dimmed">With two employees on a visit the hours are split; the extra is not.</Text>
        </Paper>
        {backdated && (
          <Alert color="orange" icon={<TriangleAlert size={18} />} title="This changes a past month">
            Finance ledger figures from {dayText(from)} will change for {name}.
          </Alert>
        )}
        {error && <Text role="alert" c="red" size="sm">{error}</Text>}
        <Group justify="flex-end" gap="sm">
          <Button variant="default" disabled={busy} onClick={onClose}>Cancel</Button>
          <Button loading={busy} onClick={() => void save()}>Save special pay</Button>
        </Group>
      </Stack>
    </Modal>
  );
}

function EndDialog({ employee, today, agreement, onClose, onSaved }: { employee: Employee; today: string; agreement: SpecialPay; onClose: () => void; onSaved: () => void }) {
  const latest = agreement.versions[agreement.versions.length - 1].effectiveFrom;
  const [endsOn, setEndsOn] = useState(today > latest ? today : latest);
  const [error, setError] = useState(''); const [busy, setBusy] = useState(false);
  const save = async () => {
    setError(''); setBusy(true);
    const result = await specialPayApi.end(employee.id, agreement.id, endsOn);
    setBusy(false);
    if (result.ok) onSaved(); else setError(result.message);
  };
  return (
    <Modal opened onClose={() => !busy && onClose()} title={`End special pay — ${agreement.shiftName}`}>
      <Stack gap="md">
        <Text size="sm">Visits after this date are paid at {employee.firstName || 'the employee'}&apos;s profile rate. Earlier visits keep their special pay.</Text>
        <TextInput label="Last day of special pay" type="date" required min={latest} value={endsOn} onChange={event => setEndsOn(event.currentTarget.value)} />
        {error && <Text role="alert" c="red" size="sm">{error}</Text>}
        <Group justify="flex-end" gap="sm">
          <Button variant="default" disabled={busy} onClick={onClose}>Cancel</Button>
          <Button loading={busy} disabled={!endsOn} onClick={() => void save()}>End agreement</Button>
        </Group>
      </Stack>
    </Modal>
  );
}

function HistoryDialog({ agreement, onClose }: { agreement: SpecialPay; onClose: () => void }) {
  return (
    <Modal opened onClose={onClose} title={`Special pay history — ${agreement.shiftName}`} size="lg">
      <Table.ScrollContainer minWidth={520}>
        <Table className="admin-card-table" aria-label="Special pay history">
          <Table.Thead><Table.Tr><Table.Th>From</Table.Th><Table.Th>Hourly rate</Table.Th><Table.Th>Extra per visit</Table.Th><Table.Th>Reason</Table.Th></Table.Tr></Table.Thead>
          <Table.Tbody>
            {[...agreement.versions].reverse().map(v => (
              <Table.Tr key={`${v.effectiveFrom}-${v.changedUtc}`}>
                <Table.Td>{agreement.scope === 'Visit' ? 'That visit' : dayText(v.effectiveFrom)}</Table.Td>
                <Table.Td>{v.hourlyRateNet != null ? money(v.hourlyRateNet) : 'Profile rate'}</Table.Td>
                <Table.Td>{v.extraPerVisitNet != null ? money(v.extraPerVisitNet) : '—'}</Table.Td>
                <Table.Td>{v.reason}</Table.Td>
              </Table.Tr>
            ))}
          </Table.Tbody>
        </Table>
      </Table.ScrollContainer>
      {agreement.endsOn && <Text size="sm" mt="sm">Ended after {dayText(agreement.endsOn)}.</Text>}
    </Modal>
  );
}
