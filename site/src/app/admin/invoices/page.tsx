'use client';

import { showError } from '@/lib/toast';
import { Fragment, useEffect, useMemo, useRef, useState } from 'react';
import { Badge, Button, Checkbox, Group, Modal, MultiSelect, NumberInput, Select, Stack, Table, Text, TextInput, Title } from '@mantine/core';
import { adminCompanies, adminShifts, adminTenant, type Company, type Shift } from '@/lib/adminApi';
import { invoiceBillingApi, InvoiceRequestError, type BillingAddress, type InvoiceIssuer, type MonthlyOverride, type ShiftInvoice, type ShiftInvoiceInput, type ManualInvoiceInput, type UnstartedVisit, type InvoiceExtraLine, type DiscountInput, type LineDiscountInput } from '@/lib/invoiceBillingApi';
import { DiscountEditor, DiscountTotals, LineDiscountCell, lineName } from './InvoiceDiscounts';
import { describeWorkOrderChoice, selectableWorkOrders } from './selectAllWorkOrders';
import ManualInvoiceRows, { newInvoiceRow, type EditableInvoiceRow } from './ManualInvoiceRows';
import { EmptyState } from '@/components/admin/EmptyState';
import { PageHeader } from '@/components/admin/PageHeader';
import { confirmAction } from '@/components/admin/ConfirmDialog';
import { RowMenu } from '@/components/admin/RowMenu';
import { FilterBar } from '@/components/admin/FilterBar';
import { ListPager, paginate } from '@/components/ListPager';

const unstartedKey = (visit: Pick<UnstartedVisit, 'shiftId' | 'startUtc'>) => `${visit.shiftId}|${visit.startUtc}`;
const emptyAddress: BillingAddress = { street: '', postalCode: '', city: '', country: 'FI' };
const ADDRESS_LABELS: Record<keyof BillingAddress, string> = { street: 'street address', postalCode: 'postal code', city: 'city', country: 'country' };
const money = (value: number) => new Intl.NumberFormat('en', { style: 'currency', currency: 'EUR' }).format(value);
// Completion month is chosen from fixed YYYY-MM values, so the billing period can never be partial or free text.
// The list runs from the current month back to the company's earliest shift start (at least 36 months),
// so backlogged visits stay invoiceable. It is built at render time so the window never goes stale.
const monthLabel = new Intl.DateTimeFormat('en', { month: 'long', year: 'numeric', timeZone: 'UTC' });
const MIN_MONTH_OPTIONS = 36;
function completionMonthOptions(now: Date, earliest?: string | null) {
  const year = now.getUTCFullYear(), month = now.getUTCMonth();
  const match = earliest ? /^(\d{4})-(\d{2})/.exec(earliest) : null;
  const span = match ? (year - Number(match[1])) * 12 + month - (Number(match[2]) - 1) + 1 : 0;
  return Array.from({ length: Math.max(MIN_MONTH_OPTIONS, span) }, (_, index) => {
    const date = new Date(Date.UTC(year, month - index, 1));
    return { value: date.toISOString().slice(0, 7), label: monthLabel.format(date) };
  });
}

export default function InvoicesPage() {
  // Visit times are shown in the tenant's time zone, the same zone invoices are dated in.
  const [billingZone, setBillingZone] = useState('Europe/Helsinki');
  useEffect(() => { void adminTenant.get().then(profile => {
    const zone = profile?.timeZoneId?.trim();
    if (!zone) return;
    try { new Intl.DateTimeFormat('en-GB', { timeZone: zone }); setBillingZone(zone); } catch { /* an invalid stored zone keeps the default */ }
  }).catch(() => {}); }, []);
  const formatVisitTime = (iso: string) => new Intl.DateTimeFormat('en-GB', { dateStyle: 'medium', timeStyle: 'short', timeZone: billingZone }).format(new Date(iso));
  const [companies, setCompanies] = useState<Company[]>([]); const [shifts, setShifts] = useState<Shift[]>([]);
  const [invoices, setInvoices] = useState<ShiftInvoice[]>([]); const [issuer, setIssuer] = useState<InvoiceIssuer | null>(null); const [savedIssuer, setSavedIssuer] = useState<InvoiceIssuer | null>(null);
  const [savedVat, setSavedVat] = useState(0);
  const [companyId, setCompanyId] = useState<string | null>(null); const [shiftIds, setShiftIds] = useState<string[]>([]);
  const [partnerMonth, setPartnerMonth] = useState(false); const [month, setMonth] = useState('');
  const [manual, setManual] = useState(false);
  // "Select all" keeps every invoiceable work order of the customer selected, also when the customer or dates change.
  const [allWorkOrders, setAllWorkOrders] = useState(false);
  const [rows, setRows] = useState<EditableInvoiceRow[]>([{ id: 'initial', description: '', quantity: 1, unitPriceNet: '' }]);
  // A line being added to a shift invoice in the preview.
  const [extra, setExtra] = useState<{ description: string; quantity: number | string; unitPriceNet: number | string }>({ description: '', quantity: 1, unitPriceNet: '' });
  const [issuing, setIssuing] = useState(false); const [uncertain, setUncertain] = useState(false);
  const [from, setFrom] = useState(''); const [to, setTo] = useState(''); const [language, setLanguage] = useState('en');
  const [address, setAddress] = useState<BillingAddress>(emptyAddress); const [monthlyOverrides, setMonthlyOverrides] = useState<MonthlyOverride[]>([]);
  const [overrideShift, setOverrideShift] = useState<string | null>(null); const [overrideMonth, setOverrideMonth] = useState(''); const [overrideAmount, setOverrideAmount] = useState<number | string>(0); const [overrideReason, setOverrideReason] = useState('');
  const [preview, setPreview] = useState<ShiftInvoice | null>(null); const [previewInput, setPreviewInput] = useState<ShiftInvoiceInput | ManualInvoiceInput | null>(null);
  const [error, setError] = useState(''); const [status, setStatus] = useState(''); const [busy, setBusy] = useState(false); const [showIssuer, setShowIssuer] = useState(false); const [createOpen, setCreateOpen] = useState(false);
  const [invoiceQuery, setInvoiceQuery] = useState(''); const [invoiceStatus, setInvoiceStatus] = useState('all'); const [invoicePage, setInvoicePage] = useState(1);
  const shownInvoices = useMemo(() => {
    const query = invoiceQuery.trim().toLowerCase();
    return invoices.filter(invoice => (invoiceStatus === 'all' || invoice.status === invoiceStatus)
      && (!query || invoice.invoiceNumber.toLowerCase().includes(query) || invoice.customer.name.toLowerCase().includes(query)));
  }, [invoices, invoiceQuery, invoiceStatus]);
  const invoicePaging = paginate(shownInvoices, invoicePage);
  const [loadAttempt, setLoadAttempt] = useState(0); const [loadFailed, setLoadFailed] = useState(false);
  const version = useRef(0); const pending = useRef(false);
  // The line whose discount is being edited in the preview, by its line key.
  const [discountLine, setDiscountLine] = useState<string | null>(null); const [discountNotice, setDiscountNotice] = useState('');
  const invalidate = () => { version.current++; setPreview(null); setPreviewInput(null); setStatus(''); setDiscountLine(null); setDiscountNotice(''); };
  const selectMonth = (value: string | null) => {
    invalidate();
    if (!value) { setMonth(''); setFrom(''); setTo(''); return; }
    const [year, number] = value.split('-').map(Number);
    setMonth(value); setFrom(`${value}-01`);
    setTo(`${value}-${String(new Date(Date.UTC(year, number, 0)).getUTCDate()).padStart(2, '0')}`);
  };
  const monthOptions = useMemo(() => {
    const starts = shifts.filter(shift => shift.companyId === companyId && shift.validFrom).map(shift => shift.validFrom as string).sort();
    return completionMonthOptions(new Date(), starts[0]);
  }, [shifts, companyId]);
  const workOrderChoice = useMemo(() => companyId ? selectableWorkOrders(shifts.filter(shift => shift.companyId === companyId), invoices, from, to) : null,
    [shifts, invoices, companyId, from, to]);
  useEffect(() => {
    if (!allWorkOrders || manual || partnerMonth || !workOrderChoice) return;
    const ids = workOrderChoice.ids;
    if (ids.length === shiftIds.length && ids.every(id => shiftIds.includes(id))) return;
    invalidate(); setShiftIds(ids); setMonthlyOverrides(current => current.filter(item => ids.includes(item.shiftId)));
  }, [allWorkOrders, manual, partnerMonth, workOrderChoice]); // eslint-disable-line react-hooks/exhaustive-deps
  const loadInvoices = () => invoiceBillingApi.list().then(setInvoices);
  useEffect(() => {
    let active = true; setLoadFailed(false); setError('');
    Promise.all([adminCompanies.listAll(), adminShifts.list(undefined, undefined, true), invoiceBillingApi.issuer(), invoiceBillingApi.list()])
      .then(([companyList, shiftList, value, records]) => { if (!active) return; if (!companyList || !shiftList) throw new Error('Could not load customers or work orders. Refresh to retry.'); setCompanies(companyList); setShifts(shiftList); setIssuer(value); setSavedIssuer(value); setSavedVat(value.defaultVatRatePercent); setInvoices(records); })
      .catch(failure => { if (active) { setError(failure.message); setLoadFailed(true); showError(failure.message, 'Invoices not loaded'); } });
    return () => { active = false; version.current++; };
  }, [loadAttempt]);
  const run = async (action: () => Promise<void>, failureTitle = 'Invoice action not completed') => {
    if (pending.current) return; pending.current = true; setBusy(true); setError(''); setStatus('');
    try { await action(); } catch (failure) {
      const message = failure instanceof Error ? failure.message : 'Request failed. Please retry.';
      setError(message); showError(message, failureTitle);
    }
    finally { pending.current = false; setBusy(false); }
  };
  const buildPreview = () => run(async () => {
    if (manual) {
      if (!companyId || !address.street.trim() || !address.postalCode.trim() || !address.city.trim() || !address.country.trim()) throw new Error('Select a customer and enter the full billing address.');
      if (rows.some(row => !row.description.trim() || row.quantity === '' || Number(row.quantity) <= 0 || row.unitPriceNet === '')) throw new Error('Enter a description, positive quantity and net unit price for every row.');
      const input: ManualInvoiceInput = { companyId, submissionId: crypto.randomUUID(), billingAddress: { ...address }, language,
        lines: rows.map(row => ({ description: row.description.trim(), quantity: Number(row.quantity), unitPriceNet: Number(row.unitPriceNet) })) };
      const attempt = ++version.current; setPreview(null); setPreviewInput(null);
      const result = await invoiceBillingApi.previewManual(input); if (attempt !== version.current) return;
      setPreview(result); setPreviewInput(input); setCreateOpen(false); return;
    }
    if (!companyId || (!partnerMonth && !shiftIds.length) || !from || !to || from > to || !address.street.trim() || !address.postalCode.trim() || !address.city.trim() || !address.country.trim()) throw new Error('Select a customer, work orders or a partner month, and the full billing address.');
    const input = { companyId, shiftIds: partnerMonth ? [] : [...shiftIds], from, to, billingAddress: { ...address }, language, monthlyOverrides: partnerMonth ? [] : [...monthlyOverrides], ...(partnerMonth ? { partnerMonth: true } : {}) };
    const attempt = ++version.current; setPreview(null); setPreviewInput(null);
    const result = await invoiceBillingApi.preview(input); if (attempt !== version.current) return;
    setPreview(result); setPreviewInput(input); setCreateOpen(false);
  });
  // Ticking a visit re-runs the preview with every choice, so the preview token always matches the list on screen.
  const chooseUnstarted = (visit: UnstartedVisit, include: boolean) => run(async () => {
    if (!previewInput || 'lines' in previewInput || !preview?.unstartedVisits) throw new Error('Preview the invoice before choosing visits.');
    const key = unstartedKey(visit);
    const unstartedDecisions = preview.unstartedVisits.map(item => ({ shiftId: item.shiftId, startUtc: item.startUtc, include: unstartedKey(item) === key ? include : item.included }));
    const input: ShiftInvoiceInput = { ...(previewInput as ShiftInvoiceInput), unstartedDecisions };
    const attempt = ++version.current;
    const result = await invoiceBillingApi.preview(input); if (attempt !== version.current) return;
    setPreview(result); setPreviewInput(input);
  });
  // Adding or removing a line re-runs the preview with every line, so the token always matches what is shown.
  const changeExtras = (extraLines: InvoiceExtraLine[]) => run(async () => {
    if (!previewInput || 'lines' in previewInput) throw new Error('Preview the invoice before adding lines.');
    const input: ShiftInvoiceInput = { ...(previewInput as ShiftInvoiceInput), extraLines };
    const attempt = ++version.current;
    const result = await invoiceBillingApi.preview(input); if (attempt !== version.current) return;
    setPreview(result); setPreviewInput(input); setExtra({ description: '', quantity: 1, unitPriceNet: '' });
  });
  const extraLines = previewInput && !('lines' in previewInput) ? (previewInput as ShiftInvoiceInput).extraLines ?? [] : [];
  // Removing an additional line renumbers the ones after it, so their discounts follow them to their new keys.
  const removeExtra = (index: number) => run(async () => {
    if (!previewInput || 'lines' in previewInput) throw new Error('Preview the invoice before removing lines.');
    const current = previewInput as ShiftInvoiceInput;
    const lineDiscounts = (current.lineDiscounts ?? []).flatMap(discount => {
      const match = /^extra:(\d+)$/.exec(discount.lineKey);
      if (!match) return [discount];
      const at = Number(match[1]);
      return at === index ? [] : [{ ...discount, lineKey: at > index ? `extra:${at - 1}` : discount.lineKey }];
    });
    const input: ShiftInvoiceInput = { ...current, extraLines: extraLines.filter((_, at) => at !== index), lineDiscounts };
    const attempt = ++version.current;
    const result = await invoiceBillingApi.preview(input); if (attempt !== version.current) return;
    setPreview(result); setPreviewInput(input); setDiscountLine(null);
  });
  // Every discount change re-runs the preview with all discounts, so the token always matches what is shown.
  const changeDiscounts = (next: ShiftInvoiceInput | ManualInvoiceInput) => run(async () => {
    const isManual = 'lines' in next;
    const attempt = ++version.current;
    const result = isManual ? await invoiceBillingApi.previewManual(next as ManualInvoiceInput) : await invoiceBillingApi.preview(next as ShiftInvoiceInput);
    if (attempt !== version.current) return;
    setPreview(result); setPreviewInput(next); setDiscountLine(null); setDiscountNotice('');
  }, 'Discount not applied');
  const lineDiscountOf = (lineKey: string): DiscountInput | null => {
    if (!previewInput || !preview) return null;
    if ('lines' in previewInput) return previewInput.lines[preview.lines.findIndex(line => line.lineKey === lineKey)]?.discount ?? null;
    const found = (previewInput as ShiftInvoiceInput).lineDiscounts?.find(discount => discount.lineKey === lineKey);
    return found ? { type: found.type, value: found.value, ...(found.label ? { label: found.label } : {}) } : null;
  };
  const setLineDiscount = (lineKey: string, discount: DiscountInput | null) => {
    if (!previewInput || !preview) return;
    if ('lines' in previewInput) {
      const index = preview.lines.findIndex(line => line.lineKey === lineKey);
      void changeDiscounts({ ...previewInput, lines: previewInput.lines.map((line, at) => at === index ? { ...line, discount } : line) });
      return;
    }
    const current = previewInput as ShiftInvoiceInput;
    const others = (current.lineDiscounts ?? []).filter(item => item.lineKey !== lineKey);
    void changeDiscounts({ ...current, lineDiscounts: discount ? [...others, { lineKey, ...discount } as LineDiscountInput] : others });
  };
  const invoiceDiscount = previewInput?.invoiceDiscount ?? null;
  const setInvoiceDiscount = (discount: DiscountInput | null) => { if (previewInput) void changeDiscounts({ ...previewInput, invoiceDiscount: discount }); };
  const editingLine = discountLine ? preview?.lines.find(line => line.lineKey === discountLine) : undefined;
  const addExtra = () => {
    if (!extra.description.trim() || extra.quantity === '' || Number(extra.quantity) <= 0 || extra.unitPriceNet === '' || Number(extra.unitPriceNet) < 0) {
      setError('Enter a description, a positive quantity and a price before VAT for the line.'); return;
    }
    void changeExtras([...extraLines, { description: extra.description.trim(), quantity: Number(extra.quantity), unitPriceNet: Number(extra.unitPriceNet) }]);
  };
  // A line discount whose line left the preview (for example after unticking its visits) is dropped by the server.
  // It is removed from the input too, so issuing sends only discounts that are on the invoice.
  useEffect(() => {
    const dropped = preview?.droppedDiscountKeys ?? [];
    if (!dropped.length || !previewInput || 'lines' in previewInput) return;
    const current = previewInput as ShiftInvoiceInput;
    setPreviewInput({ ...current, lineDiscounts: (current.lineDiscounts ?? []).filter(item => !dropped.includes(item.lineKey)) });
    setDiscountNotice(dropped.length === 1 ? 'A line discount was removed because its line is no longer on the invoice.' : `${dropped.length} line discounts were removed because their lines are no longer on the invoice.`);
  }, [preview]); // eslint-disable-line react-hooks/exhaustive-deps
  const issue = () => run(async () => {
    if (!preview?.previewToken || !previewInput) throw new Error('Preview the invoice before issuing it.');
    const isManual = 'lines' in previewInput; setIssuing(true);
    let result: ShiftInvoice;
    try {
      result = isManual ? await invoiceBillingApi.issueManual(previewInput as ManualInvoiceInput, preview.previewToken)
        : await invoiceBillingApi.issue(previewInput as ShiftInvoiceInput, preview.previewToken);
    } catch (failure) {
      if (isManual) {
        const unknown = !(failure instanceof InvoiceRequestError) || failure.status >= 500 || failure.status === 408;
        setUncertain(unknown || (uncertain && !(failure instanceof InvoiceRequestError && failure.status === 409)));
        if (!unknown && failure instanceof InvoiceRequestError && failure.status === 409) { invalidate(); setCreateOpen(true); }
      }
      throw failure;
    } finally { setIssuing(false); }
    setUncertain(false); invalidate();
    if (isManual) setRows([newInvoiceRow()]);
    setInvoices(current => [result, ...current.filter(value => value.id !== result.id)]);
    setStatus(`Invoice ${result.invoiceNumber} issued.`);
    // A failed history refresh must not invite a new issue after a confirmed write.
    try { await loadInvoices(); } catch { const message = 'Invoice issued, but history could not refresh. Reload the page to see the latest list.'; setError(message); showError(message, 'Invoice list not refreshed'); }
  });
  const patchAddress = (key: keyof BillingAddress, value: string) => { invalidate(); setAddressSource(''); setAddress(current => ({ ...current, [key]: value })); };
  // The billing address is copied from the company's latest invoice, so it is not typed again each month. An address
  // the user already typed is kept; choosing another company replaces only a copied one.
  const [addressSource, setAddressSource] = useState('');
  const prefillAddress = (value: string | null) => {
    const typed = !addressSource && [address.street, address.postalCode, address.city].some(part => part.trim());
    if (typed) return;
    const last = invoices.filter(invoice => invoice.companyId === value && invoice.billingAddress?.street?.trim())
      .sort((a, b) => b.issueDate.localeCompare(a.issueDate))[0];
    setAddress(last?.billingAddress ? { ...emptyAddress, ...last.billingAddress } : emptyAddress);
    setAddressSource(last?.invoiceNumber ?? '');
  };
  const patchIssuer = <K extends keyof InvoiceIssuer>(key: K, value: InvoiceIssuer[K]) => { invalidate(); setIssuer(current => current && ({ ...current, [key]: value })); };
  // Closing without saving drops the unsaved edits, so reopening shows and saves only the last saved details.
  const closeIssuer = () => { setIssuer(savedIssuer); setShowIssuer(false); };
  // The preview stays open while a request is in flight or an issue result is unconfirmed, so its retry path cannot be dismissed.
  const previewLocked = busy || issuing || uncertain;
  // While a dialog is open, its feedback is shown inside it so the overlay cannot hide a failure.
  const dialogOpen = createOpen || Boolean(preview) || showIssuer;
  const closePreview = () => { if (!previewLocked) invalidate(); };
  return <Stack>
    <PageHeader title="Invoices" description="Preview billing, issue invoices and manage payment status." actions={<><Button variant="default" onClick={() => (showIssuer ? closeIssuer() : setShowIssuer(true))}>Company and payment details</Button><Button disabled={busy || issuing || uncertain} onClick={() => setCreateOpen(true)}>New invoice</Button></>} />
{loadFailed && <Button variant="light" onClick={() => setLoadAttempt(current => current + 1)}>Retry loading invoice data</Button>}{status && !dialogOpen && <Text role="status" c="green">{status}</Text>}
    {uncertain && !dialogOpen && <Text role="alert" c="orange">The issue result could not be confirmed. Open the invoice preview and retry issuing to retrieve the same invoice safely before editing or starting another invoice.</Text>}
    <Stack>
    <Modal opened={showIssuer && Boolean(issuer)} onClose={() => { if (!busy) closeIssuer(); }} closeButtonProps={{ disabled: busy }} closeOnClickOutside={!busy} closeOnEscape={!busy} title="Invoice issuer" size="lg" radius="md">{issuer && <Stack>{error && <Text role="alert" c="red">{error}</Text>}<Text size="sm">These details are saved in each issued invoice. Later edits do not change existing invoices.</Text>
      {(['companyName', 'businessId', 'email', 'phone', 'bankAccountIBAN', 'bankBic'] as const).map(key => <TextInput key={key} label={{ companyName: 'Issuer company name', businessId: 'Business ID', email: 'Issuer email', phone: 'Issuer phone', bankAccountIBAN: 'IBAN', bankBic: 'BIC' }[key]} value={issuer[key]} onChange={event => patchIssuer(key, event.target.value)} />)}
      {(['street', 'postalCode', 'city', 'country'] as const).map(key => <TextInput key={key} label={`Issuer ${ADDRESS_LABELS[key]}`} value={issuer.companyAddress[key] ?? ''} onChange={event => patchIssuer('companyAddress', { ...issuer.companyAddress, [key]: event.target.value })} />)}
      <Checkbox label="Sample issuer details" checked={issuer.isSampleData ?? false} onChange={event => patchIssuer("isSampleData", event.currentTarget.checked)} />
      <NumberInput label="Payment terms (days)" min={0} max={120} description="0 to 120 days" value={issuer.paymentTermsDays} onChange={value => patchIssuer('paymentTermsDays', Number(value))} />
      <NumberInput label="Default VAT (%)" min={0} max={50} decimalScale={2} value={issuer.defaultVatRatePercent} onChange={value => patchIssuer('defaultVatRatePercent', Number(value))} />
      <Button loading={busy} onClick={() => run(async () => { const value = await invoiceBillingApi.saveIssuer(issuer); if (value) { setIssuer(value); setSavedIssuer(value); setSavedVat(value.defaultVatRatePercent); } invalidate(); setShowIssuer(false); setStatus('Company and payment details saved.'); })}>Save company details</Button>
    </Stack>}</Modal>

    <Modal opened={createOpen} onClose={() => { if (!busy) setCreateOpen(false); }} closeOnClickOutside={!busy} closeOnEscape={!busy} withCloseButton={!busy} title={manual ? 'Create manual invoice' : 'Create work order invoice'} size="lg" radius="md"><fieldset disabled={issuing || uncertain} style={{ border: 0, padding: 0, margin: 0, minWidth: 0 }}><Stack>
      <Select label="Invoice type" allowDeselect={false} value={manual ? 'manual' : 'shift'} data={[{ value: 'shift', label: 'Work order invoice' }, { value: 'manual', label: 'Manual invoice' }]} onChange={value => { invalidate(); setManual(value === 'manual'); }} />
      {!manual && <Checkbox label="Completed cleaning month" checked={partnerMonth} onChange={event => { invalidate(); setPartnerMonth(event.currentTarget.checked); setFrom(''); setTo(''); setMonth(''); setShiftIds([]); setMonthlyOverrides([]); }} />}
      <Select label="Customer" searchable data={companies.filter(company => company.isActive || company.id === companyId).map(company => ({ value: company.id, label: company.name }))} value={companyId} onChange={value => { invalidate(); setCompanyId(value); setPartnerMonth(Boolean(companies.find(company => company.id === value)?.isPartnerEnabled)); setFrom(''); setTo(''); setMonth(''); setShiftIds([]); setMonthlyOverrides([]); prefillAddress(value); }} />
      {!manual && !partnerMonth && <MultiSelect label="Invoice work orders" searchable value={shiftIds} onChange={value => { invalidate(); setShiftIds(value); setAllWorkOrders(false); setMonthlyOverrides(current => current.filter(item => value.includes(item.shiftId))); }} data={shifts.filter(shift => shift.companyId === companyId).map(shift => ({ value: shift.id, label: `${shift.name}${shift.isActive ? '' : ' (inactive)'}` }))} />}
      {!manual && !partnerMonth && companyId && <Checkbox label="Select all work orders for this customer" checked={allWorkOrders} onChange={event => { const on = event.currentTarget.checked; setAllWorkOrders(on); if (!on) { invalidate(); setShiftIds([]); setMonthlyOverrides([]); } }}
        description={allWorkOrders && workOrderChoice ? <span data-testid="select-all-work-orders-summary">{describeWorkOrderChoice(workOrderChoice)}</span> : undefined} />}
      {!manual && !partnerMonth && <Group className="admin-invoice-fields" grow preventGrowOverflow={false}><TextInput type="date" label="Invoice from" value={from} onChange={event => { invalidate(); setFrom(event.target.value); }} /><TextInput type="date" label="Invoice to (inclusive)" value={to} onChange={event => { invalidate(); setTo(event.target.value); }} /></Group>}
      {!manual && partnerMonth && <><Select label="Completion month" placeholder="Choose a month" data={monthOptions} value={month || null} clearable clearButtonProps={{ 'aria-label': 'Clear completion month' }} searchable onChange={selectMonth} /><Text size="sm">Includes every completed, unbilled cleaning visit for this customer finished during the selected month (actual completion date in the tenant time zone). Preview and issue remain manual; no invoice is emailed automatically.</Text></>}
      <Select label="PDF language" allowDeselect={false} value={language} onChange={value => { invalidate(); setLanguage(value || 'en'); }} data={[{ value: 'en', label: 'English' }, { value: 'fi', label: 'Finnish' }, { value: 'sv', label: 'Swedish' }]} />
      <Text fw={600}>Customer billing address</Text>{addressSource && <Text size="sm" c="dimmed" data-testid="billing-address-source">Filled in from invoice {addressSource}. Change it if the customer's address has changed.</Text>}<Group className="admin-invoice-fields" grow preventGrowOverflow={false}>{(['street', 'postalCode', 'city', 'country'] as const).map(key => <TextInput key={key} label={`Billing ${ADDRESS_LABELS[key]}`} required value={address[key]} onChange={event => patchAddress(key, event.target.value)} />)}</Group>
      {manual && <ManualInvoiceRows rows={rows} vatRate={savedVat} onChange={value => { invalidate(); setRows(value); }} />}
      {!manual && <Text size="sm">Monthly fees are charged on completed visits: the monthly rate × completed visits ÷ scheduled visits in the calendar month, so a partial invoice bills only the completed visits it covers. Hourly charges use scheduled hours; on-call visits are charged when completed. Scheduled visits that have not started are listed in the preview, and are billed only when ticked there. Review all amounts before issuing.</Text>}
      {!manual && !partnerMonth && <details><summary>Override a monthly subtotal</summary><Stack mt="sm"><Text size="sm">An override replaces the selected work order’s whole net subtotal for one month. Enter the full monthly fee here if agreed, with a reason.</Text>
        <Select label="Override work order" data={shifts.filter(shift => shiftIds.includes(shift.id)).map(shift => ({ value: shift.id, label: shift.name }))} value={overrideShift} onChange={setOverrideShift} />
        <TextInput type="month" label="Override month" value={overrideMonth} onChange={event => setOverrideMonth(event.target.value)} /><NumberInput label="Monthly subtotal before VAT (€)" min={0} decimalScale={2} value={overrideAmount} onChange={setOverrideAmount} /><TextInput label="Monthly override reason" value={overrideReason} onChange={event => setOverrideReason(event.target.value)} maxLength={500} />
        <Button variant="light" disabled={!overrideShift || !overrideMonth || !overrideReason.trim() || overrideAmount === ''} onClick={() => { invalidate(); setMonthlyOverrides(current => [...current.filter(item => item.shiftId !== overrideShift || item.month !== overrideMonth), { shiftId: overrideShift!, month: overrideMonth, amountNet: Number(overrideAmount), reason: overrideReason.trim() }]); }}>Apply monthly override</Button>
        {monthlyOverrides.map(item => <Group key={`${item.shiftId}-${item.month}`}><Text>{shifts.find(shift => shift.id === item.shiftId)?.name} · {item.month} · {money(item.amountNet)} · {item.reason}</Text><Button size="xs" variant="subtle" onClick={() => { invalidate(); setMonthlyOverrides(current => current.filter(value => value !== item)); }}>Remove override</Button></Group>)}
      </Stack></details>}
      {error && createOpen && <Text role="alert" c="red" data-testid="create-invoice-error">{error}</Text>}
      <Button loading={busy} disabled={!issuer || (!manual && ((!partnerMonth && !shiftIds.length) || (partnerMonth && !month)))} onClick={buildPreview}>Preview invoice</Button>
    </Stack></fieldset></Modal>
    </Stack>
    <Modal opened={Boolean(preview)} onClose={closePreview} closeButtonProps={{ disabled: previewLocked }} closeOnClickOutside={!previewLocked} closeOnEscape={!previewLocked} title="Invoice preview" size="xl" radius="md">{preview && <Stack>{error && <Text role="alert" c="red">{error}</Text>}{uncertain && <Text role="alert" c="orange">The issue result could not be confirmed. Retry issuing to retrieve the same invoice safely before editing or starting another invoice.</Text>}{preview.issuerIsSample && <Badge color="orange">Sample issuer details</Badge>}<Text fw={600}>{preview.issuer.companyName} · {preview.issuer.businessId}</Text><Text size="sm">{preview.issuer.companyAddress.street}, {preview.issuer.companyAddress.postalCode} {preview.issuer.companyAddress.city} · IBAN {preview.issuer.bankAccountIBAN} · BIC {preview.issuer.bankBic}</Text><Text>{preview.customer.name}{!manual && <> · {preview.periodFrom?.slice(0, 10) ?? from} – {preview.periodTo?.slice(0, 10) ?? to}</>}</Text>
      {manual ? <Table.ScrollContainer minWidth={680}><Table><Table.Thead><Table.Tr>{['Description', 'Quantity', 'Unit price (net)', 'Discount', 'Net', 'VAT', 'Total'].map(label => <Table.Th key={label}>{label}</Table.Th>)}</Table.Tr></Table.Thead><Table.Tbody>{preview.lines.map((line, index) => <Table.Tr key={line.lineKey || index}><Table.Td>{line.description}</Table.Td><Table.Td>{line.quantity}</Table.Td><Table.Td>{money(line.unitPriceNet)}</Table.Td><Table.Td><LineDiscountCell line={line} disabled={busy || issuing || uncertain} onEdit={() => setDiscountLine(line.lineKey)} /></Table.Td><Table.Td>{money(line.netAmount)}</Table.Td><Table.Td>{money(line.vatAmount)} ({line.vatRatePercent}%)</Table.Td><Table.Td>{money(line.total)}</Table.Td></Table.Tr>)}</Table.Tbody></Table></Table.ScrollContainer> : <Table.ScrollContainer minWidth={950}><Table><Table.Thead><Table.Tr>{['Work order / branch', 'Period', 'Scheduled hours', 'Visits', 'Basis / quantity', 'Discount', 'Net', 'VAT', 'Total'].map(label => <Table.Th key={label}>{label}</Table.Th>)}</Table.Tr></Table.Thead><Table.Tbody>{[...new Map(preview.lines.map(line => [line.branchId || line.branchName || '', line.branchName || ''])).entries()].sort((a, b) => a[1].localeCompare(b[1])).map(([branchKey, branchName]) => <Fragment key={branchKey}>{branchName && <Table.Tr><Table.Th colSpan={9}>{branchName}</Table.Th></Table.Tr>}{preview.lines.filter(line => (line.branchId || line.branchName || '') === branchKey).sort((a, b) => (a.periodFrom || '').localeCompare(b.periodFrom || '')).map((line, index) => <Table.Tr key={line.lineKey || index}><Table.Td>{line.shiftName || line.description}<Text size="xs">{line.branchName}</Text>{line.completedOn && <Text size="xs">Completed on: {line.completedOn.slice(0, 10)}</Text>}{line.overrideReason && <Text size="xs">Override: {line.overrideReason}</Text>}</Table.Td><Table.Td>{line.periodFrom?.slice(0, 10)} – {line.periodTo?.slice(0, 10)}</Table.Td><Table.Td>{line.hours == null ? '—' : new Intl.NumberFormat('en', { maximumFractionDigits: 2 }).format(line.hours)}</Table.Td><Table.Td>{line.occurrences ?? '—'}</Table.Td><Table.Td>{line.pricingMode} × {new Intl.NumberFormat('en', { maximumFractionDigits: 4 }).format(line.quantity)}<Text size="xs">{line.description}</Text></Table.Td><Table.Td><LineDiscountCell line={line} disabled={busy || issuing || uncertain} onEdit={() => setDiscountLine(line.lineKey)} /></Table.Td><Table.Td>{money(line.netAmount)}</Table.Td><Table.Td>{money(line.vatAmount)} ({line.vatRatePercent}%)</Table.Td><Table.Td>{money(line.total)}</Table.Td></Table.Tr>)}</Fragment>)}</Table.Tbody></Table></Table.ScrollContainer>}
      {editingLine && <DiscountEditor key={editingLine.lineKey} testId="line-discount-editor" title={`Discount on ${lineName(editingLine)}`} initial={lineDiscountOf(editingLine.lineKey)} busy={busy}
        onApply={discount => setLineDiscount(editingLine.lineKey, discount)} onRemove={() => setLineDiscount(editingLine.lineKey, null)} onCancel={() => setDiscountLine(null)} />}
      {discountNotice && <Text size="sm" c="orange" role="status">{discountNotice}</Text>}
      {!manual && Boolean(preview.unstartedVisits?.length) && <Stack gap="xs" aria-label="Unstarted visits"><Text fw={600}>Scheduled visits not started yet</Text><Text size="sm">Tick a visit to bill it on this invoice. Unticked visits are not billed. Each change refreshes the preview.</Text>{preview.unstartedVisits!.map(visit => <Checkbox key={unstartedKey(visit)} label={`${visit.shiftName} · ${formatVisitTime(visit.startUtc)} · ${Math.round((new Date(visit.endUtc).getTime() - new Date(visit.startUtc).getTime()) / 3600000 * 100) / 100} h`} checked={visit.included} disabled={busy || issuing || uncertain} onChange={event => chooseUnstarted(visit, event.currentTarget.checked)} />)}</Stack>}
      {!manual && <Stack gap="xs" aria-label="Additional lines"><Text fw={600}>Additional lines</Text><Text size="sm">Add other work or costs to this invoice. Prices are before VAT; VAT ({savedVat}%) is added and counted in the totals.</Text>
        {extraLines.map((line, index) => <Group key={index} justify="space-between" wrap="wrap" gap="xs"><Text size="sm">{line.description} · {line.quantity} × {money(line.unitPriceNet)}</Text><Button size="xs" variant="subtle" color="red" disabled={busy || issuing || uncertain} aria-label={`Remove line ${line.description}`} onClick={() => void removeExtra(index)}>Remove</Button></Group>)}
        <Group className="admin-invoice-fields" align="flex-end" grow preventGrowOverflow={false}>
          <TextInput label="Line description" maxLength={1000} value={extra.description} onChange={event => { const description = event.currentTarget.value; setExtra(current => ({ ...current, description })); }} />
          <NumberInput label="Quantity" min={0.01} max={10000} decimalScale={2} value={extra.quantity} onChange={quantity => setExtra(current => ({ ...current, quantity }))} />
          <NumberInput label="Price before VAT (€)" min={0} max={1000000} decimalScale={2} value={extra.unitPriceNet} onChange={unitPriceNet => setExtra(current => ({ ...current, unitPriceNet }))} />
        </Group>
        <Group><Button variant="light" loading={busy} disabled={issuing || uncertain} onClick={addExtra}>Add line</Button></Group>
      </Stack>}
      <details open={Boolean(invoiceDiscount)}><summary>Discount on the whole invoice</summary><Stack mt="sm" gap="xs"><Text size="sm">Taken off after line discounts and shared over the lines, so VAT is charged on the discounted price.</Text>
        <DiscountEditor key={JSON.stringify(invoiceDiscount)} testId="invoice-discount-editor" title="Whole invoice" initial={invoiceDiscount} busy={busy} onApply={setInvoiceDiscount} onRemove={() => setInvoiceDiscount(null)} />
      </Stack></details>
      <DiscountTotals invoice={preview} />
      <Text fw={700}>Net {money(preview.total.net)} · VAT {money(preview.total.vat)} · Total {money(preview.total.gross)}</Text><Text size="sm">Issuing saves an immutable invoice. Check dates, address and totals first.</Text><Button loading={busy} disabled={!preview.previewToken} onClick={issue}>{uncertain ? 'Retry issuing invoice' : 'Issue invoice'}</Button>
    </Stack>}</Modal>
    <Title order={2}>Issued invoices</Title>
    {invoices.length > 0 && <FilterBar label="Find invoices">
      <TextInput label="Search" placeholder="Invoice number or customer" value={invoiceQuery} onChange={event => { setInvoiceQuery(event.currentTarget.value); setInvoicePage(1); }} />
      <Select label="Status" allowDeselect={false} value={invoiceStatus} onChange={value => { setInvoiceStatus(value ?? 'all'); setInvoicePage(1); }}
        data={[{ value: 'all', label: 'All' }, { value: 'Issued', label: 'Issued' }, { value: 'Paid', label: 'Paid' }, { value: 'Void', label: 'Void' }]} />
    </FilterBar>}
    <Table.ScrollContainer minWidth={680} tabIndex={0} role="region" aria-label="Issued invoices table" className="admin-card-table"><Table highlightOnHover withTableBorder><Table.Thead><Table.Tr><Table.Th>Invoice</Table.Th><Table.Th>Customer</Table.Th><Table.Th>Issued / due</Table.Th><Table.Th>Total</Table.Th><Table.Th>Status</Table.Th><Table.Th><span className="admin-visually-hidden">Actions</span></Table.Th></Table.Tr></Table.Thead><Table.Tbody>{invoicePaging.pageItems.map(invoice => <Table.Tr key={invoice.id}><Table.Td className="admin-card-title"><Text fw={600} size="sm" style={{ whiteSpace: 'nowrap' }}>{invoice.invoiceNumber}</Text>{invoice.issuerIsSample && <Badge mt={4} variant="light" size="md" tt="none" styles={{ root: { background: '#fff4e6', color: '#9a3a06' }, label: { fontSize: '0.75rem' } }}>Sample issuer details</Badge>}</Table.Td><Table.Td data-label="Customer">{invoice.customer.name}</Table.Td><Table.Td data-label="Issued / due"><Text size="sm" style={{ whiteSpace: 'nowrap' }}>{invoice.issueDate.slice(0, 10)}</Text><Text size="xs" c="dimmed" style={{ whiteSpace: 'nowrap' }}>due {invoice.dueDate.slice(0, 10)}</Text></Table.Td><Table.Td data-label="Total" style={{ whiteSpace: 'nowrap' }}>{money(invoice.total.gross)}</Table.Td><Table.Td data-label="Status"><InvoiceStatusBadge status={invoice.status} /></Table.Td><Table.Td className="admin-card-actions" aria-label="Actions"><RowMenu label={`invoice ${invoice.invoiceNumber}`} busy={busy} actions={[
      { label: 'PDF', onClick: () => void run(() => invoiceBillingApi.download(invoice.id)) },
      invoice.status === 'Issued' && { label: 'Mark paid', onClick: () => void run(async () => { await invoiceBillingApi.markPaid(invoice.id); await loadInvoices(); setStatus('Invoice marked paid.'); }) },
      invoice.status === 'Issued' && { label: 'Void', danger: true, onClick: async () => { if (await confirmAction({ title: 'Void invoice', confirmLabel: 'Void invoice', danger: true, message: `Void invoice ${invoice.invoiceNumber}? It stays on record as void and can no longer be paid.` })) void run(async () => { await invoiceBillingApi.void(invoice.id); await loadInvoices(); setStatus('Invoice voided.'); }); } },
    ]} /></Table.Td></Table.Tr>)}</Table.Tbody></Table></Table.ScrollContainer>
    {!invoices.length ? <EmptyState>No invoices yet.</EmptyState> : !shownInvoices.length && <EmptyState>No invoices match the search.</EmptyState>}
    <ListPager label="Invoice" total={shownInvoices.length} page={invoicePaging.page} pageCount={invoicePaging.pageCount} onPage={setInvoicePage} />
  </Stack>;
}

// Invoice status as a label with an accessible colour pair; unknown statuses fall back to neutral grey.
const STATUS_STYLE: Record<string, { background: string; color: string }> = {
  Issued: { background: '#eceef6', color: '#14214d' },
  Paid: { background: '#e6f4ea', color: '#1b5e20' },
};
function InvoiceStatusBadge({ status }: { status: string }) {
  const style = STATUS_STYLE[status] ?? { background: '#f1f3f5', color: '#3f454c' };
  return <Badge variant="light" size="md" tt="none" styles={{ root: style, label: { fontSize: '0.8125rem' } }}>{status}</Badge>;
}
