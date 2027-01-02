'use client';

import './keys/keys.css';
import './employee-supplies.css';
import { useCallback, useEffect, useState } from 'react';
import { Button, Checkbox, Group, Loader, Modal, Stack, Switch, Text } from '@mantine/core';
import { EmptyState } from '@/components/admin/EmptyState';
import { LoadError } from '@/components/admin/LoadError';
import { showError, showSuccess } from '@/lib/toast';
import { adminInventory, type InventoryItem } from '@/lib/inventoryApi';
import { checkedText, employeeSupplyApi, type EmployeeSupplies as Person, type EmployeeSupply } from '@/lib/employeeSupplyApi';

type Filter = 'all' | 'needs' | 'late' | 'off';
const needed = (person: Person) => person.tracked ? person.items.filter(item => item.level !== 'Enough') : [];
const MATCH: Record<Filter, (person: Person) => boolean> = {
  all: () => true, needs: person => needed(person).length > 0, late: person => person.checkLate, off: person => !person.tracked,
};
const FILTERS: { value: Filter; label: string }[] = [
  { value: 'all', label: 'Everyone' }, { value: 'needs', label: 'Need something' }, { value: 'late', label: 'No check for 2 weeks' }, { value: 'off', label: 'Not tracked' },
];
const ORDER = ['Out', 'Low', 'Enough'];
const byNeed = (a: EmployeeSupply, b: EmployeeSupply) => ORDER.indexOf(a.level) - ORDER.indexOf(b.level);
/** Out first, then Low, then late checks, then the rest; people who are not tracked come last. */
const rank = (person: Person) => !person.tracked ? 4 : person.items.some(item => item.level === 'Out') ? 0 : person.items.some(item => item.level === 'Low') ? 1 : person.checkLate ? 2 : 3;

/** Inventory, Employee supplies: who is running out of what, and who is tracked at all. */
export function EmployeeSupplies() {
  const [people, setPeople] = useState<Person[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [filter, setFilter] = useState<Filter>('all');
  const [editing, setEditing] = useState<Person | null>(null);
  const load = useCallback(async () => { setFailed(false); try { setPeople(await employeeSupplyApi.list()); } catch { setFailed(true); } }, []);
  useEffect(() => { void load(); }, [load]);

  if (failed) return <LoadError title="Employee supplies could not be loaded." onRetry={() => void load()} />;
  if (!people) return <Loader aria-label="Loading employee supplies" />;
  const shown = people.filter(MATCH[filter]).sort((a, b) => rank(a) - rank(b) || a.employeeName.localeCompare(b.employeeName, 'fi'));
  return <Stack gap="md">
    <Text c="dimmed">Employees say once a week if they have Enough, are Low or are Out. Low and Out send a supply request. Marking the request fulfilled sets the item back to Enough.</Text>
    <div className="key-figures" role="group" aria-label="Show employees">
      {FILTERS.map(option => <button key={option.value} type="button" aria-pressed={filter === option.value} data-alert={(option.value === 'late' || option.value === 'needs') && people.some(MATCH[option.value])} onClick={() => setFilter(option.value)}>
        <b>{people.filter(MATCH[option.value]).length}</b> {option.label}</button>)}
    </div>
    {shown.length === 0 && <EmptyState>{filter === 'needs' ? 'Nobody needs supplies right now.' : filter === 'late' ? 'Everyone has checked in the last two weeks.' : filter === 'off' ? 'Everyone is tracked.' : 'There are no active employees.'}</EmptyState>}
    <ul className="supply-people" aria-label="Employees and their supplies">
      {shown.map(person => <li key={person.employeeId} className="supply-person">
        <div><h3>{person.employeeName}</h3><p data-late={person.checkLate}>{!person.tracked ? 'Gets supplies elsewhere' : person.checkedUtc ? `Checked ${checkedText(person.checkedUtc)}${person.checkLate ? ', over 2 weeks ago' : ''}` : person.checkLate ? 'No check for over 2 weeks' : 'No check yet'}</p></div>
        {person.tracked ? <ul className="supply-levels" aria-label={`Supplies of ${person.employeeName}`}>
          {[...person.items].sort(byNeed).map(item => <li key={item.itemId} data-level={item.level}>{item.itemName}: {item.level}{item.level !== 'Enough' && item.request ? ` · ${item.request.toLowerCase()}` : ''}</li>)}
        </ul> : <p className="supply-none">No checks or reminders.</p>}
        <Button variant="default" aria-label={`Change supplies for ${person.employeeName}`} onClick={() => setEditing(person)}>Change</Button>
      </li>)}
    </ul>
    {editing && <EditSupplies person={editing} onClose={() => setEditing(null)} onSaved={next => { setPeople(list => (list ?? []).map(old => old.employeeId === next.employeeId ? next : old)); setEditing(null); }} />}
  </Stack>;
}

function EditSupplies({ person, onClose, onSaved }: { person: Person; onClose: () => void; onSaved: (next: Person) => void }) {
  const [tracked, setTracked] = useState(person.tracked);
  const [chosen, setChosen] = useState(person.items.map(item => item.itemId));
  const [items, setItems] = useState<InventoryItem[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [saving, setSaving] = useState(false);
  const load = useCallback(async () => { setFailed(false); try { setItems((await adminInventory.items()).filter(item => item.isActive)); } catch { setFailed(true); } }, []);
  useEffect(() => { void load(); }, [load]);

  async function save() {
    setSaving(true);
    try { const next = await employeeSupplyApi.set(person, tracked, chosen); showSuccess('Supplies saved.'); onSaved(next); }
    catch (e) { showError(e instanceof Error ? e.message : 'The change was not saved. Try again.'); setSaving(false); }
  }

  return <Modal opened onClose={onClose} title={`Supplies for ${person.employeeName}`}>
    <Stack>
      <Switch label="Track supplies" description="Leave off for someone who gets supplies elsewhere." checked={tracked} onChange={event => setTracked(event.currentTarget.checked)} />
      {tracked && failed && <LoadError title="Items could not be loaded." onRetry={() => void load()} />}
      {tracked && !failed && !items && <Loader aria-label="Loading items" />}
      {tracked && items && (items.length === 0 ? <Text>Add items on the Items tab first.</Text> : <Checkbox.Group label="Items they use" value={chosen} onChange={setChosen}>
        <Stack gap={0} mt="xs">{items.map(item => <Checkbox key={item.id} value={item.id} label={item.name} styles={{ body: { minHeight: 44, alignItems: 'center' }, label: { paddingBlock: 10 } }} />)}</Stack>
      </Checkbox.Group>)}
      <Group justify="flex-end">
        <Button variant="subtle" onClick={onClose}>Cancel</Button>
        <Button onClick={() => void save()} loading={saving} disabled={tracked && chosen.length === 0}>Save</Button>
      </Group>
    </Stack>
  </Modal>;
}
