import { authorizedFetch } from './adminApi';

export type SupplyLevel = 'Enough' | 'Low' | 'Out';
export const SUPPLY_LEVELS: SupplyLevel[] = ['Enough', 'Low', 'Out'];
export interface EmployeeSupply { itemId: string; itemName: string; unit: string; level: SupplyLevel;
  /** The status of the open supply request that already asks for this item. */
  request: 'Requested' | 'Approved' | null }
export interface EmployeeSupplies { employeeId: string; employeeName: string; version: string; tracked: boolean; items: EmployeeSupply[];
  checkedUtc: string | null;
  /** A week since the last check, or none yet. */
  checkDue: boolean;
  /** Two weeks without a check, so the office should ask. */
  checkLate: boolean }

async function read<T>(path: string, failure: string, init: RequestInit = {}): Promise<T> {
  const response = await authorizedFetch(path, { cache: 'no-store', ...init });
  if (!response.ok) {
    const problem = await response.json().catch(() => ({}));
    throw new Error(problem.detail || problem.title || failure);
  }
  return response.json();
}

export const employeeSupplyApi = {
  list: () => read<EmployeeSupplies[]>('/api/v1/admin/employee-supplies', 'Employee supplies could not be loaded.'),
  set: (employee: EmployeeSupplies, tracked: boolean, itemIds: string[]) =>
    read<EmployeeSupplies>(`/api/v1/admin/employee-supplies/${employee.employeeId}`, 'The change was not saved. Try again.',
      { method: 'PUT', body: JSON.stringify({ version: employee.version, tracked, itemIds }) }),
};

export const mySupplies = {
  get: () => read<EmployeeSupplies>('/api/v1/me/supplies', 'Your supplies could not be loaded.'),
  check: (version: string, items: { itemId: string; level: SupplyLevel; quantity: number | null }[]) =>
    read<EmployeeSupplies>('/api/v1/me/supplies/check', 'Your check was not sent. Try again.', { method: 'POST', body: JSON.stringify({ version, items }) }),
};

export const checkedText = (iso: string) => new Intl.DateTimeFormat('en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'Europe/Helsinki' }).format(new Date(iso));
