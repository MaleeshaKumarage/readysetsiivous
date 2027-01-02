import { authorizedFetch } from './adminApi';

export interface StockLine { itemId: string; itemName: string; unit: string; quantity: number;
  /** How many of these are in a handover that nobody has confirmed yet. */
  waiting: number }
export interface StockMove { id: string; version: string; kind: 'Taken' | 'Handover' | 'Used' | 'Returned' | 'Corrected'; status: 'Done' | 'Waiting' | 'Declined' | 'Cancelled';
  itemName: string; unit: string; quantity: number; before: number | null; employeeId: string; employeeName: string; toEmployeeId: string | null; toEmployeeName: string | null;
  locationName: string | null; note: string; atUtc: string; answeredByName: string | null; answeredUtc: string | null }
export interface StockPerson { employeeId: string; employeeName: string; isActive: boolean; version: string; items: StockLine[] }
export interface StockOverview { items: { id: string; name: string; unit: string }[]; people: StockPerson[]; waiting: StockMove[] }
export interface MyStock { enabled: boolean; version: string; items: StockLine[]; incoming: StockMove[]; outgoing: StockMove[]; history: StockMove[] }

async function call<T>(path: string, failure: string, method = 'GET', body?: object): Promise<T> {
  const response = await authorizedFetch(path, { cache: 'no-store', method, ...(body ? { body: JSON.stringify(body) } : {}) });
  if (!response.ok) {
    const problem = await response.json().catch(() => ({}));
    throw new Error(problem.detail || problem.title || failure);
  }
  return response.json();
}

const OFFICE = '/api/v1/admin/employee-stock', MINE = '/api/v1/me/stock', NOT_SAVED = 'The change was not saved. Try again.';

export const officeStock = {
  overview: () => call<StockOverview>(OFFICE, 'Stock could not be loaded.'),
  history: (employeeId: string) => call<StockMove[]>(`${OFFICE}/${employeeId}/history`, 'The history could not be loaded.'),
  set: (person: StockPerson, items: { itemId: string; quantity: number }[], reason: string) =>
    call<StockPerson>(`${OFFICE}/${person.employeeId}`, NOT_SAVED, 'PUT', { version: person.version, items, reason }),
  settle: (move: StockMove, received: boolean) => call<StockOverview>(`${OFFICE}/handovers/${move.id}/answer`, NOT_SAVED, 'POST', { version: move.version, received }),
};

export const myStock = {
  get: () => call<MyStock>(MINE, 'Your stock could not be loaded.'),
  colleagues: () => call<{ id: string; name: string }[]>(`${MINE}/colleagues`, 'Your colleagues could not be loaded.'),
  use: (version: string, itemId: string, quantity: number, note: string) => call<MyStock>(`${MINE}/use`, NOT_SAVED, 'POST', { version, itemId, quantity, note }),
  giveBack: (version: string, itemId: string, quantity: number, note: string, locationId: string) => call<MyStock>(`${MINE}/return`, NOT_SAVED, 'POST', { version, itemId, quantity, note, locationId }),
  handOver: (version: string, itemId: string, quantity: number, note: string, employeeId: string) => call<MyStock>(`${MINE}/handovers`, NOT_SAVED, 'POST', { version, itemId, quantity, note, employeeId }),
  answer: (move: StockMove, received: boolean) => call<MyStock>(`${MINE}/handovers/${move.id}/answer`, NOT_SAVED, 'POST', { version: move.version, received }),
  cancel: (move: StockMove) => call<MyStock>(`${MINE}/handovers/${move.id}/cancel`, NOT_SAVED, 'POST', { version: move.version }),
};

/** "10 sets of Bed linen" */
export const amount = (x: { quantity: number; unit: string; itemName: string }) => `${x.quantity} ${x.unit} of ${x.itemName}`;
/** One line of history that reads the same for the office and the employee. */
export function moveText(move: StockMove): string {
  switch (move.kind) {
    case 'Taken': return `${move.employeeName} took ${amount(move)} from ${move.locationName}`;
    case 'Used': return `${move.employeeName} used ${amount(move)}`;
    case 'Returned': return `${move.employeeName} returned ${amount(move)} to ${move.locationName}`;
    case 'Corrected': return `Office changed ${move.itemName} from ${move.before} to ${move.quantity} ${move.unit}`;
    default: return move.status === 'Done' ? `${move.employeeName} gave ${amount(move)} to ${move.toEmployeeName}`
      : `${move.employeeName} offered ${amount(move)} to ${move.toEmployeeName}: ${move.status === 'Waiting' ? 'waiting' : move.status === 'Declined' ? 'not received' : 'cancelled'}`;
  }
}
export const moveTime = (iso: string) => new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Helsinki' }).format(new Date(iso));

/** The Inventory view a reminder asked for, so it opens there and not on the first tab. */
export type InventoryView = 'supplies' | 'stock' | 'log' | 'request';
let askedView: InventoryView | null = null;
export const askInventoryView = (view: InventoryView | null) => { askedView = view; };
export const askedInventoryView = () => askedView;
