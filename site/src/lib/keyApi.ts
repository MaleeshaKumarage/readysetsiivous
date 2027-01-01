import { authorizedFetch } from './adminApi';

export type KeyPlace = 'Office' | 'Employee' | 'Customer' | 'Missing' | 'Retired';
export const KEY_OPENS = [
  { value: 'Apartment', label: 'Apartment' }, { value: 'Building', label: 'Building door or fob' }, { value: 'Storage', label: 'Storage room' },
  { value: 'Mailbox', label: 'Mailbox' }, { value: 'Other', label: 'Something else' },
];
export interface KeyEvent { atUtc: string; byName: string; what: string; reason?: string | null }
export interface ApartmentKey {
  id: string; version: string; companyId: string; companyName: string; branchId: string; branchName: string; address: string;
  /** The tag on the key ring, such as K-014. It never carries the address. */
  tag: string; number: string; opens: string; notes: string; place: KeyPlace;
  employeeId?: string | null; employeeName?: string | null; lastHolder?: string | null; history: KeyEvent[];
}
export interface KeyApartment { branchId: string; branchName: string; address: string; companyId: string; companyName: string }

async function read<T>(path: string, failure: string, init: RequestInit = {}, base = '/api/v1/admin/keys'): Promise<T> {
  const response = await authorizedFetch(`${base}${path}`, { cache: 'no-store', ...init });
  if (!response.ok) {
    const problem = await response.json().catch(() => ({}));
    throw new Error(problem.detail || problem.title || failure);
  }
  return response.json();
}

export const keyApi = {
  list: (companyId?: string) => read<ApartmentKey[]>(companyId ? `?companyId=${encodeURIComponent(companyId)}` : '', 'Keys could not be loaded.'),
  apartments: () => read<KeyApartment[]>('/apartments', 'Apartments could not be loaded.'),
  add: (body: { branchId: string; numbers: string[]; opens: string; place: 'Office' | 'Customer'; notes: string }) =>
    read<ApartmentKey[]>('', 'The keys were not added. Try again.', { method: 'POST', body: JSON.stringify(body) }),
  edit: (key: ApartmentKey, body: { number: string; opens: string; notes: string }) =>
    read<ApartmentKey>(`/${key.id}`, 'The key was not saved. Try again.', { method: 'PUT', body: JSON.stringify({ version: key.version, ...body }) }),
  move: (key: ApartmentKey, place: KeyPlace, extra: { employeeId?: string; reason?: string } = {}) =>
    read<ApartmentKey>(`/${key.id}/move`, 'The change was not saved. Try again.', { method: 'POST', body: JSON.stringify({ version: key.version, place, ...extra }) }),
};

/** A key as the employee who has it sees it. */
export interface MyKey { id: string; version: string; branchName: string; address: string; tag: string; number: string; opens: string }
export const myKeyApi = {
  mine: () => read<MyKey[]>('', 'Your keys could not be loaded.', {}, '/api/v1/me/keys'),
  /** Says a key is back at the office or missing; answers with the keys the employee still has. */
  move: (key: MyKey, place: 'Office' | 'Missing', reason?: string) =>
    read<MyKey[]>(`/${key.id}/move`, 'The change was not saved. Try again.', { method: 'POST', body: JSON.stringify({ version: key.version, place, reason: reason ?? null }) }, '/api/v1/me/keys'),
};

/** Where a key is, in words. */
export const keyWhere = (key: Pick<ApartmentKey, 'place' | 'employeeName'>) =>
  key.place === 'Office' ? 'In the office' : key.place === 'Employee' ? `With ${key.employeeName ?? 'an employee'}` : key.place === 'Customer' ? 'With the customer' : key.place === 'Missing' ? 'Missing' : 'Retired';
export const keyOpens = (key: Pick<ApartmentKey, 'opens'>) => KEY_OPENS.find(option => option.value === key.opens)?.label ?? key.opens;
/** "3 keys, 1 missing" */
export function keyCount(keys: ApartmentKey[]) {
  const missing = keys.filter(key => key.place === 'Missing').length;
  return `${keys.length} ${keys.length === 1 ? 'key' : 'keys'}${missing ? `, ${missing} missing` : ''}`;
}
