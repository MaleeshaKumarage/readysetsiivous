'use client';

import { useState, type FormEvent } from 'react';
import { Button, Group, NumberInput, Text } from '@mantine/core';
import { adminCompanies } from '@/lib/adminApi';
import { showError, showSuccess } from '@/lib/toast';
import { formatEuro } from '@/lib/cleaningPricing';

const KINDS = {
  Deep: { title: 'Deep cleaning price', name: 'deep', type: 'Deep', button: 'Save deep price', example: '€15.00', billed: '€60.00' },
  SuperDeep: { title: 'Super deep cleaning price', name: 'super deep', type: 'Super deep', button: 'Save super deep price', example: '€35.00', billed: '€80.00' },
} as const;

/**
 * What a deep or super deep clean adds to one visit's price for this company. Until it is set, the company's visits
 * cannot be made that type. Each visit keeps the price in force when it became that type.
 */
export function CompanyDeepCleaningPrice({ companyId, priceNet, onSaved, kind = 'Deep' }: {
  companyId: string; priceNet: number | null | undefined; onSaved?: (price: number | null) => void; kind?: 'Deep' | 'SuperDeep';
}) {
  const k = KINDS[kind];
  const [price, setPrice] = useState<number | string>(priceNet ?? '');
  const [busy, setBusy] = useState(false);
  const save = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const value = price === '' ? null : Number(price);
    if (value !== null && (!Number.isFinite(value) || value < 0 || value > 10000)) { showError('Enter the price in euros from 0 to 10000.', `${k.title} not saved`); return; }
    setBusy(true);
    const result = kind === 'SuperDeep'
      ? await adminCompanies.setSuperDeepCleaningPrice(companyId, value)
      : await adminCompanies.setDeepCleaningPrice(companyId, value);
    setBusy(false);
    if (!result.ok) { showError(result.message, `${k.title} not saved`); return; }
    onSaved?.(value);
    showSuccess(value === null ? `${k.title} removed. Visits cannot be made ${k.type} until a price is set.`
      : `${k.title} saved: ${formatEuro(value)} excl. VAT is added to each visit made ${k.type} from now on.`);
  };
  return (
    <form aria-label={k.title} onSubmit={save}>
      <Group align="flex-end" wrap="wrap" gap="sm">
        <NumberInput label={`${k.title}, excl. VAT (€)`} placeholder="Not set" min={0} max={10000} step={0.01} decimalScale={2} value={price} onChange={setPrice} w={240} />
        <Button type="submit" variant="default" loading={busy}>{k.button}</Button>
      </Group>
      <Text size="sm" c="dimmed" mt={4}>
        {priceNet == null && price === '' ? `Not set: this customer's visits cannot be made ${k.type} yet. ` : ''}
        Added to the visit price for a {k.name} clean, e.g. a €45.00 visit with a {k.example} {k.name} price is billed {k.billed}. Visits already {k.type} keep their price.
      </Text>
    </form>
  );
}
