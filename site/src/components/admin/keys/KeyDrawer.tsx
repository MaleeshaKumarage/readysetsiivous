'use client';

import { useEffect, useState } from 'react';
import { Badge, Button, Drawer, Group, Select, Stack, Text, TextInput, Textarea, Title } from '@mantine/core';
import { adminEmployees, type Employee } from '@/lib/adminApi';
import { KEY_OPENS, keyApi, keyOpens, keyWhere, type ApartmentKey, type KeyPlace } from '@/lib/keyApi';
import { showSuccess } from '@/lib/toast';

type Step = 'details' | 'give' | 'missing' | 'retire' | 'edit';
const when = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Helsinki', day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
const PLACE_COLOR: Record<KeyPlace, string> = { Office: 'indigo', Employee: 'yellow', Customer: 'gray', Missing: 'red', Retired: 'gray' };

/** One key: where it is, what can be done with it, and everything that has happened to it. */
export function KeyDrawer({ apartmentKey: key, onClose, onChanged, onStale }: {
  apartmentKey: ApartmentKey | null; onClose: () => void; onChanged: (key: ApartmentKey) => void; onStale: () => void;
}) {
  return (
    <Drawer opened={key !== null} onClose={onClose} position="right" size="md" title={key ? `Key ${key.number}` : ''} closeButtonProps={{ 'aria-label': 'Close' }}>
      <div style={{ paddingTop: 16 }}>{key && <KeyDetails key={key.id} item={key} onChanged={onChanged} onStale={onStale} onClose={onClose} />}</div>
    </Drawer>
  );
}

function KeyDetails({ item, onChanged, onStale, onClose }: { item: ApartmentKey; onChanged: (key: ApartmentKey) => void; onStale: () => void; onClose: () => void }) {
  const [step, setStep] = useState<Step>('details');
  const [employees, setEmployees] = useState<Employee[] | null>(null);
  const [employeeId, setEmployeeId] = useState<string | null>(null);
  const [reason, setReason] = useState('');
  const [form, setForm] = useState({ number: '', opens: 'Apartment', notes: '' });
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (step !== 'give' || employees) return;
    adminEmployees.list().then(list => { if (!list) throw new Error(); setEmployees(list.filter(person => person.isActive && person.role !== 'partner')); })
      .catch(() => setError('Employees could not be loaded. Go back and try again.'));
  }, [step, employees]);

  function open(next: Step) {
    setError(''); setReason(''); setEmployeeId(null);
    if (next === 'edit') setForm({ number: item.number, opens: item.opens, notes: item.notes });
    setStep(next);
  }
  async function run(work: () => Promise<ApartmentKey>, done: (key: ApartmentKey) => string) {
    setBusy(true); setError('');
    try {
      const saved = await work();
      showSuccess(done(saved));
      setStep('details');
      onChanged(saved);
      if (saved.place === 'Retired') onClose();
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'The change was not saved. Try again.');
      // Someone else may have moved the key: show the newest state behind the message.
      onStale();
    } finally { setBusy(false); }
  }
  const move = (place: KeyPlace, extra?: { employeeId?: string; reason?: string }) =>
    void run(() => keyApi.move(item, place, extra), saved => `Key ${saved.number}: ${saved.history[0]?.what ?? keyWhere(saved)}.`);
  const problem = error && <Text role="alert" c="red" size="sm">{error}</Text>;
  const back = <Button variant="default" disabled={busy} onClick={() => open('details')}>Cancel</Button>;

  if (step === 'give') return (
    <Stack>
      <Select label="Who gets the key?" placeholder={employees ? 'Choose an employee' : 'Loading employees'} searchable value={employeeId} onChange={setEmployeeId}
        data={(employees ?? []).filter(person => person.id !== item.employeeId).map(person => ({ value: person.id, label: `${person.firstName} ${person.lastName}`.trim() || person.email }))} nothingFoundMessage="No employee with that name" />
      {problem}
      <Group><Button loading={busy} disabled={!employeeId} onClick={() => move('Employee', { employeeId: employeeId! })}>Give key</Button>{back}</Group>
    </Stack>
  );
  if (step === 'missing' || step === 'retire') return (
    <Stack>
      <Textarea label={step === 'missing' ? 'What happened?' : 'Why is the key no longer used?'} description={step === 'retire' ? 'The key leaves the board. Its number can then be used for a new key.' : undefined}
        autosize minRows={3} maxLength={500} required value={reason} onChange={event => setReason(event.currentTarget.value)} />
      {problem}
      <Group><Button color="red" loading={busy} disabled={!reason.trim()} onClick={() => move(step === 'missing' ? 'Missing' : 'Retired', { reason })}>{step === 'missing' ? 'Mark missing' : 'Retire key'}</Button>{back}</Group>
    </Stack>
  );
  if (step === 'edit') return (
    <form onSubmit={event => { event.preventDefault(); void run(() => keyApi.edit(item, form), () => 'Key saved.'); }}>
      <Stack>
        <TextInput label="Key number" required maxLength={40} value={form.number} onChange={event => { const number = event.currentTarget.value; setForm(f => ({ ...f, number })); }} />
        <Select label="Opens" allowDeselect={false} data={KEY_OPENS} value={form.opens} onChange={value => setForm(f => ({ ...f, opens: value ?? f.opens }))} />
        <Textarea label="Notes" autosize minRows={2} maxLength={500} value={form.notes} onChange={event => { const notes = event.currentTarget.value; setForm(f => ({ ...f, notes })); }} />
        {problem}
        <Group><Button type="submit" loading={busy} disabled={!form.number.trim()}>Save</Button>{back}</Group>
      </Stack>
    </form>
  );

  const { place } = item;
  return (
    <Stack>
      <div>
        <Badge color={PLACE_COLOR[place]} variant="light" size="lg" tt="none" c="var(--brand-navy)">{keyWhere(item)}</Badge>
        {place === 'Missing' && item.lastHolder && <Text mt="xs" fw={600}>Last with {item.lastHolder}</Text>}
        <Text mt="xs">{item.branchName}</Text>
        <Text size="sm" c="dimmed">{[item.companyName, item.address].filter(Boolean).join(' · ')}</Text>
        <Text size="sm" c="dimmed">Opens: {keyOpens(item)}</Text>
        {item.notes && <Text size="sm" mt="xs">{item.notes}</Text>}
      </div>
      <Text size="sm">Put the tag <b>{item.tag}</b> on the key ring, never the address.</Text>
      {problem}
      <Group gap="xs">
        {place === 'Office' && <Button disabled={busy} onClick={() => open('give')}>Give to an employee</Button>}
        {place !== 'Office' && <Button loading={busy} onClick={() => move('Office')}>{place === 'Missing' ? 'Found, back in the office' : place === 'Customer' ? 'Received in the office' : 'Back in the office'}</Button>}
        {(place === 'Employee' || place === 'Customer') && <Button variant="default" disabled={busy} onClick={() => open('give')}>{place === 'Employee' ? 'Give to someone else' : 'Received by an employee'}</Button>}
        {(place === 'Office' || place === 'Employee') && <Button variant="default" disabled={busy} onClick={() => move('Customer')}>Returned to the customer</Button>}
        {place !== 'Missing' && <Button variant="outline" color="red" disabled={busy} onClick={() => open('missing')}>Mark missing</Button>}
      </Group>
      <div>
        <Title order={3} size="h5" mb={4}>History</Title>
        <ol className="key-history">{item.history.map((event, index) => <li key={index}>{event.what}{event.reason ? `: ${event.reason}` : ''}<small>{when.format(new Date(event.atUtc))}, by {event.byName}</small></li>)}</ol>
      </div>
      <Group gap="xs">
        <Button variant="subtle" disabled={busy} onClick={() => open('edit')}>Edit number or notes</Button>
        {place !== 'Employee' && <Button variant="subtle" color="red" disabled={busy} onClick={() => open('retire')}>Retire key</Button>}
      </Group>
    </Stack>
  );
}
