'use client';

import { useState, type FormEvent } from 'react';
import { Button, Group, NumberInput, Text } from '@mantine/core';
import { adminCompanies } from '@/lib/adminApi';
import { showError, showSuccess } from '@/lib/toast';

/** A company's own key pickup or handover fee. Empty uses the default fee from Services. New key requests use it. */
export function CompanyKeyFee({ companyId, feeNet }: { companyId: string; feeNet: number | null | undefined }) {
  const [fee, setFee] = useState<number | string>(feeNet ?? '');
  const [busy, setBusy] = useState(false);
  const save = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const value = fee === '' ? null : Number(fee);
    if (value !== null && (!Number.isFinite(value) || value < 0 || value > 10000)) { showError('Enter the fee in euros from 0 to 10000, or leave it empty for the default.', 'Key fee not saved'); return; }
    setBusy(true);
    const result = await adminCompanies.setKeyRequestFee(companyId, value);
    setBusy(false);
    if (!result.ok) { showError(result.message, 'Key fee not saved'); return; }
    showSuccess(value === null ? 'This customer now uses the default key fee.' : `Key fee saved: €${value.toFixed(2)} excl. VAT. New key requests use it.`);
  };
  return (
    <form aria-label="Key handling fee" onSubmit={save}>
      <Group align="flex-end" wrap="wrap" gap="sm">
        <NumberInput label="Key handling fee, excl. VAT (€)" placeholder="Default fee" min={0} max={10000} step={0.01} decimalScale={2} value={fee} onChange={setFee} w={240} />
        <Button type="submit" variant="default" loading={busy}>Save key fee</Button>
      </Group>
      <Text size="sm" c="dimmed" mt={4}>Empty: the default fee under Services applies. New key requests use this fee; existing ones keep their price.</Text>
    </form>
  );
}
