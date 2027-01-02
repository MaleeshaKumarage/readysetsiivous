'use client';

import './keys/keys.css';
import './employee-supplies.css';
import './employee-stock.css';
import { useCallback, useEffect, useState } from 'react';
import { Button, Group, Loader, Modal, NumberInput, Select, Stack, Text, TextInput } from '@mantine/core';
import { EmptyState } from '@/components/admin/EmptyState';
import { LoadError } from '@/components/admin/LoadError';
import { showError, showSuccess } from '@/lib/toast';
import { amount, moveText, moveTime, officeStock, type StockMove, type StockOverview, type StockPerson } from '@/lib/stockApi';

/** Inventory, Stock with employees: what each employee has now, by person or by item, and handovers nobody has confirmed. */
export function EmployeeStock() {
  const [stock, setStock] = useState<StockOverview | null>(null);
  const [failed, setFailed] = useState(false);
  const [itemId, setItemId] = useState<string | null>(null);
  const [onlyHolders, setOnlyHolders] = useState(false);
  const [open, setOpen] = useState<StockPerson | null>(null);
  const [busy, setBusy] = useState(false);
  const load = useCallback(async () => { setFailed(false); try { setStock(await officeStock.overview()); } catch { setFailed(true); } }, []);
  useEffect(() => { void load(); }, [load]);

  async function settle(move: StockMove, received: boolean) {
    setBusy(true);
    try { setStock(await officeStock.settle(move, received)); showSuccess(received ? 'Handover confirmed.' : 'Handover cancelled.'); }
    catch (e) { showError(e instanceof Error ? e.message : 'The change was not saved. Try again.'); }
    finally { setBusy(false); }
  }

  if (failed) return <LoadError title="Stock could not be loaded." onRetry={() => void load()} />;
  if (!stock) return <Loader aria-label="Loading stock" />;
  // Retired items stay in the list while someone still has them.
  const items = new Map([...stock.items.map(x => [x.id, x.name] as const), ...stock.people.flatMap(p => p.items.map(x => [x.itemId, x.itemName] as const))]);
  if (items.size === 0) return <EmptyState>No item is counted yet. On the Items tab, edit an item such as bed linen and switch on Count per employee.</EmptyState>;

  const held = (person: StockPerson) => itemId ? person.items.filter(x => x.itemId === itemId) : person.items;
  const holders = stock.people.filter(person => held(person).length > 0);
  const shown = (onlyHolders || itemId ? holders : stock.people).slice().sort((a, b) => itemId ? held(b)[0].quantity - held(a)[0].quantity
    : Number(b.items.length > 0) - Number(a.items.length > 0) || a.employeeName.localeCompare(b.employeeName, 'fi'));
  const total = itemId ? holders.reduce((sum, person) => sum + held(person)[0].quantity, 0) : 0;
  return <Stack gap="md">
    <Text c="dimmed">What each employee has now. Logging an item as taken adds it, and employees say on their phone what they used, returned or handed to a colleague.</Text>
    {stock.waiting.length > 0 && <section className="stock-waiting" aria-labelledby="stock-waiting">
      <h3 id="stock-waiting">Waiting to be confirmed ({stock.waiting.length})</h3>
      <ul>{stock.waiting.map(move => <li key={move.id}>
        <div><b>{move.employeeName} to {move.toEmployeeName}: {amount(move)}</b><p>Since {moveTime(move.atUtc)}{move.note ? `. ${move.note}` : ''}</p></div>
        <Group gap="xs">
          <Button variant="default" disabled={busy} aria-label={`Confirm ${amount(move)} for ${move.toEmployeeName}`} onClick={() => void settle(move, true)}>Confirm</Button>
          <Button variant="subtle" disabled={busy} aria-label={`Cancel ${amount(move)} for ${move.toEmployeeName}`} onClick={() => void settle(move, false)}>Cancel</Button>
        </Group></li>)}</ul>
    </section>}
    <Group align="end" gap="md">
      <Select label="Who has" placeholder="Any item" clearable data={[...items].map(([value, label]) => ({ value, label })).sort((a, b) => a.label.localeCompare(b.label, 'fi'))} value={itemId} onChange={setItemId} w={260} />
      {!itemId && <div className="key-figures" role="group" aria-label="Show employees">
        <button type="button" aria-pressed={!onlyHolders} onClick={() => setOnlyHolders(false)}><b>{stock.people.length}</b> Everyone</button>
        <button type="button" aria-pressed={onlyHolders} onClick={() => setOnlyHolders(true)}><b>{holders.length}</b> Have items</button>
      </div>}
      {itemId && <p className="stock-total" role="status">{holders.length ? <><b>{total} {held(holders[0])[0].unit}</b> with {holders.length} {holders.length === 1 ? 'person' : 'people'}</> : 'Nobody has this now.'}</p>}
    </Group>
    {shown.length === 0 && !itemId && <EmptyState>Nobody has counted items now.</EmptyState>}
    <ul className="supply-people" aria-label="Employees and their stock">
      {shown.map(person => <li key={person.employeeId} className="supply-person">
        <div><h3>{person.employeeName}</h3>{!person.isActive && <p data-late="true">Left, still has items</p>}</div>
        {held(person).length ? <ul className="supply-levels" aria-label={`Stock of ${person.employeeName}`}>
          {held(person).map(x => <li key={x.itemId}>{x.itemName}: <b>{x.quantity}</b> {x.unit}{x.waiting ? `, ${x.waiting} being handed over` : ''}</li>)}
        </ul> : <p className="supply-none">Nothing now</p>}
        <Button variant="default" aria-label={`Open stock of ${person.employeeName}`} onClick={() => setOpen(person)}>Open</Button>
      </li>)}
    </ul>
    {open && <PersonStock person={open} items={stock.items} onClose={() => setOpen(null)} onSaved={() => { setOpen(null); void load(); }} />}
  </Stack>;
}

/** One employee's counts, to correct after counting, with what happened before. */
function PersonStock({ person, items, onClose, onSaved }: { person: StockPerson; items: StockOverview['items']; onClose: () => void; onSaved: () => void }) {
  const rows = [...items, ...person.items.filter(x => items.every(y => y.id !== x.itemId)).map(x => ({ id: x.itemId, name: x.itemName, unit: x.unit }))];
  const has = (id: string) => person.items.find(x => x.itemId === id)?.quantity ?? 0;
  const [counts, setCounts] = useState<Record<string, number | string>>(() => Object.fromEntries(rows.map(x => [x.id, has(x.id)])));
  const [reason, setReason] = useState('');
  const [saving, setSaving] = useState(false);
  const [moves, setMoves] = useState<StockMove[] | null>(null);
  const [failed, setFailed] = useState(false);
  const load = useCallback(async () => { setFailed(false); try { setMoves(await officeStock.history(person.employeeId)); } catch { setFailed(true); } }, [person.employeeId]);
  useEffect(() => { void load(); }, [load]);
  const changed = rows.filter(x => counts[x.id] !== has(x.id));
  const valid = changed.length > 0 && changed.every(x => Number.isInteger(counts[x.id])) && reason.trim() !== '';

  async function save() {
    setSaving(true);
    try { await officeStock.set(person, changed.map(x => ({ itemId: x.id, quantity: Number(counts[x.id]) })), reason); showSuccess('Count saved.'); onSaved(); }
    catch (e) { showError(e instanceof Error ? e.message : 'The change was not saved. Try again.'); setSaving(false); }
  }

  return <Modal opened onClose={onClose} title={`Stock of ${person.employeeName}`} size="lg" closeButtonProps={{ 'aria-label': 'Close' }}>
    <Stack>
      <div className="stock-counts">{rows.map(x => <NumberInput key={x.id} label={`${x.name} (${x.unit})`} min={0} max={10000} allowDecimal={false} allowNegative={false} value={counts[x.id]} onChange={value => setCounts(current => ({ ...current, [x.id]: value }))} />)}</div>
      <TextInput label="Why does the count change?" placeholder="Given from the office, or counted again" maxLength={500} value={reason} onChange={event => setReason(event.currentTarget.value)} />
      <Group justify="flex-end">
        <Button variant="subtle" onClick={onClose}>Cancel</Button>
        <Button onClick={() => void save()} loading={saving} disabled={!valid}>Save count</Button>
      </Group>
      <section aria-labelledby="stock-history">
        <h3 id="stock-history" className="stock-heading">History</h3>
        {failed && <LoadError title="The history could not be loaded." onRetry={() => void load()} />}
        {!moves && !failed && <Loader size="sm" aria-label="Loading history" />}
        {moves?.length === 0 && <Text c="dimmed">Nothing has happened yet.</Text>}
        {moves && moves.length > 0 && <ul className="stock-history">{moves.map(move => <li key={move.id}><span>{moveText(move)}</span>
          <small>{moveTime(move.atUtc)}{move.kind === 'Corrected' && move.answeredByName ? ` by ${move.answeredByName}` : ''}{move.note ? `. ${move.note}` : ''}</small></li>)}</ul>}
      </section>
    </Stack>
  </Modal>;
}
