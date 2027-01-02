'use client';

import { useState } from 'react';
import { Anchor, Badge, Group, SegmentedControl, Stack, Table, Text, Title, Tooltip } from '@mantine/core';
import type { LedgerKeyJob, LedgerPerson, LedgerPersonLine } from '@/lib/financeApi';

const money = (value: number) => new Intl.NumberFormat('en-IE', { style: 'currency', currency: 'EUR' }).format(value);
const hours = (value: number) => `${Number(value.toFixed(2))} h`;
const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
const isHandover = (job: LedgerKeyJob) => job.kind === 'Handover';
type Show = 'all' | 'cleaning' | 'keys';
type Row = { at: string; line: LedgerPersonLine; job?: undefined } | { at: string; job: LedgerKeyJob; line?: undefined };

/** "3 shifts, 2 key jobs": what a person did in the month. */
export const workCount = (person: LedgerPerson) =>
  [person.shifts || !person.keyJobs?.length ? count(person.shifts, 'shift', 'shifts') : '', person.keyJobs?.length ? count(person.keyJobs.length, 'key job', 'key jobs') : ''].filter(Boolean).join(', ');

/** Everything one person did in the month, by date: cleaning with its pay, and key pickups and handovers with the key numbers and no pay. */
export function PersonWork({ person, onBranch, dateText, timeText }: {
  person: LedgerPerson; onBranch: (companyId: string, branchId: string) => void; dateText: (iso: string) => string; timeText: (start: string, end: string) => string;
}) {
  const [show, setShow] = useState<Show>('all');
  const jobs = person.keyJobs ?? [];
  // A job without a time sorts at the start of its day.
  const rows: Row[] = [
    ...(show === 'keys' ? [] : person.lines.map(line => ({ at: line.startUtc, line }))),
    ...(show === 'cleaning' ? [] : jobs.map(job => ({ at: job.startUtc ?? `${job.date}T00:00:00Z`, job }))),
  ].sort((a, b) => a.at.localeCompare(b.at));
  const place = (item: LedgerPersonLine | LedgerKeyJob) => <Table.Td><Text component="span" size="sm" c="dimmed">{item.companyName} › </Text>
    <Anchor component="button" type="button" className="fin-link" onClick={() => onBranch(item.companyId, item.branchId)}>{item.branchName}</Anchor></Table.Td>;

  return (
    <Stack gap="xs">
      <Group justify="space-between" align="flex-end" wrap="wrap">
        <Title order={3} component="h2">Work orders</Title>
        {jobs.length > 0 && <SegmentedControl aria-label="Work shown" value={show} onChange={value => setShow(value as Show)}
          data={[{ value: 'all', label: 'All work' }, { value: 'cleaning', label: 'Cleaning' }, { value: 'keys', label: 'Keys' }]} />}
      </Group>
      <Table.ScrollContainer minWidth={800}>
        <Table className="admin-card-table" highlightOnHover withTableBorder aria-label={`Work orders by ${person.name}`}>
          <Table.Thead><Table.Tr><Table.Th>Date</Table.Th><Table.Th>Customer › branch</Table.Th><Table.Th>Scheduled</Table.Th><Table.Th ta="right">Paid hours</Table.Th><Table.Th ta="right">Pay worked out</Table.Th><Table.Th ta="right">Net</Table.Th><Table.Th ta="right">VAT</Table.Th><Table.Th ta="right">To pay</Table.Th></Table.Tr></Table.Thead>
          <Table.Tbody>
            {rows.map(({ line: l, job }) => job ? (
              <Table.Tr key={job.requestId} className="fin-key-row">
                <Table.Td fw={600}>{dateText(job.startUtc ?? `${job.date}T12:00:00Z`)}</Table.Td>
                {place(job)}
                <Table.Td c="dimmed">{job.startUtc && job.endUtc ? timeText(job.startUtc, job.endUtc) : '—'}</Table.Td>
                <Table.Td colSpan={5} aria-label="Key handling">
                  <b>{isHandover(job) ? 'Key handover' : 'Key pickup'}</b>{job.keys.length ? ` · ${job.keys.length === 1 ? 'key' : 'keys'} ${job.keys.join(', ')}` : job.keysNotMoved.length ? '' : ' · keys not recorded'}
                  {job.keysNotMoved.length > 0 && <Text component="span" size="sm" className="fin-loss">{` · ${isHandover(job) ? 'not given back' : 'not received'}: ${job.keysNotMoved.join(', ')}`}</Text>}
                </Table.Td>
              </Table.Tr>
            ) : (
              <Table.Tr key={`${l.shiftId}-${l.startUtc}`}>
                <Table.Td fw={600}>{dateText(l.startUtc)}</Table.Td>
                {place(l)}
                <Table.Td c="dimmed">{timeText(l.startUtc, l.endUtc)}</Table.Td>
                <Table.Td ta="right" className="fin-num">{hours(l.paidHours)}</Table.Td>
                <Table.Td ta="right" className="fin-num">{l.rate != null
                  ? <Stack gap={2} align="flex-end"><span>{`${hours(l.paidHours)} × ${money(l.rate)}`}{l.extraNet ? ` + ${money(l.extraNet)}` : ''}</span>{l.specialPay && <SpecialPayTag scope={l.specialPay} reason={l.specialPayReason} />}</Stack>
                  : <Text component="span" fw={700} className="fin-loss">Not set</Text>}</Table.Td>
                <Table.Td ta="right" className="fin-num">{l.payNet != null ? money(l.payNet) : 'No rate'}</Table.Td>
                <Table.Td ta="right" className="fin-num">{l.payVat != null ? money(l.payVat) : '—'}</Table.Td>
                <Table.Td ta="right" className="fin-num" fw={700}>{l.payNet != null && l.payVat != null ? money(l.payNet + l.payVat) : '—'}</Table.Td>
              </Table.Tr>
            ))}
            {show !== 'keys' && !!person.reimbursementsGross && (
              <Table.Tr>
                <Table.Td colSpan={7}>Reimbursements: company expenses {person.name.split(' ')[0]} paid this month</Table.Td>
                <Table.Td ta="right" className="fin-num">{money(person.reimbursementsGross)}</Table.Td>
              </Table.Tr>
            )}
            {show === 'keys' ? <Table.Tr className="fin-total-row"><Table.Td colSpan={8}>{count(jobs.length, 'key job', 'key jobs')}</Table.Td></Table.Tr> : <Table.Tr className="fin-total-row">
              <Table.Td colSpan={3}>{show === 'cleaning' ? count(person.shifts, 'shift', 'shifts') : workCount(person)}</Table.Td><Table.Td ta="right" className="fin-num">{hours(person.hours)}</Table.Td><Table.Td />
              <Table.Td ta="right" className="fin-num">{money(person.payNet)}</Table.Td><Table.Td ta="right" className="fin-num">{money(person.payVat)}</Table.Td>
              <Table.Td ta="right" className="fin-num">{money(person.toPay)}</Table.Td>
            </Table.Tr>}
          </Table.Tbody>
        </Table>
      </Table.ScrollContainer>
      {jobs.length > 0 && <Text size="xs" c="dimmed">Key handling is listed for information and carries no pay.</Text>}
    </Stack>
  );
}

/** Marks pay set by a special pay agreement; its reason is the tooltip and the accessible name. */
export function SpecialPayTag({ scope, reason }: { scope: 'WorkOrder' | 'Visit'; reason?: string | null }) {
  const label = scope === 'Visit' ? 'Special pay · this visit' : 'Special pay · work order';
  return (
    <Tooltip label={reason || label} withArrow multiline maw={280} events={{ hover: true, focus: true, touch: true }}>
      <Badge variant="light" color="yellow.9" size="sm" tabIndex={0} aria-label={reason ? `${label}: ${reason}` : label} style={{ textTransform: 'none', cursor: 'help' }}>{label}</Badge>
    </Tooltip>
  );
}
