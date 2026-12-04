'use client';

import { useState, type FormEvent } from 'react';
import { Button, Group, NumberInput, Text } from '@mantine/core';
import { adminCompanies } from '@/lib/adminApi';
import { showError, showSuccess } from '@/lib/toast';
import { formatEuro } from '@/lib/cleaningPricing';

/**
 * What a deep clean adds to one visit's price for this company. Until it is set, the company's visits cannot be made
 * Deep. Each visit keeps the price in force when it became Deep.
 */
export function CompanyDeepCleaningPrice({ companyId, priceNet, onSaved }: { companyId: string; priceNet: number | null | undefined; onSaved?: (price: number | null) => void }) {
  const [price, setPrice] = useState<number | string>(priceNet ?? '');
  const [busy, setBusy] = useState(false);
  const save = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const value = price === '' ? null : Number(price);
    if (value !== null && (!Number.isFinite(value) || value < 0 || value > 10000)) { showError('Enter the price in euros from 0 to 10000.', 'Deep cleaning price not saved'); return; }
    setBusy(true);
    const result = await adminCompanies.setDeepCleaningPrice(companyId, value);
    setBusy(false);
    if (!result.ok) { showError(result.message, 'Deep cleaning price not saved'); return; }
    onSaved?.(value);
    showSuccess(value === null ? 'Deep cleaning price removed. Visits cannot be made Deep until a price is set.'
      : `Deep cleaning price saved: ${formatEuro(value)} excl. VAT is added to each visit made Deep from now on.`);
  };
  return (
    <form aria-label="Deep cleaning price" onSubmit={save}>
      <Group align="flex-end" wrap="wrap" gap="sm">
        <NumberInput label="Deep cleaning price, excl. VAT (€)" placeholder="Not set" min={0} max={10000} step={0.01} decimalScale={2} value={price} onChange={setPrice} w={240} />
        <Button type="submit" variant="default" loading={busy}>Save deep price</Button>
      </Group>
      <Text size="sm" c="dimmed" mt={4}>
        {priceNet == null && price === '' ? 'Not set: this company\'s visits cannot be made Deep yet. ' : ''}
        Added to the visit price for a deep clean, e.g. a €45.00 visit with a €15.00 deep price is billed €60.00. Visits already Deep keep their price.
      </Text>
    </form>
  );
}
