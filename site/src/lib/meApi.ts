import { authorizedFetch } from './adminApi';

async function clockRequest(path: string, body: unknown): Promise<QualityCycleForm> {
  const response = await authorizedFetch(path, { method: 'POST', body: JSON.stringify(body) });
  if (!response.ok) {
    const problem = await response.json().catch(() => ({}));
    throw new Error(problem.detail || (response.status === 403 ? 'Your access or work order assignment changed. Refresh your work orders or contact your tenant administrator.' : problem.title) || 'Please retry.');
  }
  return await response.json() as QualityCycleForm;
}

export interface QualityCycleFormItem {
  itemText: string;
  isChecked: boolean;
}

export interface QualityCycleForm {
  id: string;
  shiftId: string;
  shiftName: string;
  employeeId: string;
  employeeName: string;
  templateId: string;
  templateTitle: string;
  shiftOccurrenceUtc: string;
  shiftOccurrenceEndUtc: string;
  token: string;
  items: QualityCycleFormItem[];
  photoUrls: string[];
  photos?: import('./shiftPhotos').ShiftPhoto[];
  cleanerNotes?: string | null;
  isSubmitted: boolean;
  submittedUtc?: string | null;
  startedAtUtc?: string | null;
  endedAtUtc?: string | null;
  createdUtc: string;
}

export interface MyShiftOccurrence {
  shiftId: string;
  shiftName: string;
  startUtc: string;
  endUtc: string;
  timeZoneId: string;
  form: QualityCycleForm | null;
  isDeleted?: boolean;
  // On a property's main visit shift: the visit's number and where it came from ("AdminPanel" or "PartnerPortal").
  visitNumber?: number | null;
  visitSource?: string | null;
  // "Normal", "Deep" or "SuperDeep" on a main-shift visit; null on other shifts.
  cleaningType?: string | null;
  // Visit instructions from the request or shift. Shown before the employee starts.
  notes?: string | null;
  // Photo sections the partner requires. The visit cannot end until each has a photo.
  requiredPhotoLabels?: string[] | null;
  // How to get in and who to call, from the partner's account setup. Shown before the employee starts.
  accessInstructions?: string | null;
  contactName?: string | null;
  contactPhone?: string | null;
}

export type ShiftCalendarView = 'past' | 'today' | 'future';
export interface MyShiftCalendar {
  occurrences: MyShiftOccurrence[];
  timeZoneId: string;
  fromLocalDate: string;
  toLocalDate: string;
}

export interface WorkPreferences { autoAcceptWork: boolean }
export interface SelfIdentity { realm: string; employee?: { id: string; role: string; isActive: boolean; identitySyncPending?: boolean } | null }
export function supportsWorkPreferences(identity: SelfIdentity): boolean {
  const employee = identity.employee;
  return Boolean(employee?.isActive && !employee.identitySyncPending && ['employee', 'manager', 'admin'].includes(employee.role));
}
async function workPreferences(method: 'GET' | 'PUT', value?: boolean): Promise<WorkPreferences> {
  const response = await authorizedFetch('/api/v1/me/work-preferences', { method, cache: 'no-store', ...(method === 'PUT' ? { body: JSON.stringify({ autoAcceptWork: value }) } : {}) });
  if (!response.ok) {
    const problem = await response.json().catch(() => ({}));
    throw new Error(problem.detail || problem.title || 'Could not confirm work preferences. Please retry.');
  }
  const data = await response.json();
  if (typeof data.autoAcceptWork !== 'boolean') throw new Error('Could not confirm work preferences. Please retry.');
  return data;
}
export const meApi = {
  workPreferences: () => workPreferences('GET'),
  saveWorkPreferences: (autoAcceptWork: boolean) => workPreferences('PUT', autoAcceptWork),
  calendar: async (view: ShiftCalendarView, cursor?: string, from?: string, to?: string): Promise<MyShiftCalendar> => {
    const query = new URLSearchParams({ view });
    if (cursor) query.set('cursor', cursor);
    if (from) query.set('from', from);
    if (to) query.set('to', to);
    const response = await authorizedFetch(`/api/v1/me/shifts/calendar?${query}`, { cache: 'no-store' });
    if (!response.ok) {
      const problem = await response.json().catch(() => ({}));
      throw new Error(problem.detail || (response.status === 403 ? 'Your access changed. Contact your tenant administrator.' : 'Could not load your work orders. Please retry.'));
    }
    return await response.json() as MyShiftCalendar;
  },
  myShifts: async (from?: string, to?: string): Promise<MyShiftOccurrence[]> => {
    const q = new URLSearchParams();
    if (from) q.set('from', from);
    if (to) q.set('to', to);
    const suffix = q.toString();
    const response = await authorizedFetch(`/api/v1/me/shifts${suffix ? `?${suffix}` : ''}`, { cache: 'no-store' });
    if (!response.ok) throw new Error('Could not load your assigned work orders.');
    return await response.json() as MyShiftOccurrence[];
  },

  startShift: (shiftId: string, occurrenceStartUtc: string, occurrenceEndUtc: string) =>
    clockRequest(`/api/v1/me/shifts/${shiftId}/start`, {
      occurrenceStartUtc,
      occurrenceEndUtc,
    }),

  endForm: (formId: string, items: QualityCycleFormItem[], photos?: import('./shiftPhotos').ShiftPhoto[], cleanerNotes?: string) =>
    clockRequest(`/api/v1/me/quality-cycle/${formId}/end`, {
      items,
      photos,
      cleanerNotes,
    }),
};
