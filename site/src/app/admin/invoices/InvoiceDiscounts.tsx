'use client';

import { useState } from 'react';
import { Button, Group, NumberInput, Paper, SegmentedControl, Stack, Text, TextInput } from '@mantine/core';
import type { DiscountInput, ShiftInvoice, ShiftInvoiceLine } from '@/lib/invoiceBillingApi';

const money = (value: number) => new Intl.NumberFormat('en', { style: 'currency', currency: 'EUR' }).format(value);
const number = (value: number) => new Intl.NumberFormat('en', { maximumFractionDigits: 2 }).format(value);

/** The line's name as the preview table shows it. */
export const lineName = (line: ShiftInvoiceLine) => line.shiftName || line.description;

/** "−10 % · −€32.00" for a line's own discount, or null when it has none. */
export function lineDiscountText(line: ShiftInvoiceLine) {
  if (!line.discountType) return null;
  const off = `−${money(line.discountAmount ?? 0)}`;
  return line.discountType === 'Percent' ? `−${number(line.discountValue ?? 0)} % · ${off}` : off;
}

/** Discount cell of a preview row: what the line's discount takes off, and a button to add or change it. */
export function LineDiscountCell({ line, onEdit, disabled }: { line: ShiftInvoiceLine; onEdit: () => void; disabled: boolean }) {
  const text = lineDiscountText(line);
  return <Stack gap={2} align="flex-start">
    {text && <Text size="sm" c="red.8" fw={600} data-testid="line-discount">{text}</Text>}
    {line.discountLabel && <Text size="xs" c="dimmed">{line.discountLabel}</Text>}
    {line.netBeforeDiscount != null && line.netBeforeDiscount !== line.netAmount && <Text size="xs" c="dimmed" td="line-through" aria-label={`Before discount ${money(line.netBeforeDiscount)}`}>{money(line.netBeforeDiscount)}</Text>}
    <Button size="compact-xs" variant="subtle" disabled={disabled} aria-label={`${text ? 'Change' : 'Add'} discount on ${lineName(line)}`} onClick={onEdit}>{text ? 'Change' : 'Discount'}</Button>
  </Stack>;
}

/** Editor for one discount: percentage or euros, the value, and an optional label printed on the invoice. */
export function DiscountEditor({ title, initial, onApply, onRemove, onCancel, busy, testId }: {
  title: string; initial?: DiscountInput | null; onApply: (discount: DiscountInput) => void; onRemove?: () => void; onCancel?: () => void; busy: boolean; testId: string;
}) {
  const [type, setType] = useState<DiscountInput['type']>(initial?.type ?? 'Percent');
  const [value, setValue] = useState<number | string>(initial?.value ?? '');
  const [label, setLabel] = useState(initial?.label ?? '');
  const [problem, setProblem] = useState('');
  const apply = () => {
    const amount = Number(value);
    if (value === '' || !(amount > 0) || (type === 'Percent' && amount > 100)) { setProblem(type === 'Percent' ? 'Enter a percentage from 0.01 to 100.' : 'Enter a euro amount above zero.'); return; }
    setProblem(''); onApply({ type, value: amount, ...(label.trim() ? { label: label.trim() } : {}) });
  };
  return <Paper withBorder p="sm" radius="md" data-testid={testId}><Stack gap="xs">
    <Text fw={600} size="sm">{title}</Text>
    <Group align="flex-end" gap="sm" wrap="wrap">
      <SegmentedControl aria-label="Discount type" value={type} onChange={next => setType(next as DiscountInput['type'])} data={[{ value: 'Percent', label: '%' }, { value: 'Amount', label: '€' }]} />
      <NumberInput label={type === 'Percent' ? 'Discount (%)' : 'Discount before VAT (€)'} min={0.01} max={type === 'Percent' ? 100 : 1000000} decimalScale={2} clampBehavior="none" value={value} onChange={setValue} w={170} />
      <TextInput label="Label on invoice (optional)" maxLength={200} value={label} onChange={event => setLabel(event.currentTarget.value)} style={{ flex: '1 1 180px', minWidth: 0 }} />
    </Group>
    {problem && <Text size="sm" c="red" role="alert">{problem}</Text>}
    <Group gap="xs">
      <Button size="xs" loading={busy} onClick={apply}>Apply discount</Button>
      {onRemove && initial && <Button size="xs" variant="subtle" color="red" disabled={busy} onClick={onRemove}>Remove discount</Button>}
      {onCancel && <Button size="xs" variant="default" disabled={busy} onClick={onCancel}>Cancel</Button>}
    </Group>
  </Stack></Paper>;
}

/** Totals from the subtotal before discounts down to the net, shown only when the invoice has a discount. */
export function DiscountTotals({ invoice }: { invoice: ShiftInvoice }) {
  const lineDiscounts = invoice.lines.reduce((sum, line) => sum + (line.discountAmount ?? 0), 0);
  if (lineDiscounts <= 0 && !invoice.discount) return null;
  const before = invoice.lines.reduce((sum, line) => sum + (line.netBeforeDiscount ?? line.netAmount), 0);
  const whole = invoice.discount;
  const detail = whole ? [whole.type === 'Percent' ? `${number(whole.value)} %` : '', whole.label ?? ''].filter(Boolean).join(', ') : '';
  const row = (label: string, value: string, testId: string, discount = false) => <Group justify="space-between" gap="md" wrap="nowrap" data-testid={testId}><Text size="sm" c="dimmed">{label}</Text><Text size="sm" c={discount ? 'red.8' : undefined} style={{ whiteSpace: 'nowrap' }}>{value}</Text></Group>;
  return <Stack gap={4} maw={420} ml="auto" w="100%" aria-label="Discount totals">
    {row('Before discounts', money(before), 'total-before-discounts')}
    {lineDiscounts > 0 && row('Line discounts', `−${money(lineDiscounts)}`, 'total-line-discounts', true)}
    {whole && row(`Invoice discount${detail ? ` (${detail})` : ''}`, `−${money(whole.amount)}`, 'total-invoice-discount', true)}
    {row('Net', money(invoice.total.net), 'total-net')}
  </Stack>;
}
