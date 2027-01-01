'use client';

import { useEffect, useState } from 'react';
import { Button, Group, Modal, Radio, Select, Stack, Text, Textarea } from '@mantine/core';
import { KEY_OPENS, keyApi, type ApartmentKey, type KeyApartment } from '@/lib/keyApi';
import { showSuccess } from '@/lib/toast';

/** Registers one or many keys for an apartment. With a fixed apartment (opened from its row), the choice is left out. */
export function AddKeysModal({ opened, apartment, onClose, onAdded }: {
  opened: boolean; apartment?: { branchId: string; branchName: string } | null; onClose: () => void; onAdded: (keys: ApartmentKey[]) => void;
}) {
  return <Modal opened={opened} onClose={onClose} title={apartment ? `Add keys for ${apartment.branchName}` : 'Add keys'}>
    {opened && <AddKeysForm apartment={apartment} onClose={onClose} onAdded={onAdded} />}
  </Modal>;
}

function AddKeysForm({ apartment, onClose, onAdded }: { apartment?: { branchId: string; branchName: string } | null; onClose: () => void; onAdded: (keys: ApartmentKey[]) => void }) {
  const [apartments, setApartments] = useState<KeyApartment[] | null>(null);
  const [branchId, setBranchId] = useState<string | null>(apartment?.branchId ?? null);
  const [numbers, setNumbers] = useState('');
  const [opens, setOpens] = useState('Apartment');
  const [place, setPlace] = useState<'Office' | 'Customer'>('Office');
  const [notes, setNotes] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const list = numbers.split('\n').map(line => line.trim()).filter(Boolean);

  useEffect(() => {
    if (apartment) return;
    keyApi.apartments().then(setApartments).catch(failure => setError(failure instanceof Error ? failure.message : 'Apartments could not be loaded.'));
  }, [apartment]);

  async function save() {
    if (!branchId || list.length === 0 || busy) return;
    setBusy(true); setError('');
    try {
      const added = await keyApi.add({ branchId, numbers: list, opens, place, notes });
      showSuccess(added.length === 1 ? 'Key added.' : `${added.length} keys added.`);
      onAdded(added); onClose();
    } catch (failure) { setError(failure instanceof Error ? failure.message : 'The keys were not added. Try again.'); setBusy(false); }
  }

  return (
    <form onSubmit={event => { event.preventDefault(); void save(); }}>
      <Stack>
        {!apartment && <Select label="Apartment" required searchable placeholder={apartments ? 'Search by name, address or customer' : 'Loading apartments'} value={branchId} onChange={setBranchId}
          limit={100} nothingFoundMessage="No apartment found"
          data={(apartments ?? []).map(a => ({ value: a.branchId, label: [a.branchName, a.address && a.address !== a.branchName ? a.address : '', a.companyName].filter(Boolean).join(' · ') }))} />}
        <Textarea label="Key numbers" description="One per line. Give each copy its own number, such as 4721-1 and 4721-2." required autosize minRows={3} maxRows={10} value={numbers} onChange={event => setNumbers(event.currentTarget.value)} />
        <Select label="Opens" allowDeselect={false} data={KEY_OPENS} value={opens} onChange={value => setOpens(value ?? 'Apartment')} />
        <Radio.Group label="Where are the keys now?" value={place} onChange={value => setPlace(value as 'Office' | 'Customer')}>
          <Group mt="xs"><Radio value="Office" label="In the office" /><Radio value="Customer" label="Still with the customer" /></Group>
        </Radio.Group>
        <Textarea label="Notes" autosize minRows={1} maxLength={500} value={notes} onChange={event => setNotes(event.currentTarget.value)} />
        {error && <Text role="alert" c="red" size="sm">{error}</Text>}
        <Group justify="flex-end">
          <Button variant="subtle" disabled={busy} onClick={onClose}>Cancel</Button>
          <Button type="submit" loading={busy} disabled={!branchId || list.length === 0}>{list.length > 1 ? `Add ${list.length} keys` : 'Add key'}</Button>
        </Group>
      </Stack>
    </form>
  );
}
