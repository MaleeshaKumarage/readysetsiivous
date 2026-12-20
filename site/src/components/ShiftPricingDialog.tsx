'use client';
import { errorMessage } from '@/lib/errorMessage';

import { useEffect, useState } from 'react';
import { Button, Group, Loader, Modal, NumberInput, Select, Stack, Table, Text, TextInput } from '@mantine/core';
import { invoiceBillingApi, type BranchPriceVersion, type PricingPlan, type ShiftPricing } from '@/lib/invoiceBillingApi';
import type { Shift, ShiftOccurrence } from '@/lib/adminApi';

// Legacy on-call and one-time visits are priced per completed visit.
const isVisitBased = (shift: Shift) => shift.schedule.type === 4 || shift.schedule.type === 6;
export const modeLabel: Record<string, string> = { Monthly: 'Fixed monthly fee', Hourly: 'Per scheduled hour', PerOccurrence: 'Per completed visit' };
const byDate = (a: BranchPriceVersion, b: BranchPriceVersion) => a.effectiveFrom.localeCompare(b.effectiveFrom);
export function ShiftPricingDialog({ shift, occurrence, onClose }: { shift: Shift; occurrence?: ShiftOccurrence; onClose: () => void }) {
  const [pricing, setPricing] = useState<ShiftPricing | null>(null);
  const [plan, setPlan] = useState<PricingPlan>({ mode: isVisitBased(shift) ? 'PerOccurrence' : 'Monthly', rateNet: 0, vatRatePercent: 25.5, effectiveFrom: shift.validFrom?.slice(0, 10) || new Date().toISOString().slice(0, 10) });
  const [versionFrom, setVersionFrom] = useState('');
  const [reason, setReason] = useState(''); const [error, setError] = useState(''); const [busy, setBusy] = useState(false);
  const versions = pricing?.branchPriceVersions ?? [];
  // A shift billed from its branch picks one branch price version. Per-visit overrides still apply on top.
  const linked = !occurrence && !!pricing?.branchPriceEffectiveFrom && versions.length > 0;
  // A visit billed at a monthly fee or an hourly rate has no price of its own, so a visit price would not change its invoice.
  const notPerVisit = !!occurrence && !!pricing?.visitPrice && pricing.visitPrice.mode !== 'PerOccurrence' ? pricing.visitPrice : null;
  useEffect(() => {
    let active = true;
    invoiceBillingApi.pricing(shift.id, occurrence?.startUtc).then(value => {
      if (!active) return; setPricing(value);
      if (value.branchPriceVersions?.length && value.branchPriceEffectiveFrom) setVersionFrom(value.branchPriceEffectiveFrom);
      const latest = [...value.plans].sort((a, b) => b.effectiveFrom.localeCompare(a.effectiveFrom))[0];
      if (latest) setPlan(latest);
      if (!occurrence) return;
      // A visit starts from the price it is billed at today: its override, or its work order, branch or property price.
      const visit = value.visitPrice;
      if (visit?.mode === 'PerOccurrence') setPlan(current => ({ ...current, mode: visit.mode, rateNet: visit.rateNet, vatRatePercent: visit.vatRatePercent }));
      const start = Date.parse(occurrence.startUtc);
      const override = value.overrides.find(item => Date.parse(item.occurrenceStartUtc) === start);
      if (override) { setPlan(current => ({ ...current, rateNet: override.rateNet })); setReason(override.reason ?? ''); }
    }).catch(failure => active && setError(errorMessage(failure, 'Could not load pricing.')));
    return () => { active = false; };
  }, [shift.id, occurrence?.startUtc]);
  const save = async () => {
    setError(''); setBusy(true);
    try {
      if (occurrence) await invoiceBillingApi.saveOccurrencePrice(shift.id, { occurrenceStartUtc: occurrence.startUtc, rateNet: plan.rateNet, reason });
      else if (linked) await invoiceBillingApi.selectBranchPrice(shift.id, versionFrom);
      else await invoiceBillingApi.savePricing(shift.id, plan);
      onClose();
    } catch (failure) { setError(errorMessage(failure, 'Could not save pricing.')); }
    finally { setBusy(false); }
  };
  return <Modal opened onClose={() => !busy && onClose()} title={`${occurrence ? 'Visit price' : 'Work order pricing'} — ${shift.name}`} size="lg">
    <Stack>
      <Text size="sm">Prices are before VAT and appear only on invoices. Prices are set per property, under its price history. Hourly billing uses scheduled hours. Monthly fees are prorated for partial months; invoice previews allow an explained override.</Text>
      {!pricing && !error && <Loader size="sm" />}
      {linked && <Select label="Price version" description="The property price this work order is billed at. Defaults to the price in force today." value={versionFrom} onChange={value => value && setVersionFrom(value)} allowDeselect={false}
        data={[...versions].sort(byDate).map(v => ({ value: v.effectiveFrom, label: `From ${v.effectiveFrom} · ${modeLabel[v.mode] ?? v.mode} · €${v.priceNet.toFixed(2)} excl. VAT · VAT ${v.vatRatePercent}%` }))} />}
      {!occurrence && !linked && <><Select label="Pricing basis" value={plan.mode} onChange={value => setPlan({ ...plan, mode: value as PricingPlan['mode'] })} data={[{ value: 'Monthly', label: 'Fixed monthly fee' }, { value: 'Hourly', label: 'Per scheduled hour' }, ...(isVisitBased(shift) ? [{ value: 'PerOccurrence', label: shift.schedule.type === 4 ? 'Per completed visit (on-call)' : 'Per completed visit' }] : [])]} allowDeselect={false} />
        <TextInput label="Effective from" type="date" required value={plan.effectiveFrom} onChange={event => setPlan({ ...plan, effectiveFrom: event.target.value })} />
        <NumberInput label="VAT (%)" min={0} max={50} decimalScale={2} value={plan.vatRatePercent} onChange={value => setPlan({ ...plan, vatRatePercent: Number(value) })} /></>}
      {notPerVisit && <Text size="sm" data-testid="visit-price-not-per-visit">This visit is billed {notPerVisit.mode === 'Monthly' ? 'in the fixed monthly fee' : 'per scheduled hour'} (€{notPerVisit.rateNet.toFixed(2)} excl. VAT), so it has no price of its own to change. Change the work order price instead.</Text>}
      {occurrence && pricing?.visitPrice?.mode === 'PerOccurrence' && <Text size="sm" c="dimmed" data-testid="visit-price-current">Billed now at €{pricing.visitPrice.rateNet.toFixed(2)} excl. VAT, VAT {pricing.visitPrice.vatRatePercent}%{pricing.visitPrice.overridden ? ' (visit price override)' : ''}.</Text>}
      {!notPerVisit && (occurrence || !linked) && <NumberInput label={occurrence ? 'Visit price before VAT (€)' : 'Rate before VAT (€)'} min={0} decimalScale={2} required value={plan.rateNet} onChange={value => setPlan({ ...plan, rateNet: Number(value) })} />}
      {occurrence && !notPerVisit && <TextInput label="Reason for visit price override" required maxLength={500} value={reason} onChange={event => setReason(event.target.value)} />}
      {!occurrence && linked && <><Text fw={600}>Price history for this property</Text><Table><Table.Thead><Table.Tr><Table.Th>From</Table.Th><Table.Th>Basis</Table.Th><Table.Th>Net rate</Table.Th><Table.Th>VAT</Table.Th></Table.Tr></Table.Thead><Table.Tbody>{[...versions].sort(byDate).map(item => <Table.Tr key={item.effectiveFrom}><Table.Td>{item.effectiveFrom}</Table.Td><Table.Td>{modeLabel[item.mode] ?? item.mode}</Table.Td><Table.Td>€{item.priceNet.toFixed(2)}</Table.Td><Table.Td>{item.vatRatePercent}%</Table.Td></Table.Tr>)}</Table.Tbody></Table></>}
      {!occurrence && !linked && pricing && pricing.plans.length > 0 && <><Text fw={600}>Pricing history</Text><Table><Table.Thead><Table.Tr><Table.Th>From</Table.Th><Table.Th>Basis</Table.Th><Table.Th>Net rate</Table.Th><Table.Th>VAT</Table.Th></Table.Tr></Table.Thead><Table.Tbody>{pricing.plans.map(item => <Table.Tr key={item.effectiveFrom}><Table.Td>{item.effectiveFrom}</Table.Td><Table.Td>{item.mode}</Table.Td><Table.Td>€{item.rateNet.toFixed(2)}</Table.Td><Table.Td>{item.vatRatePercent}%</Table.Td></Table.Tr>)}</Table.Tbody></Table></>}
      {error && <Text role="alert" c="red">{error}</Text>}
      <Group justify="flex-end"><Button variant="default" disabled={busy} onClick={onClose}>Cancel</Button><Button loading={busy} disabled={!pricing || !!notPerVisit || (!occurrence && !linked && !plan.effectiveFrom) || (linked && !versionFrom) || (!!occurrence && !reason.trim())} onClick={save}>Save price</Button></Group>
    </Stack>
  </Modal>;
}
