'use client';

import './keys.css';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Button, Group, Loader, Stack, Text, TextInput } from '@mantine/core';
import { KeyRound, Plus } from 'lucide-react';
import { EmptyState } from '@/components/admin/EmptyState';
import { LoadError } from '@/components/admin/LoadError';
import { keyApi, keyCount, type ApartmentKey, type KeyPlace } from '@/lib/keyApi';
import { AddKeysModal } from './AddKeysModal';
import { KeyDrawer } from './KeyDrawer';
import { KeyRail } from './KeyRail';

const PAGE = 30;
const FILTERS: { value: KeyPlace | 'All'; label: string }[] = [
  { value: 'All', label: 'All keys' }, { value: 'Office', label: 'In the office' }, { value: 'Employee', label: 'With employees' },
  { value: 'Customer', label: 'With the customer' }, { value: 'Missing', label: 'Missing' },
];

/** Loads keys (all, or one customer's) and keeps them current as keys are added and moved. */
export function useKeys(companyId?: string) {
  const [keys, setKeys] = useState<ApartmentKey[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [openId, setOpenId] = useState<string | null>(null);
  const reload = useCallback(async () => {
    setFailed(false);
    try { setKeys(await keyApi.list(companyId)); } catch { setFailed(true); }
  }, [companyId]);
  useEffect(() => { void reload(); }, [reload]);
  return {
    keys, failed, reload,
    open: keys?.find(key => key.id === openId) ?? null,
    setOpen: (key: ApartmentKey | null) => setOpenId(key?.id ?? null),
    changed: (key: ApartmentKey) => setKeys(list => (list ?? []).flatMap(old => old.id !== key.id ? [old] : key.place === 'Retired' ? [] : [key])),
  };
}

/** Inventory, Keys: every apartment with its keys, their numbers and who has each one. */
export function KeyBoard() {
  const { keys, failed, reload, open, setOpen, changed } = useKeys();
  const [filter, setFilter] = useState<KeyPlace | 'All'>('All');
  const [search, setSearch] = useState('');
  const [adding, setAdding] = useState(false);
  const [limit, setLimit] = useState(PAGE);

  const apartments = useMemo(() => {
    const words = search.trim().toLowerCase();
    const byBranch = new Map<string, ApartmentKey[]>();
    for (const key of keys ?? []) byBranch.set(key.branchId, [...(byBranch.get(key.branchId) ?? []), key]);
    return [...byBranch.values()].map(all => ({ all, shown: all.filter(key => (filter === 'All' || key.place === filter)
      && (!words || [key.number, key.tag, key.branchName, key.address, key.companyName, key.employeeName ?? '', key.lastHolder ?? ''].some(text => text.toLowerCase().includes(words)))) }))
      .filter(row => row.shown.length > 0);
  }, [keys, filter, search]);

  return (
    <Stack>
      <Group justify="space-between" align="flex-end">
        <TextInput label="Find a key" placeholder="Number, apartment, customer or person" value={search} onChange={event => { setSearch(event.currentTarget.value); setLimit(PAGE); }} style={{ flex: '1 1 260px', maxWidth: 420 }} />
        <Button leftSection={<Plus size={16} aria-hidden="true" />} onClick={() => setAdding(true)}>Add keys</Button>
      </Group>
      {keys && keys.length > 0 && <div className="key-figures" role="group" aria-label="Show keys">
        {FILTERS.map(({ value, label }) => {
          const count = value === 'All' ? keys.length : keys.filter(key => key.place === value).length;
          return <button key={value} type="button" aria-pressed={filter === value} data-alert={value === 'Missing' && count > 0} onClick={() => { setFilter(value); setLimit(PAGE); }}><b>{count}</b> {label}</button>;
        })}
      </div>}
      {failed && <LoadError title="Keys could not be loaded." onRetry={() => void reload()} />}
      {!keys && !failed && <Loader size="sm" aria-label="Loading keys" />}
      {keys?.length === 0 && <EmptyState icon={KeyRound}>No keys yet. Add the keys you have, and each apartment shows how many it has and who has them.</EmptyState>}
      {keys && keys.length > 0 && apartments.length === 0 && <EmptyState icon={KeyRound}>No keys match. Change the search or choose All keys.</EmptyState>}
      <div className="key-board">
        {apartments.slice(0, limit).map(({ all, shown }) => (
          <section key={all[0].branchId} className="key-apartment" aria-label={all[0].branchName}>
            <h3>{all[0].branchName}</h3>
            <p>{[all[0].companyName, keyCount(all)].filter(Boolean).join(' · ')}</p>
            <KeyRail keys={shown} onOpen={setOpen} />
          </section>
        ))}
      </div>
      {apartments.length > limit && <Group justify="center"><Text size="sm" c="dimmed">{limit} of {apartments.length} apartments</Text><Button variant="default" onClick={() => setLimit(value => value + PAGE)}>Show more</Button></Group>}
      <AddKeysModal opened={adding} onClose={() => setAdding(false)} onAdded={() => { setFilter('All'); void reload(); }} />
      <KeyDrawer apartmentKey={open} onClose={() => setOpen(null)} onChanged={changed} onStale={() => void reload()} />
    </Stack>
  );
}
