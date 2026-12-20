'use client';

import { useEffect, useMemo, useState } from 'react';
import { Badge, Button, Group, Loader, Modal, NumberInput, Paper, Select, Stack, Table, Text, TextInput } from '@mantine/core';
import { adminEmployees, type Employee, type Shift, type ShiftOccurrence } from '@/lib/adminApi';
import { specialPayApi, versionOn, type SpecialPay } from '@/lib/specialPayApi';
import { showSuccess } from '@/lib/toast';

const money = (value: number) => `€${value.toFixed(2)}`;
const hoursText = (value: number) => `${Number.isInteger(value) ? value : value.toFixed(2)} h`;
const amount = (value: number | '') => (value === '' ? null : Number(value));

type Cleaner = { employee: Employee; agreements: SpecialPay[] };

/**
 * Special pay for one visit: shows what each assigned cleaner is paid for it now, and adds or changes a one-visit agreement
 * for one of them. Admin only. Hours are the visit's scheduled hours split between its cleaners, as in the finance ledger.
 */
export function VisitCleanerPayDialog({ shift, visit, timeZoneId, onClose }: { shift: Shift; visit: ShiftOccurrence; timeZoneId: string; onClose: () => void }) {
  const assignees = useMemo(() => visit.assigneeIds ?? [], [visit.assigneeIds]);
  const [cleaners, setCleaners] = useState<Cleaner[] | null | undefined>(undefined);
  const [chosen, setChosen] = useState<string | null>(assignees[0] ?? null);
  const [rate, setRate] = useState<number | ''>('');
  const [extra, setExtra] = useState<number | ''>('');
  const [reason, setReason] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const start = Date.parse(visit.startUtc);
  const localDate = new Intl.DateTimeFormat('en-CA', { year: 'numeric', month: '2-digit', day: '2-digit', timeZone: timeZoneId }).format(new Date(visit.startUtc));
  const when = `${new Intl.DateTimeFormat('en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: timeZoneId }).format(new Date(visit.startUtc))}, ${
    new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZone: timeZoneId }).formatRange(new Date(visit.startUtc), new Date(visit.endUtc))}`;
  const visitHours = (Date.parse(visit.endUtc) - start) / 3_600_000;
  const paidHours = assignees.length > 0 ? Math.round((visitHours / assignees.length) * 100) / 100 : visitHours;

  useEffect(() => {
    let live = true;
    void (async () => {
      try {
        const people = await adminEmployees.list(true);
        const list = await Promise.all(assignees.map(async id => {
          const employee = people?.find(e => e.id === id);
          const agreements = employee ? await specialPayApi.list(id) : [];
          if (!employee || agreements === null) throw new Error('unavailable');
          return { employee, agreements: agreements.filter(a => a.shiftId === shift.id) };
        }));
        if (live) setCleaners(list);
      } catch { if (live) setCleaners(null); }
    })();
    return () => { live = false; };
  }, [assignees, shift.id]);

  const ownVisit = (c: Cleaner) => c.agreements.find(a => a.scope === 'Visit' && a.visitStartUtc && Date.parse(a.visitStartUtc) === start) ?? null;
  const workOrder = (c: Cleaner) => {
    for (const a of c.agreements.filter(x => x.scope === 'WorkOrder')) { const v = versionOn(a, localDate); if (v) return v; }
    return null;
  };
  const payNow = (c: Cleaner) => {
    const own = ownVisit(c); const terms = own ? own.versions[own.versions.length - 1] : workOrder(c);
    const r = terms?.hourlyRateNet ?? c.employee.payRate ?? null;
    return { rate: r, extra: terms?.extraPerVisitNet ?? 0, source: own ? 'Visit' : terms ? 'WorkOrder' : null };
  };

  const selected = cleaners?.find(c => c.employee.id === chosen) ?? null;
  const existing = selected ? ownVisit(selected) : null;
  useEffect(() => {
    const terms = existing ? existing.versions[existing.versions.length - 1] : null;
    setRate(terms?.hourlyRateNet ?? ''); setExtra(terms?.extraPerVisitNet ?? ''); setReason(terms?.reason ?? ''); setError('');
  }, [existing]);

  const name = (e: Employee) => `${e.firstName} ${e.lastName}`.trim() || e.email;
  const previewRate = rate === '' ? selected?.employee.payRate ?? null : Number(rate);
  const preview = previewRate == null ? null : Math.round((paidHours * previewRate + (extra === '' ? 0 : Number(extra))) * 100) / 100;

  const save = async () => {
    if (!selected) return;
    setError('');
    if (rate === '' && extra === '') { setError('Enter an hourly rate, an extra for this visit, or both.'); return; }
    if (!reason.trim()) { setError('Give the reason for the special pay.'); return; }
    setBusy(true);
    const terms = { hourlyRateNet: amount(rate), extraPerVisitNet: amount(extra), reason: reason.trim() };
    const result = existing
      ? await specialPayApi.change(selected.employee.id, existing.id, terms)
      : await specialPayApi.create(selected.employee.id, { ...terms, shiftId: shift.id, visitStartUtc: visit.startUtc });
    setBusy(false);
    if (!result.ok) { setError(result.message); return; }
    showSuccess(`${name(selected.employee)}'s pay for this visit is saved. The finance ledger uses it.`, 'Employee pay saved');
    onClose();
  };

  return (
    <Modal opened onClose={() => !busy && onClose()} title={`Employee pay — ${when}`} size="lg">
      <Stack gap="md">
        <Text size="sm" c="dimmed">{shift.name} · {hoursText(visitHours)} visit{assignees.length > 1 ? `, ${assignees.length} employees: ${hoursText(paidHours)} each` : ''}</Text>
        {assignees.length === 0 ? <Text size="sm">No employee is assigned to this visit yet. Assign one first, then set their pay here.</Text>
          : cleaners === undefined ? <Loader size="sm" aria-label="Loading employee pay" />
          : cleaners === null ? <Text role="alert" c="red" size="sm">Employee pay could not be loaded. Close and try again.</Text>
          : (
            <>
              <Table.ScrollContainer minWidth={460}>
                <Table aria-label="Pay for this visit">
                  <Table.Thead><Table.Tr><Table.Th>Employee</Table.Th><Table.Th>Paid now</Table.Th><Table.Th>Special pay</Table.Th></Table.Tr></Table.Thead>
                  <Table.Tbody>
                    {cleaners.map(c => {
                      const now = payNow(c);
                      return (
                        <Table.Tr key={c.employee.id}>
                          <Table.Td fw={600}>{name(c.employee)}</Table.Td>
                          <Table.Td>{now.rate != null ? `${hoursText(paidHours)} × ${money(now.rate)}${now.extra ? ` + ${money(now.extra)}` : ''}` : 'No pay rate'}</Table.Td>
                          <Table.Td>{now.source ? <Badge variant="light" color="yellow.9" style={{ textTransform: 'none' }}>{now.source === 'Visit' ? 'This visit' : 'Work order'}</Badge> : <Text size="sm" c="dimmed">None</Text>}</Table.Td>
                        </Table.Tr>
                      );
                    })}
                  </Table.Tbody>
                </Table>
              </Table.ScrollContainer>
              {cleaners.length > 1 && <Select label="Employee" allowDeselect={false} value={chosen} onChange={setChosen} data={cleaners.map(c => ({ value: c.employee.id, label: name(c.employee) }))} />}
              {selected && (
                <Paper withBorder radius="md" p="md">
                  <Stack gap="sm">
                    <Text fw={600} size="sm">{name(selected.employee)}, this visit only</Text>
                    <Group grow align="flex-start" wrap="wrap">
                      <NumberInput label="Hourly rate (€)" placeholder={selected.employee.payRate != null ? `Profile ${money(selected.employee.payRate)}` : 'Profile rate'} min={0} decimalScale={2} fixedDecimalScale value={rate} onChange={value => setRate(typeof value === 'number' ? value : '')} miw={180} />
                      <NumberInput label="Extra for this visit (€)" min={0} decimalScale={2} fixedDecimalScale value={extra} onChange={value => setExtra(typeof value === 'number' ? value : '')} miw={180} />
                    </Group>
                    <TextInput label="Reason" required maxLength={500} placeholder="For example: covered a colleague at short notice" value={reason} onChange={event => setReason(event.currentTarget.value)} />
                    <Text size="sm" data-testid="visit-pay-preview" style={{ background: 'var(--brand-gold-soft, #fbf6ea)', borderRadius: 8, padding: '8px 12px' }}>
                      {preview == null ? 'Set an hourly rate: this employee has no profile rate.'
                        : `${name(selected.employee)} for this visit: ${hoursText(paidHours)} × ${money(previewRate!)}${extra !== '' ? ` + ${money(Number(extra))}` : ''} = ${money(preview)}. Replaces any work order special pay for this visit only.`}
                    </Text>
                  </Stack>
                </Paper>
              )}
              {error && <Text role="alert" c="red" size="sm">{error}</Text>}
            </>
          )}
        <Group justify="flex-end" gap="sm">
          <Button variant="default" disabled={busy} onClick={onClose}>{selected ? 'Cancel' : 'Close'}</Button>
          {selected && <Button loading={busy} onClick={() => void save()}>Save employee pay</Button>}
        </Group>
      </Stack>
    </Modal>
  );
}
