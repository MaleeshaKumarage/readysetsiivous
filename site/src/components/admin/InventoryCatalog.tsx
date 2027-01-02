'use client';

import { useEffect, useState } from 'react';
import { Table, Button, Modal, TextInput, Group, Stack, Loader, Badge, Switch } from '@mantine/core';
import { showError, showSuccess } from '@/lib/toast';
import { adminInventory, type InventoryItem, type InventoryLocation } from '@/lib/inventoryApi';
import { LoadError } from '@/components/admin/LoadError';
import { RowMenu } from '@/components/admin/RowMenu';

type EditState = { mode: 'create' } | { mode: 'edit'; id: string; version: string; isActive: boolean; unit?: string } | null;

/** Inventory, Locations: the stores items are taken from and returned to. */
export function LocationsTab() {
  const [rows, setRows] = useState<InventoryLocation[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [editing, setEditing] = useState<EditState>(null);
  const [name, setName] = useState('');
  const [saving, setSaving] = useState(false);
  const [isActive, setIsActive] = useState(true);

  useEffect(() => { refresh(); }, []);

  async function refresh() {
    setFailed(false);
    try { setRows(await adminInventory.locations(true)); }
    catch { setFailed(true); }
  }

  function openCreate() { setName(''); setIsActive(true); setEditing({ mode: 'create' }); }
  function openEdit(row: InventoryLocation) { setName(row.name); setIsActive(row.isActive); setEditing({ mode: 'edit', id: row.id, version: row.version, isActive: row.isActive }); }

  async function save() {
    if (!editing) return;
    setSaving(true);
    try {
      if (editing.mode === 'create') await adminInventory.createLocation(name.trim());
      else await adminInventory.updateLocation(editing.id, { name: name.trim(), isActive, version: editing.version });
      showSuccess(editing.mode === 'create' ? 'Location added.' : 'Location saved.');
      setEditing(null);
      await refresh();
    } catch (err) {
      showError(err instanceof Error ? err.message : 'Could not save the location.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <Stack>
      <Group><Button onClick={openCreate}>Add location</Button></Group>
      {failed && <LoadError title="Locations could not be loaded." onRetry={() => void refresh()} />}
      {rows === null && !failed && <Loader size="sm" aria-label="Loading locations" />}
      {rows !== null && (
        <Table.ScrollContainer minWidth={420}>
          <Table className="admin-card-table" striped withTableBorder>
            <Table.Thead><Table.Tr><Table.Th>Name</Table.Th><Table.Th>Status</Table.Th><Table.Th aria-label="Actions" /></Table.Tr></Table.Thead>
            <Table.Tbody>
              {rows.map(row => (
                <Table.Tr key={row.id}>
                  <Table.Td>{row.name}</Table.Td>
                  <Table.Td><Badge color={row.isActive ? 'green' : 'gray'}>{row.isActive ? 'Active' : 'Inactive'}</Badge></Table.Td>
                  <Table.Td className="admin-card-actions" aria-label="Actions"><RowMenu label={row.name} actions={[{ label: 'Edit', onClick: () => openEdit(row) }]} /></Table.Td>
                </Table.Tr>
              ))}
            </Table.Tbody>
          </Table>
        </Table.ScrollContainer>
      )}
      <EditModal
        title={editing?.mode === 'create' ? 'Add location' : 'Edit location'}
        opened={editing !== null}
        onClose={() => setEditing(null)}
        name={name}
        onName={setName}
        showActive={editing?.mode === 'edit'}
        isActive={isActive}
        onActive={setIsActive}
        saving={saving}
        onSave={save}
      />
    </Stack>
  );
}

/** Inventory, Items: the catalogue, and which items are counted per employee. */
export function ItemsTab() {
  const [rows, setRows] = useState<InventoryItem[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [editing, setEditing] = useState<EditState>(null);
  const [name, setName] = useState('');
  const [unit, setUnit] = useState('');
  const [isCounted, setIsCounted] = useState(false);
  const [isActive, setIsActive] = useState(true);
  const [saving, setSaving] = useState(false);

  useEffect(() => { refresh(); }, []);

  async function refresh() {
    setFailed(false);
    try { setRows(await adminInventory.items(true)); }
    catch { setFailed(true); }
  }

  function openCreate() { setName(''); setUnit(''); setIsCounted(false); setIsActive(true); setEditing({ mode: 'create' }); }
  function openEdit(row: InventoryItem) {
    setName(row.name); setUnit(row.unit); setIsCounted(row.isCounted ?? false); setIsActive(row.isActive);
    setEditing({ mode: 'edit', id: row.id, version: row.version, isActive: row.isActive, unit: row.unit });
  }

  async function save() {
    if (!editing) return;
    setSaving(true);
    try {
      if (editing.mode === 'create') await adminInventory.createItem(name.trim(), unit.trim(), isCounted);
      else await adminInventory.updateItem(editing.id, { name: name.trim(), unit: unit.trim() || null, isActive, isCounted, version: editing.version });
      showSuccess(editing.mode === 'create' ? 'Item added.' : 'Item saved.');
      setEditing(null);
      await refresh();
    } catch (err) {
      showError(err instanceof Error ? err.message : 'Could not save the item.');
    } finally {
      setSaving(false);
    }
  }

  async function verify(row: InventoryItem) {
    try {
      await adminInventory.verifyItem(row.id, row.version);
      showSuccess(`${row.name} verified.`);
      await refresh();
    } catch (err) {
      showError(err instanceof Error ? err.message : 'Could not verify the item.');
    }
  }

  return (
    <Stack>
      <Group><Button onClick={openCreate}>Add item</Button></Group>
      {failed && <LoadError title="Items could not be loaded." onRetry={() => void refresh()} />}
      {rows === null && !failed && <Loader size="sm" aria-label="Loading items" />}
      {rows !== null && (
        <Table.ScrollContainer minWidth={520}>
          <Table className="admin-card-table" striped withTableBorder>
            <Table.Thead><Table.Tr><Table.Th>Name</Table.Th><Table.Th>Unit</Table.Th><Table.Th>Status</Table.Th><Table.Th aria-label="Actions" /></Table.Tr></Table.Thead>
            <Table.Tbody>
              {rows.map(row => (
                <Table.Tr key={row.id}>
                  <Table.Td>{row.name}</Table.Td>
                  <Table.Td>{row.unit}</Table.Td>
                  <Table.Td>
                    <Group gap={6}>
                      <Badge color={row.isActive ? 'green' : 'gray'}>{row.isActive ? 'Active' : 'Inactive'}</Badge>
                      {row.isCounted && <Badge color="blue">Counted</Badge>}
                      {!row.isVerified && <Badge color="yellow">Needs review</Badge>}
                    </Group>
                  </Table.Td>
                  <Table.Td className="admin-card-actions" aria-label="Actions">
                    <RowMenu label={row.name} actions={[
                      !row.isVerified && { label: 'Verify', onClick: () => void verify(row) },
                      { label: 'Edit', onClick: () => openEdit(row) },
                    ]} />
                  </Table.Td>
                </Table.Tr>
              ))}
            </Table.Tbody>
          </Table>
        </Table.ScrollContainer>
      )}
      <EditModal
        title={editing?.mode === 'create' ? 'Add item' : 'Edit item'}
        opened={editing !== null}
        onClose={() => setEditing(null)}
        name={name}
        onName={setName}
        unit={unit}
        onUnit={setUnit}
        isCounted={isCounted}
        onCounted={setIsCounted}
        showActive={editing?.mode === 'edit'}
        isActive={isActive}
        onActive={setIsActive}
        saving={saving}
        onSave={save}
      />
    </Stack>
  );
}

function EditModal(props: {
  title: string; opened: boolean; onClose: () => void;
  name: string; onName: (value: string) => void;
  unit?: string; onUnit?: (value: string) => void;
  isCounted?: boolean; onCounted?: (value: boolean) => void;
  showActive: boolean; isActive: boolean; onActive: (value: boolean) => void;
  saving: boolean; onSave: () => void;
}) {
  const nameValid = props.name.trim().length >= 2 && props.name.trim().length <= 80;
  return (
    <Modal opened={props.opened} onClose={props.onClose} title={props.title}>
      <Stack>
        <TextInput label="Name" value={props.name} onChange={e => props.onName(e.currentTarget.value)} maxLength={80} required />
        {props.onUnit && <TextInput label="Unit" placeholder="pcs" value={props.unit ?? ''} onChange={e => props.onUnit?.(e.currentTarget.value)} maxLength={20} />}
        {props.onCounted && <Switch label="Count per employee" description="See how many each employee has now. For items you get back or hand on, such as bed linen and towels." checked={props.isCounted} onChange={e => props.onCounted?.(e.currentTarget.checked)} />}
        {props.showActive && <Switch label="Active" checked={props.isActive} onChange={e => props.onActive(e.currentTarget.checked)} />}
        <Group justify="flex-end">
          <Button variant="subtle" onClick={props.onClose}>Cancel</Button>
          <Button onClick={props.onSave} loading={props.saving} disabled={!nameValid}>Save</Button>
        </Group>
      </Stack>
    </Modal>
  );
}
