'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { Alert, Badge, Button, FileInput, Group, Loader, Modal, Paper, Radio, Select, SimpleGrid, Stack, Table, Text, TextInput, Textarea, Title } from '@mantine/core';
import { ChevronLeft, ChevronRight, Download, Plus } from 'lucide-react';
import { adminEmployees, adminTenant, type Employee } from '@/lib/adminApi';
import {
  adminExpenses, CATEGORY_LABELS, EXPENSE_CATEGORIES, expenseTypeLabel, STATUS_COLORS, STATUS_LABELS, VAT_RATES,
  type Expense, type ExpenseFields, type ExpenseKind, type ExpensePaidBy, type ExpenseStatus,
} from '@/lib/expensesApi';
import { showError, showSuccess } from '@/lib/toast';

// Expenses for the office. Each expense counts in the month its payment was made, so the list is by payment month.
// Employees add their own from the employee portal and choose Company or Personal; the office approves or rejects them,
// may correct that choice, adds expenses for anyone or for the company, and records reimbursements.

const COMPANY = '__company';
const money = (value: number) => new Intl.NumberFormat('en-IE', { style: 'currency', currency: 'EUR' }).format(value);
const monthName = (month: string) => new Intl.DateTimeFormat('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${month}-01T00:00:00Z`));
const shiftMonth = (month: string, by: number) => { const d = new Date(`${month}-01T00:00:00Z`); d.setUTCMonth(d.getUTCMonth() + by); return d.toISOString().slice(0, 7); };
const today = (zone: string) => new Intl.DateTimeFormat('en-CA', { year: 'numeric', month: '2-digit', day: '2-digit', timeZone: zone }).format(new Date());
const dayText = (date: string) => new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${date}T00:00:00Z`));
const whenText = (iso: string, zone: string) => new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZone: zone }).format(new Date(iso));
const personName = (e: Employee) => `${e.firstName} ${e.lastName}`.trim() || e.email;
const STATUS_FILTERS: { value: string; label: string }[] = [
  { value: '', label: 'All' }, { value: 'Submitted', label: 'Waiting' }, { value: 'Approved', label: 'Approved' },
  { value: 'Rejected', label: 'Rejected' }, { value: 'Reimbursed', label: 'Reimbursed' },
];

export default function ExpensesPage() {
  const [zone, setZone] = useState('Europe/Helsinki');
  const [month, setMonth] = useState<string | null>(null);
  const [status, setStatus] = useState('');
  const [items, setItems] = useState<Expense[] | null>(null);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [employees, setEmployees] = useState<Employee[]>([]);
  const [open, setOpen] = useState<Expense | null>(null);
  const [editing, setEditing] = useState<Expense | 'new' | null>(null);

  useEffect(() => {
    let live = true;
    void adminTenant.get().then(profile => {
      let chosen = 'Europe/Helsinki';
      const tz = profile?.timeZoneId?.trim();
      if (tz) { try { new Intl.DateTimeFormat('en-GB', { timeZone: tz }); chosen = tz; } catch { /* keep the default */ } }
      if (live) { setZone(chosen); setMonth(today(chosen).slice(0, 7)); }
    }).catch(() => { if (live) setMonth(today('Europe/Helsinki').slice(0, 7)); });
    void adminEmployees.list(true).then(list => { if (live && list) setEmployees(list.filter(e => e.role !== 'partner')); });
    return () => { live = false; };
  }, []);

  const load = useCallback(async () => {
    if (!month) return;
    setLoading(true); setFailed(false);
    const data = await adminExpenses.list(month, (status || null) as ExpenseStatus | null);
    setItems(data); setFailed(!data); setLoading(false);
  }, [month, status]);
  useEffect(() => { void load(); }, [load]);

  // A saved change replaces the row and the open detail, so the version is current for the next action.
  const replaced = (saved: Expense) => {
    setItems(list => list ? list.map(e => (e.id === saved.id ? saved : e)) : list);
    setOpen(current => (current?.id === saved.id ? saved : current));
  };

  const totals = useMemo(() => {
    const list = items ?? [];
    const counted = list.filter(e => (e.status === 'Approved' || e.status === 'Reimbursed') && e.kind === 'Company');
    return {
      waiting: list.filter(e => e.status === 'Submitted').length,
      companyNet: counted.reduce((t, e) => t + e.netAmount, 0),
      owed: list.filter(e => e.status === 'Approved' && e.reimbursable).reduce((t, e) => t + e.amountGross, 0),
    };
  }, [items]);

  if (!month) return <Loader aria-label="Loading expenses" />;

  return (
    <Stack gap="lg">
      <Group justify="space-between" align="flex-end" wrap="wrap" gap="sm">
        <div>
          <Title order={2} component="h1">Expenses</Title>
          <Text size="sm" c="dimmed">Each expense counts in the month its payment was made. Approved company expenses come off profit in the ledger; personal ones are kept as a record only.</Text>
        </div>
        <Group gap="sm" wrap="wrap">
          <Group gap={4} role="group" aria-label="Payment month">
            <Button variant="subtle" aria-label="Previous month" onClick={() => setMonth(shiftMonth(month, -1))}><ChevronLeft size={18} /></Button>
            <Text fw={700} miw={130} ta="center" aria-live="polite">{monthName(month)}</Text>
            <Button variant="subtle" aria-label="Next month" onClick={() => setMonth(shiftMonth(month, 1))}><ChevronRight size={18} /></Button>
          </Group>
          <Button leftSection={<Plus size={16} />} onClick={() => setEditing('new')}>Add expense</Button>
        </Group>
      </Group>

      <Group gap="sm" wrap="wrap" role="group" aria-label="Status">
        {STATUS_FILTERS.map(f => (
          <Button key={f.value || 'all'} size="compact-md" variant={status === f.value ? 'filled' : 'light'} aria-pressed={status === f.value}
            onClick={() => setStatus(f.value)}>{f.label}</Button>
        ))}
      </Group>

      {loading && !items ? <Loader aria-label="Loading expenses" /> : failed ? (
        <Alert color="red" variant="light" title="Expenses could not be loaded.">
          <Group gap="sm"><Text size="sm">Check your connection, then try again.</Text><Button size="xs" variant="light" onClick={() => void load()}>Retry</Button></Group>
        </Alert>
      ) : items ? (
        <>
          <SimpleGrid cols={{ base: 1, xs: 3 }} spacing="md">
            <Summary label="Waiting for a decision" value={String(totals.waiting)} />
            <Summary label="Company expenses (excl. VAT)" value={money(totals.companyNet)} />
            <Summary label="Owed to employees" value={money(totals.owed)} />
          </SimpleGrid>
          {items.length === 0 ? <Text>No expenses paid in {monthName(month)}{status ? ' with this status' : ''}.</Text> : (
            <Table.ScrollContainer minWidth={760}>
              <Table className="admin-card-table" aria-label={`Expenses paid in ${monthName(month)}`} highlightOnHover>
                <Table.Thead><Table.Tr><Table.Th>Paid on</Table.Th><Table.Th>For</Table.Th><Table.Th>What</Table.Th><Table.Th>Type</Table.Th>
                  <Table.Th ta="right">Amount</Table.Th><Table.Th>Status</Table.Th><Table.Th /></Table.Tr></Table.Thead>
                <Table.Tbody>
                  {items.map(e => (
                    <Table.Tr key={e.id}>
                      <Table.Td>{dayText(e.paidOn)}</Table.Td>
                      <Table.Td>{e.employeeName ?? 'Company'}</Table.Td>
                      <Table.Td><Text size="sm" fw={600}>{e.description}</Text><Text size="xs" c="dimmed">{CATEGORY_LABELS[e.category] ?? e.category}</Text></Table.Td>
                      <Table.Td>{expenseTypeLabel(e)}</Table.Td>
                      <Table.Td ta="right">{money(e.amountGross)}</Table.Td>
                      <Table.Td><Badge color={STATUS_COLORS[e.status]} variant="light">{STATUS_LABELS[e.status]}</Badge></Table.Td>
                      <Table.Td><Button size="compact-sm" variant="light" aria-label={`Open ${e.description}, ${money(e.amountGross)}`} onClick={() => setOpen(e)}>Open</Button></Table.Td>
                    </Table.Tr>
                  ))}
                </Table.Tbody>
              </Table>
            </Table.ScrollContainer>
          )}
        </>
      ) : null}

      <ExpenseDetail expense={open} zone={zone} onClose={() => setOpen(null)} onSaved={replaced} onEdit={e => { setOpen(null); setEditing(e); }} />
      <ExpenseForm key={editing === 'new' ? 'new' : editing?.id ?? 'none'} target={editing} employees={employees} zone={zone}
        onClose={() => setEditing(null)}
        onSaved={saved => { setEditing(null); if (saved.paidOn.slice(0, 7) !== month) setMonth(saved.paidOn.slice(0, 7)); else void load(); }} />
    </Stack>
  );
}

function Summary({ label, value }: { label: string; value: string }) {
  return (
    <Paper withBorder p="md" radius="md">
      <Text size="sm" fw={600} c="dimmed">{label}</Text>
      <Text fw={800} fz={22}>{value}</Text>
    </Paper>
  );
}

/** One expense: its details, receipts and history, and the actions its status allows. */
function ExpenseDetail({ expense, zone, onClose, onSaved, onEdit }: { expense: Expense | null; zone: string; onClose: () => void;
  onSaved: (e: Expense) => void; onEdit: (e: Expense) => void }) {
  const [kind, setKind] = useState<ExpenseKind>('Company');
  const [paidBy, setPaidBy] = useState<ExpensePaidBy>('Employee');
  const [note, setNote] = useState('');
  const [reason, setReason] = useState('');
  const [reimbursedOn, setReimbursedOn] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!expense) return;
    setKind(expense.kind); setPaidBy(expense.paidBy); setNote(''); setReason(''); setError('');
    setReimbursedOn(today(zone));
  }, [expense, zone]);

  if (!expense) return null;
  const act = async (run: () => Promise<{ ok: true; value: Expense } | { ok: false; message: string }>, done: string) => {
    setBusy(true); setError('');
    const result = await run();
    setBusy(false);
    if (!result.ok) { setError(result.message); return; }
    onSaved(result.value); showSuccess(done);
  };
  const forEmployee = !!expense.employeeId;

  return (
    <Modal opened onClose={onClose} title={`${expense.description} · ${money(expense.amountGross)}`} size="lg" closeButtonProps={{ 'aria-label': 'Close' }}>
      <Stack gap="md">
        <Group gap="xs"><Badge color={STATUS_COLORS[expense.status]} variant="light">{STATUS_LABELS[expense.status]}</Badge>
          <Text size="sm">{expenseTypeLabel(expense)}</Text></Group>
        <SimpleGrid cols={2} spacing="xs">
          <Field label="For" value={expense.employeeName ?? 'Company'} />
          <Field label="Paid on" value={dayText(expense.paidOn)} />
          <Field label="Category" value={CATEGORY_LABELS[expense.category] ?? expense.category} />
          <Field label="Amount" value={`${money(expense.amountGross)} incl. ${expense.vatRatePercent}% VAT`} />
          <Field label="VAT" value={money(expense.vatAmount)} />
          <Field label="Net" value={money(expense.netAmount)} />
          {expense.reimbursedOn && <Field label="Reimbursed on" value={dayText(expense.reimbursedOn)} />}
          {expense.decisionNote && <Field label="Decision note" value={expense.decisionNote} />}
        </SimpleGrid>

        <Stack gap={4}>
          <Text size="sm" fw={700}>Receipts</Text>
          {expense.receipts.length === 0 ? <Text size="sm" c="dimmed">No receipt attached.</Text> : (
            <Group gap="xs">
              {expense.receipts.map(r => (
                <Button key={r.id} size="compact-sm" variant="light" leftSection={<Download size={14} />}
                  onClick={() => void adminExpenses.downloadReceipt(expense, r).then(ok => { if (!ok) showError('The receipt could not be downloaded.'); })}>{r.fileName}</Button>
              ))}
            </Group>
          )}
        </Stack>

        {error && <Alert color="red" role="alert">{error}</Alert>}

        {expense.status === 'Submitted' && (
          <Paper withBorder p="sm" radius="md">
            <Stack gap="sm">
              <Text fw={700}>Approve</Text>
              {forEmployee && (
                <Radio.Group label="Whose cost is it?" value={kind} onChange={v => setKind(v as ExpenseKind)}>
                  <Group mt={4}><Radio value="Company" label="Company expense" /><Radio value="Personal" label="Personal expense" /></Group>
                </Radio.Group>
              )}
              {forEmployee && kind === 'Company' && (
                <Radio.Group label="Who paid?" value={paidBy} onChange={v => setPaidBy(v as ExpensePaidBy)}>
                  <Group mt={4}><Radio value="Employee" label="The employee (reimburse them)" /><Radio value="Company" label="Company card or account" /></Group>
                </Radio.Group>
              )}
              <TextInput label="Note (optional)" value={note} onChange={e => setNote(e.currentTarget.value)} />
              <Group>
                <Button loading={busy} onClick={() => void act(() => adminExpenses.approve(expense, kind, paidBy, note), 'Expense approved.')}>Approve</Button>
                <Button variant="default" onClick={() => onEdit(expense)}>Change details</Button>
              </Group>
              <Textarea label="Reason for rejecting" value={reason} onChange={e => setReason(e.currentTarget.value)} autosize minRows={1} />
              <Group><Button color="red" variant="light" loading={busy} disabled={!reason.trim()}
                onClick={() => void act(() => adminExpenses.reject(expense, reason.trim()), 'Expense rejected.')}>Reject</Button></Group>
            </Stack>
          </Paper>
        )}

        {expense.status === 'Approved' && expense.reimbursable && (
          <Paper withBorder p="sm" radius="md">
            <Stack gap="sm">
              <Text fw={700}>Reimburse {expense.employeeName}</Text>
              <TextInput type="date" label="Reimbursed on" value={reimbursedOn} onChange={e => setReimbursedOn(e.currentTarget.value)} max={today(zone)} />
              <Group><Button loading={busy} disabled={!reimbursedOn}
                onClick={() => void act(() => adminExpenses.reimbursed(expense, reimbursedOn), 'Reimbursement recorded.')}>Mark reimbursed</Button></Group>
            </Stack>
          </Paper>
        )}

        {(expense.status === 'Approved' || expense.status === 'Rejected') && (
          <Paper withBorder p="sm" radius="md">
            <Stack gap="sm">
              <Text fw={700}>Reopen</Text>
              <Text size="sm" c="dimmed">Sends the expense back to waiting for a decision so it can be corrected.</Text>
              <Textarea label="Reason for reopening" value={reason} onChange={e => setReason(e.currentTarget.value)} autosize minRows={1} />
              <Group><Button variant="light" loading={busy} disabled={!reason.trim()}
                onClick={() => void act(() => adminExpenses.reopen(expense, reason.trim()), 'Expense reopened.')}>Reopen</Button></Group>
            </Stack>
          </Paper>
        )}

        <Stack gap={4}>
          <Text size="sm" fw={700}>History</Text>
          <ul aria-label="History" style={{ margin: 0, paddingLeft: 18 }}>
            {expense.history.map((h, i) => <li key={i}><Text size="sm">{whenText(h.atUtc, zone)} · {h.byName}: {h.what}</Text></li>)}
          </ul>
        </Stack>
      </Stack>
    </Modal>
  );
}

function Field({ label, value }: { label: string; value: string }) {
  return <div><Text size="xs" c="dimmed">{label}</Text><Text size="sm" fw={600}>{value}</Text></div>;
}

/** Add an expense (approved at once), or change one that waits for a decision. */
function ExpenseForm({ target, employees, zone, onClose, onSaved }: { target: Expense | 'new' | null; employees: Employee[]; zone: string;
  onClose: () => void; onSaved: (e: Expense) => void }) {
  const existing = target && target !== 'new' ? target : null;
  const [who, setWho] = useState<string>(existing ? existing.employeeId ?? COMPANY : COMPANY);
  const [fields, setFields] = useState<ExpenseFields>(() => existing ? {
    paidOn: existing.paidOn, amountGross: existing.amountGross.toFixed(2), vatRatePercent: String(existing.vatRatePercent),
    category: existing.category, description: existing.description, kind: existing.kind, paidBy: existing.paidBy,
  } : { paidOn: today(zone), amountGross: '', vatRatePercent: '25.5', category: 'Supplies', description: '', kind: 'Company', paidBy: 'Employee' });
  const [files, setFiles] = useState<File[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  if (!target) return null;
  const set = (patch: Partial<ExpenseFields>) => setFields(f => ({ ...f, ...patch }));
  const forCompany = who === COMPANY;
  const options = [{ value: COMPANY, label: 'The company' }, ...employees.filter(e => e.isActive || e.id === existing?.employeeId)
    .map(e => ({ value: e.id, label: personName(e) }))];

  const save = async () => {
    setBusy(true); setError('');
    const sent = forCompany ? { ...fields, kind: 'Company' as const, paidBy: 'Company' as const } : fields;
    const result = existing ? await adminExpenses.update(existing, sent, files) : await adminExpenses.create(sent, forCompany ? null : who, files);
    setBusy(false);
    if (!result.ok) { setError(result.message); return; }
    showSuccess(existing ? 'Expense changed.' : 'Expense added and approved.');
    onSaved(result.value);
  };

  return (
    <Modal opened onClose={onClose} title={existing ? 'Change expense' : 'Add expense'} size="lg" closeButtonProps={{ 'aria-label': 'Close' }}>
      <Stack gap="sm">
        <Select label="For" data={options} value={who} onChange={v => setWho(v ?? COMPANY)} allowDeselect={false} disabled={!!existing} searchable />
        <TextInput type="date" label="Paid on" description="The day the payment was made. The expense counts in that month." required
          value={fields.paidOn} max={today(zone)} onChange={e => set({ paidOn: e.currentTarget.value })} />
        <Group grow align="flex-start">
          <TextInput label="Amount incl. VAT (EUR)" required inputMode="decimal" value={fields.amountGross} onChange={e => set({ amountGross: e.currentTarget.value })} />
          <Select label="VAT rate" data={VAT_RATES.map(r => ({ value: r, label: `${r} %` }))} value={fields.vatRatePercent} allowDeselect={false}
            onChange={v => set({ vatRatePercent: v ?? '25.5' })} />
        </Group>
        <Select label="Category" data={EXPENSE_CATEGORIES.map(c => ({ value: c, label: CATEGORY_LABELS[c] }))} value={fields.category} allowDeselect={false}
          onChange={v => set({ category: v ?? 'Other' })} />
        <Textarea label="What was it for?" required value={fields.description} maxLength={500} autosize minRows={2} onChange={e => set({ description: e.currentTarget.value })} />
        {!forCompany && (
          <Radio.Group label="Whose cost is it?" value={fields.kind} onChange={v => set({ kind: v as ExpenseKind })}>
            <Group mt={4}><Radio value="Company" label="Company expense" /><Radio value="Personal" label="Personal expense" /></Group>
          </Radio.Group>
        )}
        {!forCompany && fields.kind === 'Company' && (
          <Radio.Group label="Who paid?" value={fields.paidBy} onChange={v => set({ paidBy: v as ExpensePaidBy })}>
            <Group mt={4}><Radio value="Employee" label="The employee (reimburse them)" /><Radio value="Company" label="Company card or account" /></Group>
          </Radio.Group>
        )}
        <FileInput label={existing && existing.receipts.length > 0 ? 'Add more receipts' : 'Receipts'} description="Photos (JPEG, PNG, WebP) or PDF, up to 5 files of 10 MB."
          multiple accept="image/jpeg,image/png,image/webp,application/pdf" value={files} onChange={setFiles} clearable />
        {error && <Alert color="red" role="alert">{error}</Alert>}
        <Group justify="flex-end">
          <Button variant="default" onClick={onClose}>Cancel</Button>
          <Button loading={busy} onClick={() => void save()}>{existing ? 'Save changes' : 'Add expense'}</Button>
        </Group>
      </Stack>
    </Modal>
  );
}
