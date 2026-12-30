'use client';

import { Fragment, useCallback, useEffect, useMemo, useState } from 'react';
import { Alert, Anchor, Badge, Breadcrumbs, Button, Group, Loader, Menu, Modal, Paper, SimpleGrid, Stack, Table, Text, Title, Tooltip, UnstyledButton } from '@mantine/core';
import { ChevronDown, ChevronLeft, ChevronRight, FileDown, Mail, TriangleAlert } from 'lucide-react';
import { showError, showSuccess } from '@/lib/toast';
import { adminTenant } from '@/lib/adminApi';
import { financeApi, type FinanceLedger, type LedgerBranch, type LedgerCompany, type LedgerPerson } from '@/lib/financeApi';
import './finance.css';
import { useErrorToast } from '@/lib/useErrorToast';
import { MonthSwitcher } from '@/components/admin/MonthSwitcher';
import { LoadError } from '@/components/admin/LoadError';

// The office's finance ledger: what each location earns at its agreed price, what each cleaner is paid for the
// scheduled hours of the visits they completed, and what is left. Views are kept in the URL, so links and Back work:
// ?month=YYYY-MM, then &company= (and &branch=) or &person=.

type View = { month: string; company: string | null; branch: string | null; person: string | null };

const money = (value: number) => new Intl.NumberFormat('en-IE', { style: 'currency', currency: 'EUR' }).format(value);
const signed = (value: number) => (value < 0 ? `−${money(-value)}` : money(value));
const hours = (value: number) => `${Number(value.toFixed(2))} h`;
const margin = (profit: number, income: number) => (income > 0 ? `${Math.round((profit / income) * 100)}%` : '—');
const monthName = (month: string) => new Intl.DateTimeFormat('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${month}-01T00:00:00Z`));
const shiftMonth = (month: string, by: number) => { const d = new Date(`${month}-01T00:00:00Z`); d.setUTCMonth(d.getUTCMonth() + by); return d.toISOString().slice(0, 7); };
const currentMonth = (zone: string) => new Intl.DateTimeFormat('en-CA', { year: 'numeric', month: '2-digit', timeZone: zone }).format(new Date()).slice(0, 7);
const validMonth = (value: string | null) => !!value && /^\d{4}-(0[1-9]|1[0-2])$/.test(value);

function readView(zone: string): View {
  const params = new URLSearchParams(window.location.search);
  const month = params.get('month');
  return { month: validMonth(month) ? month! : currentMonth(zone), company: params.get('company'), branch: params.get('branch'), person: params.get('company') ? null : params.get('person') };
}
function viewUrl(view: View) {
  const params = new URLSearchParams({ month: view.month });
  if (view.company) params.set('company', view.company);
  if (view.company && view.branch) params.set('branch', view.branch);
  if (!view.company && view.person) params.set('person', view.person);
  return `${window.location.pathname}?${params}`;
}

function Profit({ value }: { value: number }) {
  return <Text component="span" fw={700} className={value < 0 ? 'fin-loss' : 'fin-profit'}>{signed(value)}</Text>;
}
function LinkButton({ children, onClick, label }: { children: React.ReactNode; onClick: () => void; label?: string }) {
  return <Anchor component="button" type="button" className="fin-link" onClick={onClick} aria-label={label}>{children}</Anchor>;
}
function Stat({ label, value, note, strong }: { label: string; value: string; note: string; strong?: 'profit' | 'loss' }) {
  return (
    <Paper withBorder p="md" radius="md" className={strong ? `fin-stat fin-stat-${strong}` : 'fin-stat'}>
      <Text size="sm" fw={600} className="fin-stat-label">{label}</Text>
      <Text fw={800} fz={26} className="fin-num">{value}</Text>
      <Text size="xs" className="fin-stat-note">{note}</Text>
    </Paper>
  );
}

export default function FinancePage() {
  const [zone, setZone] = useState('Europe/Helsinki');
  const [view, setView] = useState<View | null>(null);
  const [ledger, setLedger] = useState<FinanceLedger | null>(null);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [exportFailed, setExportFailed] = useState(false);
  useErrorToast(exportFailed ? 'The PDF could not be made. Try again.' : '');
  // The employee's own copy: no customer names, to download or email to the address on their profile.
  const [confirmSend, setConfirmSend] = useState(false);
  const [sending, setSending] = useState(false);

  useEffect(() => {
    let live = true;
    void adminTenant.get().then(profile => {
      const tz = profile?.timeZoneId?.trim();
      let chosen = 'Europe/Helsinki';
      if (tz) { try { new Intl.DateTimeFormat('en-GB', { timeZone: tz }); chosen = tz; } catch { /* keep the default */ } }
      if (live) { setZone(chosen); setView(readView(chosen)); }
    }).catch(() => { if (live) setView(readView('Europe/Helsinki')); });
    const onPop = () => setView(readView(zone));
    window.addEventListener('popstate', onPop);
    return () => { live = false; window.removeEventListener('popstate', onPop); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const month = view?.month;
  const load = useCallback(async () => {
    if (!month) return;
    setLoading(true); setFailed(false);
    const data = await financeApi.ledger(month);
    setLedger(data); setFailed(!data); setLoading(false);
  }, [month]);
  useEffect(() => { void load(); }, [load]);

  const go = (next: View) => { window.history.pushState(null, '', viewUrl(next)); setView(next); window.scrollTo({ top: 0 }); };
  const company = useMemo(() => (view?.company && ledger ? ledger.companies.find(c => c.companyId === view.company) ?? null : null), [view, ledger]);
  const person = useMemo(() => (view?.person && ledger ? ledger.people.find(p => p.employeeId === view.person) ?? null : null), [view, ledger]);
  const branch = company && view?.branch ? company.branches.find(b => b.branchId === view.branch) ?? null : null;

  const dateText = (iso: string) => new Intl.DateTimeFormat('en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: zone }).format(new Date(iso));
  const timeText = (start: string, end: string) => {
    const f = new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZone: zone });
    return `${f.format(new Date(start))}–${f.format(new Date(end))}`;
  };

  if (!view) return <Loader aria-label="Loading the finance ledger" />;
  const home = { ...view, company: null, branch: null, person: null };
  const toCompany = (id: string, branchId?: string) => go({ ...view, company: id, branch: branchId ?? null, person: null });
  const toPerson = (id: string) => go({ ...view, company: null, branch: null, person: id });

  const title = person ? person.name : branch ? branch.name : company ? company.name : 'Finance ledger';
  const crumbs: { label: string; onClick?: () => void }[] = [{ label: `Finance · ${monthName(view.month)}`, onClick: company || person ? () => go(home) : undefined }];
  if (company) crumbs.push({ label: company.name, onClick: branch ? () => toCompany(company.companyId) : undefined });
  if (branch) crumbs.push({ label: branch.name });
  if (person) crumbs.push({ label: person.name });

  // The PDF covers exactly what the screen shows.
  const statementLabel = `Export PDF of ${person ? `${person.name}'s pay statement` : branch ? branch.name : company ? company.name : `the ${monthName(view.month)} ledger`}`;
  const exportPdf = async () => {
    setExporting(true); setExportFailed(false);
    const ok = await financeApi.downloadStatement({ month: view.month, companyId: company?.companyId, branchId: branch?.branchId, personId: person?.employeeId });
    setExporting(false); setExportFailed(!ok);
  };

  const downloadEmployeeCopy = async () => {
    if (!person) return;
    setExporting(true); setExportFailed(false);
    const ok = await financeApi.downloadWorkSummary(view.month, person.employeeId);
    setExporting(false); setExportFailed(!ok);
  };
  const sendEmployeeCopy = async () => {
    if (!person) return;
    setSending(true);
    try {
      const sent = await financeApi.sendWorkSummary(view.month, person.employeeId);
      setConfirmSend(false);
      showSuccess(`${person.name}'s work summary for ${monthName(view.month)} was sent to ${sent.sentTo}.`, 'Email sent');
    } catch (error) {
      showError(error instanceof Error ? error.message : 'The email could not be sent. Try again.', 'Email not sent');
    } finally { setSending(false); }
  };

  // The figures for the screen: the whole month, one company or location, or one person.
  const scope = (() => {
    if (!ledger) return null;
    if (person) return { income: null, pay: person.payNet, vat: person.payVat, hours: person.hours, count: person.shifts, missing: person.missingRates, special: person.specialPayNet ?? 0,
      reimbursements: person.reimbursementsGross ?? 0 };
    const branches = branch ? [branch] : company ? company.branches : ledger.companies.flatMap(c => c.branches);
    const sum = (pick: (b: LedgerBranch) => number) => branches.reduce((total, b) => total + pick(b), 0);
    const workers = branches.flatMap(b => b.visits.flatMap(v => v.workers));
    return { income: sum(b => b.incomeNet), pay: sum(b => b.payNet), vat: sum(b => b.payVat), hours: workers.reduce((t, w) => t + w.paidHours, 0),
      count: sum(b => b.completedVisits), missing: sum(b => b.missingRates), special: workers.reduce((t, w) => t + (w.specialPayNet ?? 0), 0),
      // Reimbursements belong to people, not locations, so only the whole month adds them.
      reimbursements: company ? 0 : ledger.reimbursementsGross ?? 0 };
  })();

  return (
    <Stack gap="lg" className="fin">
      <Modal opened={confirmSend && !!person} onClose={() => { if (!sending) setConfirmSend(false); }} title="Email the work summary?" centered>
        <Stack gap="md">
          <Text size="sm">{person?.name}&apos;s work summary for {monthName(view.month)} goes to the email on their profile as a PDF. It lists the addresses, dates, hours and pay with VAT, without customer names.</Text>
          <Group justify="flex-end" gap="sm">
            <Button variant="default" onClick={() => setConfirmSend(false)} disabled={sending}>Cancel</Button>
            <Button leftSection={<Mail size={16} />} loading={sending} onClick={() => void sendEmployeeCopy()}>Send email</Button>
          </Group>
        </Stack>
      </Modal>
      <Stack gap={6}>
        <Breadcrumbs separator="›" aria-label="Breadcrumb">
          {crumbs.map((crumb, index) => crumb.onClick
            ? <LinkButton key={index} onClick={crumb.onClick}>{crumb.label}</LinkButton>
            : <Text key={index} size="sm" fw={600} aria-current={index === crumbs.length - 1 ? 'page' : undefined}>{crumb.label}</Text>)}
        </Breadcrumbs>
        <Group justify="space-between" align="flex-end" wrap="wrap" gap="sm">
          <div>
            <Title order={2} component="h1">{title}</Title>
            <Text size="sm" c="dimmed">
              {person ? 'Every completed work order, paid on its scheduled hours at the rate in force when it was done.'
                : company ? 'Every completed work order, branch by branch: what the customer pays, what the employees are paid, and what is left.'
                : 'What each branch brings in at its agreed price, what employees are paid for the work done there, and what is left.'}
            </Text>
          </div>
          <Group gap="sm" wrap="wrap">
            <MonthSwitcher label="Month" title={monthName(view.month)} onPrevious={() => go({ ...view, month: shiftMonth(view.month, -1) })} onNext={() => go({ ...view, month: shiftMonth(view.month, 1) })} />
            <Button variant="light" leftSection={<FileDown size={16} />} aria-label={statementLabel} loading={exporting}
              disabled={!ledger || (!!view.company && !company) || (!!view.person && !person)} onClick={() => void exportPdf()}>Export PDF</Button>
            {person && (
              <Menu position="bottom-end" withinPortal>
                <Menu.Target>
                  <Button variant="filled" rightSection={<ChevronDown size={16} />} loading={sending}>Employee copy</Button>
                </Menu.Target>
                <Menu.Dropdown>
                  <Menu.Label>For {person.name}, without customer names</Menu.Label>
                  <Menu.Item leftSection={<FileDown size={16} />} onClick={() => void downloadEmployeeCopy()}>Download PDF</Menu.Item>
                  <Menu.Item leftSection={<Mail size={16} />} onClick={() => setConfirmSend(true)}>Email to {person.name.split(' ')[0]}</Menu.Item>
                </Menu.Dropdown>
              </Menu>
            )}
          </Group>
        </Group>
        <Text size="xs" c="dimmed">Completed work orders only · income at the agreed branch price · pay = scheduled hours × the profile pay rate, or the special pay agreed with the employee · amounts excl. VAT unless marked · key request fees and invoice discounts not included yet</Text>
      </Stack>

      {loading && !ledger ? <Loader aria-label="Loading the finance ledger" /> : failed ? (
        <LoadError title="The ledger could not be loaded." onRetry={() => void load()} />
      ) : ledger && scope ? (
        <>
          <SimpleGrid cols={{ base: 1, xs: 2, md: 4 }} spacing="md">
            {scope.income !== null
              ? <Stat label="Income" value={money(scope.income)} note={`excl. VAT · ${scope.count} completed visits`} />
              : <Stat label="Work orders worked" value={String(scope.count)} note={`${hours(scope.hours)} scheduled`} />}
            <Stat label="Pay to employees" value={money(scope.pay)} note={`${hours(scope.hours)} scheduled · excl. VAT${scope.special ? ` · incl. ${money(scope.special)} special pay` : ''}`} />
            <Stat label={`To pay incl. ${ledger.payVatRatePercent}% VAT`} value={money(scope.pay + scope.vat + scope.reimbursements)}
              note={`VAT ${money(scope.vat)}${scope.reimbursements ? ` · incl. ${money(scope.reimbursements)} reimbursements` : ''}`} />
            {scope.income !== null
              ? <Stat label={scope.income - scope.pay < 0 ? 'Loss' : 'Profit'} value={signed(scope.income - scope.pay)} note={`${margin(scope.income - scope.pay, scope.income)} margin · income − pay`} strong={scope.income - scope.pay < 0 ? 'loss' : 'profit'} />
              : <Stat label="Pay rate on profile" value={person?.currentRate != null ? `${money(person.currentRate)}/h` : 'Not set'} note="Paid on scheduled hours" strong="profit" />}
          </SimpleGrid>

          {!person && !company && (
            <SimpleGrid cols={{ base: 1, xs: 2, md: 4 }} spacing="md">
              <Stat label="Expenses" value={money(ledger.expensesNet ?? 0)} note={`excl. VAT · ${(ledger.expenses ?? []).length} approved company expenses paid this month`} />
              <Stat label={(ledger.profitAfterExpensesNet ?? 0) < 0 ? 'Loss after expenses' : 'Profit after expenses'} value={signed(ledger.profitAfterExpensesNet ?? ledger.profitNet)}
                note="income − pay − expenses" strong={(ledger.profitAfterExpensesNet ?? 0) < 0 ? 'loss' : 'profit'} />
            </SimpleGrid>
          )}
          {scope.missing > 0 && (
            <Alert color="red" icon={<TriangleAlert size={18} />} title="Pay rate missing" styles={{ title: { color: '#7a1d14' } }}>
              {scope.missing} {scope.missing === 1 ? 'work order has' : 'work orders have'} no pay rate, so pay and profit are incomplete. Set the rate on the employee&apos;s profile.
            </Alert>
          )}
          {!person && !company && ledger.warnings.filter(w => w.kind !== 'missing-rate').map((w, index) => (
            <Alert key={index} color="yellow" icon={<TriangleAlert size={18} />} styles={{ message: { color: 'var(--brand-navy)' } }}>{w.message}</Alert>
          ))}

          {person ? <PersonView person={person} onBranch={toCompany} dateText={dateText} timeText={timeText} />
            : company ? <CompanyView company={company} branch={branch} onPerson={toPerson} onAll={() => toCompany(company.companyId)} dateText={dateText} timeText={timeText} />
            : <Overview ledger={ledger} onCompany={toCompany} onPerson={toPerson} />}
        </>
      ) : null}
    </Stack>
  );
}

function Overview({ ledger, onCompany, onPerson }: { ledger: FinanceLedger; onCompany: (id: string, branchId?: string) => void; onPerson: (id: string) => void }) {
  const expenses = ledger.expenses ?? [];
  if (ledger.companies.length === 0 && ledger.people.length === 0 && expenses.length === 0) return <Text>No completed work in this month.</Text>;
  return (
    <>
      <Stack gap="xs">
        <Title order={3} component="h2">Profit and loss by customer and branch</Title>
        <Table.ScrollContainer minWidth={720}>
          <Table className="admin-card-table" highlightOnHover withTableBorder aria-label="Profit and loss by customer and branch">
            <Table.Thead><Table.Tr><Table.Th>Customer / branch</Table.Th><Table.Th ta="right">Visits</Table.Th><Table.Th ta="right">Income</Table.Th><Table.Th ta="right">Pay</Table.Th><Table.Th ta="right">Profit</Table.Th><Table.Th ta="right">Margin</Table.Th></Table.Tr></Table.Thead>
            <Table.Tbody>
              {ledger.companies.map(c => (
                <Fragment key={c.companyId}>
                  <Table.Tr className="fin-company-row">
                    <Table.Td><LinkButton onClick={() => onCompany(c.companyId)}>{c.name}</LinkButton></Table.Td>
                    <Table.Td ta="right" className="fin-num">{c.branches.reduce((t, b) => t + b.completedVisits, 0)}</Table.Td>
                    <Table.Td ta="right" className="fin-num">{money(c.incomeNet)}</Table.Td>
                    <Table.Td ta="right" className="fin-num">{money(c.payNet)}</Table.Td>
                    <Table.Td ta="right" className="fin-num"><Profit value={c.profitNet} /></Table.Td>
                    <Table.Td ta="right" className="fin-num">{margin(c.profitNet, c.incomeNet)}</Table.Td>
                  </Table.Tr>
                  {c.branches.map(b => (
                    <Table.Tr key={b.branchId}>
                      <Table.Td className="fin-indent">
                        <Group gap={6} wrap="wrap"><LinkButton onClick={() => onCompany(c.companyId, b.branchId)}>{b.name}</LinkButton>{b.profitNet < 0 && <Badge variant="light" size="sm" className="fin-loss-badge">Loss</Badge>}</Group>
                      </Table.Td>
                      <Table.Td ta="right" className="fin-num">{b.completedVisits}</Table.Td>
                      <Table.Td ta="right" className="fin-num">{money(b.incomeNet)}</Table.Td>
                      <Table.Td ta="right" className="fin-num">{money(b.payNet)}</Table.Td>
                      <Table.Td ta="right" className="fin-num"><Profit value={b.profitNet} /></Table.Td>
                      <Table.Td ta="right" className="fin-num">{margin(b.profitNet, b.incomeNet)}</Table.Td>
                    </Table.Tr>
                  ))}
                </Fragment>
              ))}
              <Table.Tr className="fin-total-row">
                <Table.Td>All customers</Table.Td><Table.Td ta="right" className="fin-num">{ledger.companies.reduce((t, c) => t + c.branches.reduce((s, b) => s + b.completedVisits, 0), 0)}</Table.Td>
                <Table.Td ta="right" className="fin-num">{money(ledger.incomeNet)}</Table.Td><Table.Td ta="right" className="fin-num">{money(ledger.payNet)}</Table.Td>
                <Table.Td ta="right" className="fin-num"><Profit value={ledger.profitNet} /></Table.Td><Table.Td ta="right" className="fin-num">{margin(ledger.profitNet, ledger.incomeNet)}</Table.Td>
              </Table.Tr>
            </Table.Tbody>
          </Table>
        </Table.ScrollContainer>
      </Stack>

      {expenses.length > 0 && (
        <Stack gap="xs">
          <Group justify="space-between" align="flex-end"><Title order={3} component="h2">Expenses</Title>
            <Anchor href={`/admin/expenses/`} size="sm">All expenses</Anchor></Group>
          <Table.ScrollContainer minWidth={640}>
            <Table className="admin-card-table" highlightOnHover withTableBorder aria-label="Expenses paid this month">
              <Table.Thead><Table.Tr><Table.Th>Paid on</Table.Th><Table.Th>What</Table.Th><Table.Th>Paid by</Table.Th><Table.Th ta="right">Net</Table.Th><Table.Th ta="right">VAT</Table.Th><Table.Th ta="right">Amount</Table.Th></Table.Tr></Table.Thead>
              <Table.Tbody>
                {expenses.map(e => (
                  <Table.Tr key={e.id}>
                    <Table.Td>{new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' }).format(new Date(`${e.paidOn}T00:00:00Z`))}</Table.Td>
                    <Table.Td>{e.description}</Table.Td>
                    <Table.Td>{e.reimbursable ? `${e.employeeName} (${e.status === 'Reimbursed' ? 'reimbursed' : 'to reimburse'})` : 'Customer'}</Table.Td>
                    <Table.Td ta="right" className="fin-num">{money(e.netAmount)}</Table.Td>
                    <Table.Td ta="right" className="fin-num">{money(e.vatAmount)}</Table.Td>
                    <Table.Td ta="right" className="fin-num">{money(e.amountGross)}</Table.Td>
                  </Table.Tr>
                ))}
                <Table.Tr className="fin-total-row">
                  <Table.Td colSpan={3}>All expenses</Table.Td><Table.Td ta="right" className="fin-num">{money(ledger.expensesNet ?? 0)}</Table.Td>
                  <Table.Td ta="right" className="fin-num">{money(expenses.reduce((t, e) => t + e.vatAmount, 0))}</Table.Td>
                  <Table.Td ta="right" className="fin-num">{money(expenses.reduce((t, e) => t + e.amountGross, 0))}</Table.Td>
                </Table.Tr>
              </Table.Tbody>
            </Table>
          </Table.ScrollContainer>
        </Stack>
      )}
      <Stack gap="xs">
        <Title order={3} component="h2">Pay by person</Title>
        <Table.ScrollContainer minWidth={760}>
          <Table className="admin-card-table" highlightOnHover withTableBorder aria-label="Pay by person">
            <Table.Thead><Table.Tr><Table.Th>Person</Table.Th><Table.Th ta="right">Work orders</Table.Th><Table.Th ta="right">Hours</Table.Th><Table.Th ta="right">Rate</Table.Th><Table.Th ta="right">Net pay</Table.Th><Table.Th ta="right">VAT</Table.Th><Table.Th ta="right">To pay</Table.Th></Table.Tr></Table.Thead>
            <Table.Tbody>
              {ledger.people.map(p => (
                <Table.Tr key={p.employeeId}>
                  <Table.Td>
                    <LinkButton onClick={() => onPerson(p.employeeId)}>{p.name}</LinkButton>
                    <Text size="xs" c="dimmed">{[...new Set(p.lines.map(l => l.branchName))].join(', ')}{p.reimbursementsGross ? `${p.lines.length ? ' · ' : ''}incl. ${money(p.reimbursementsGross)} reimbursements` : ''}</Text>
                  </Table.Td>
                  <Table.Td ta="right" className="fin-num">{p.shifts}</Table.Td>
                  <Table.Td ta="right" className="fin-num">{hours(p.hours)}</Table.Td>
                  <Table.Td ta="right" className="fin-num">{p.currentRate != null ? `${money(p.currentRate)}/h` : <Text component="span" fw={700} className="fin-loss">Not set</Text>}</Table.Td>
                  <Table.Td ta="right" className="fin-num">{p.shifts > 0 && p.missingRates === p.shifts ? 'No rate' : money(p.payNet)}</Table.Td>
                  <Table.Td ta="right" className="fin-num">{p.shifts > 0 && p.missingRates === p.shifts ? '—' : money(p.payVat)}</Table.Td>
                  <Table.Td ta="right" className="fin-num" fw={700}>{p.shifts > 0 && p.missingRates === p.shifts ? 'No rate' : money(p.toPay)}</Table.Td>
                </Table.Tr>
              ))}
              <Table.Tr className="fin-total-row">
                <Table.Td>All people</Table.Td><Table.Td ta="right" className="fin-num">{ledger.people.reduce((t, p) => t + p.shifts, 0)}</Table.Td>
                <Table.Td ta="right" className="fin-num">{hours(ledger.people.reduce((t, p) => t + p.hours, 0))}</Table.Td><Table.Td />
                <Table.Td ta="right" className="fin-num">{money(ledger.payNet)}</Table.Td><Table.Td ta="right" className="fin-num">{money(ledger.payVat)}</Table.Td>
                <Table.Td ta="right" className="fin-num">{money(ledger.toPay)}</Table.Td>
              </Table.Tr>
            </Table.Tbody>
          </Table>
        </Table.ScrollContainer>
      </Stack>
    </>
  );
}

type TextFns = { dateText: (iso: string) => string; timeText: (start: string, end: string) => string };

function CompanyView({ company, branch, onPerson, onAll, dateText, timeText }: { company: LedgerCompany; branch: LedgerBranch | null; onPerson: (id: string) => void; onAll: () => void } & TextFns) {
  const shown = branch ? [branch] : company.branches;
  return (
    <>
      {branch && <Group gap="xs"><Text size="sm">Showing one location of {company.name}.</Text><LinkButton onClick={onAll}>Show all {company.branches.length} locations</LinkButton></Group>}
      {shown.map(b => {
        const people = new Map<string, string>();
        b.visits.forEach(v => v.workers.forEach(w => people.set(w.employeeId, w.name)));
        const done = b.visits.filter(v => v.completed || v.workers.length > 0);
        return (
          <Paper key={b.branchId} withBorder radius="md" p="md" component="section" aria-label={b.name}>
            <Group justify="space-between" align="flex-start" wrap="wrap" gap="sm" mb="sm">
              <Stack gap={4}>
                <Title order={3} component="h2">{b.name}</Title>
                <Text size="sm" c="dimmed">{b.incomeLines.map(l => l.description).filter(Boolean).join(' · ') || 'No income line'}{b.openVisits > 0 ? ` · ${b.openVisits} still scheduled or not completed` : ''}</Text>
                {people.size > 0 && <Group gap={6} wrap="wrap"><Text size="sm" c="dimmed">Cleaned by</Text>
                  {[...people].map(([id, name]) => <Button key={id} size="compact-sm" variant="light" onClick={() => onPerson(id)}>{name}</Button>)}</Group>}
              </Stack>
              <Group gap="lg" className="fin-num">
                <Stack gap={0} align="flex-end"><Text size="xs" c="dimmed">Income</Text><Text fw={700}>{money(b.incomeNet)}</Text></Stack>
                <Stack gap={0} align="flex-end"><Text size="xs" c="dimmed">Pay</Text><Text fw={700}>{money(b.payNet)}</Text></Stack>
                <Stack gap={0} align="flex-end"><Text size="xs" c="dimmed">{b.profitNet < 0 ? 'Loss' : 'Profit'}</Text><Profit value={b.profitNet} /></Stack>
              </Group>
            </Group>
            <Table.ScrollContainer minWidth={760}>
              <Table className="admin-card-table" highlightOnHover withTableBorder aria-label={`Work orders at ${b.name}`}>
                <Table.Thead><Table.Tr><Table.Th>Date</Table.Th><Table.Th>Scheduled</Table.Th><Table.Th ta="right">Hours</Table.Th><Table.Th>Employee</Table.Th><Table.Th ta="right">Income</Table.Th><Table.Th ta="right">Pay</Table.Th><Table.Th ta="right">Profit</Table.Th></Table.Tr></Table.Thead>
                <Table.Tbody>
                  {done.length === 0 && <Table.Tr><Table.Td colSpan={7}><Text size="sm" c="dimmed">No completed work orders this month.</Text></Table.Td></Table.Tr>}
                  {done.map(v => {
                    const pay = v.workers.reduce((t, w) => t + (w.payNet ?? 0), 0);
                    const missing = v.workers.some(w => w.payNet === null);
                    return (
                      <Table.Tr key={`${v.shiftId}-${v.startUtc}`}>
                        <Table.Td fw={600}>{dateText(v.startUtc)}</Table.Td>
                        <Table.Td c="dimmed">{timeText(v.startUtc, v.endUtc)}</Table.Td>
                        <Table.Td ta="right" className="fin-num">{hours(v.scheduledHours)}</Table.Td>
                        <Table.Td>{v.workers.length === 0 ? <Text size="sm" c="dimmed">No checklist submitted</Text> : v.workers.map((w, i) => (
                          <span key={w.employeeId}>{i > 0 && ', '}<LinkButton onClick={() => onPerson(w.employeeId)}>{w.name}</LinkButton>{v.workers.length > 1 && <Text component="span" size="xs" c="dimmed"> ({hours(w.paidHours)})</Text>}{w.specialPay && <> <SpecialPayTag scope={w.specialPay} reason={w.specialPayReason} /></>}</span>))}</Table.Td>
                        <Table.Td ta="right" className="fin-num">{v.inMonthlyFee ? <Text component="span" size="sm" c="dimmed">In monthly fee</Text> : v.incomeNet != null ? money(v.incomeNet) : '—'}</Table.Td>
                        <Table.Td ta="right" className="fin-num">{missing ? <Text component="span" fw={700} className="fin-loss">No rate</Text> : money(pay)}</Table.Td>
                        <Table.Td ta="right" className="fin-num">{v.incomeNet != null && !v.inMonthlyFee ? <Profit value={v.incomeNet - pay} /> : <Text component="span" c="dimmed">—</Text>}</Table.Td>
                      </Table.Tr>
                    );
                  })}
                  <Table.Tr className="fin-total-row">
                    <Table.Td colSpan={2}>{b.name} total</Table.Td><Table.Td ta="right" className="fin-num">{hours(done.reduce((t, v) => t + v.scheduledHours, 0))}</Table.Td>
                    <Table.Td>{b.completedVisits} completed</Table.Td><Table.Td ta="right" className="fin-num">{money(b.incomeNet)}</Table.Td>
                    <Table.Td ta="right" className="fin-num">{money(b.payNet)}</Table.Td><Table.Td ta="right" className="fin-num"><Profit value={b.profitNet} /></Table.Td>
                  </Table.Tr>
                </Table.Tbody>
              </Table>
            </Table.ScrollContainer>
          </Paper>
        );
      })}
    </>
  );
}

function PersonView({ person, onBranch, dateText, timeText }: { person: LedgerPerson; onBranch: (companyId: string, branchId: string) => void } & TextFns) {
  const places = new Map<string, { companyId: string; companyName: string; branchName: string; shifts: number; hours: number; pay: number; missing: boolean }>();
  person.lines.forEach(l => {
    const place = places.get(l.branchId) ?? { companyId: l.companyId, companyName: l.companyName, branchName: l.branchName, shifts: 0, hours: 0, pay: 0, missing: false };
    place.shifts++; place.hours += l.paidHours; place.pay += l.payNet ?? 0; place.missing ||= l.payNet === null;
    places.set(l.branchId, place);
  });
  return (
    <>
      <Stack gap="xs">
        <Title order={3} component="h2">Where {person.name.split(' ')[0]} worked</Title>
        <SimpleGrid cols={{ base: 1, xs: 2, md: 3 }} spacing="sm">
          {[...places].map(([branchId, place]) => (
            <UnstyledButton key={branchId} className="fin-place" onClick={() => onBranch(place.companyId, branchId)}>
              <Text size="xs" c="dimmed">{place.companyName}</Text>
              <Text fw={700} className="fin-place-name">{place.branchName}</Text>
              <Text size="sm" c="dimmed">{place.shifts} shifts · {hours(place.hours)} · pay {place.missing ? 'not set' : money(place.pay)}</Text>
            </UnstyledButton>
          ))}
        </SimpleGrid>
      </Stack>
      <Stack gap="xs">
        <Title order={3} component="h2">Work orders</Title>
        <Table.ScrollContainer minWidth={800}>
          <Table className="admin-card-table" highlightOnHover withTableBorder aria-label={`Work orders by ${person.name}`}>
            <Table.Thead><Table.Tr><Table.Th>Date</Table.Th><Table.Th>Customer › branch</Table.Th><Table.Th>Scheduled</Table.Th><Table.Th ta="right">Paid hours</Table.Th><Table.Th ta="right">Pay worked out</Table.Th><Table.Th ta="right">Net</Table.Th><Table.Th ta="right">VAT</Table.Th><Table.Th ta="right">To pay</Table.Th></Table.Tr></Table.Thead>
            <Table.Tbody>
              {person.lines.map(l => (
                <Table.Tr key={`${l.shiftId}-${l.startUtc}`}>
                  <Table.Td fw={600}>{dateText(l.startUtc)}</Table.Td>
                  <Table.Td><Text component="span" size="sm" c="dimmed">{l.companyName} › </Text><LinkButton onClick={() => onBranch(l.companyId, l.branchId)}>{l.branchName}</LinkButton></Table.Td>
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
              {!!person.reimbursementsGross && (
                <Table.Tr>
                  <Table.Td colSpan={7}>Reimbursements: company expenses {person.name.split(' ')[0]} paid this month</Table.Td>
                  <Table.Td ta="right" className="fin-num">{money(person.reimbursementsGross)}</Table.Td>
                </Table.Tr>
              )}
              <Table.Tr className="fin-total-row">
                <Table.Td colSpan={3}>{person.shifts} shifts</Table.Td><Table.Td ta="right" className="fin-num">{hours(person.hours)}</Table.Td><Table.Td />
                <Table.Td ta="right" className="fin-num">{money(person.payNet)}</Table.Td><Table.Td ta="right" className="fin-num">{money(person.payVat)}</Table.Td>
                <Table.Td ta="right" className="fin-num">{money(person.toPay)}</Table.Td>
              </Table.Tr>
            </Table.Tbody>
          </Table>
        </Table.ScrollContainer>
      </Stack>
    </>
  );
}

/** Marks pay set by a special pay agreement; its reason is the tooltip and the accessible name. */
function SpecialPayTag({ scope, reason }: { scope: 'WorkOrder' | 'Visit'; reason?: string | null }) {
  const label = scope === 'Visit' ? 'Special pay · this visit' : 'Special pay · work order';
  return (
    <Tooltip label={reason || label} withArrow multiline maw={280} events={{ hover: true, focus: true, touch: true }}>
      <Badge variant="light" color="yellow.9" size="sm" tabIndex={0} aria-label={reason ? `${label}: ${reason}` : label} style={{ textTransform: 'none', cursor: 'help' }}>{label}</Badge>
    </Tooltip>
  );
}
