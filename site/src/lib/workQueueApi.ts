import {
  adminBookings, adminBranchVisits, adminCompanies, adminEmployees, adminGetList, adminSendJsonResult, adminShifts, adminTenant, adminWorkQueue,
  authorizedFetch, occurrenceRequest, type AdminJsonResult, type Booking, type BranchVisit, type EmployeeDaySchedule, type Employee, type ShiftOccurrence,
  type ShiftOccurrenceExceptionInput, type VisitAssigneesInput, type VisitAssignmentResult, type WorkQueuePage, type WorkQueueSource, type WorkQueueView,
} from './adminApi';
import { staffPartnerApi } from './partnerApi';

export type WorkQueueRole = 'admin' | 'manager';
type PageParams = { view: WorkQueueView; source: WorkQueueSource; q?: string; from?: string; to?: string; assignee?: string; skip: number; take: number };

/** What the Work queue reads and changes, for the signed-in role. Managers use their own routes and never see bookings. */
export interface WorkQueueApi {
  role: WorkQueueRole;
  /** Where assigned work shows: the Scheduler for administrators; managers have none. */
  scheduler: { href: string; name: string } | null;
  page: (params: PageParams) => Promise<WorkQueuePage | null>;
  timeZone: () => Promise<string | null>;
  employees: () => Promise<Employee[] | null>;
  companies: () => Promise<{ id: string; name: string; isPartnerEnabled?: boolean }[] | null>;
  partner: ReturnType<typeof staffPartnerApi>;
  saveOccurrenceException: (shiftId: string, fields: ShiftOccurrenceExceptionInput) => Promise<ShiftOccurrence>;
  setVisitAssignees: (shiftId: string, fields: VisitAssigneesInput) => Promise<VisitAssignmentResult>;
  cancelVisit: (shiftId: string, visitId: string, body: { status: number; reason: string }) => Promise<ShiftOccurrence>;
  setExtraVisitEmployee: (shiftId: string, visitId: string, employeeId: string | null, offerRevision: number) => Promise<AdminJsonResult<BranchVisit>>;
  employeeSchedule: (fromDate: string, toDate: string) => Promise<EmployeeDaySchedule[] | null>;
  /** Public bookings: administrators only. */
  bookings: null | {
    detail: (id: string) => Promise<Booking | null>;
    list: (query: string) => Promise<Booking[] | null>;
    assign: (id: string, employeeId: string) => Promise<boolean>;
    confirm: (id: string) => Promise<boolean>;
    cancel: (id: string) => Promise<boolean>;
  };
}

const adminQueue: WorkQueueApi = {
  role: 'admin',
  scheduler: { href: '/admin/shifts/scheduler/', name: 'the Scheduler' },
  page: adminWorkQueue.page,
  timeZone: async () => (await adminTenant.get())?.timeZoneId ?? null,
  employees: () => adminEmployees.list(),
  companies: () => adminCompanies.listAll(),
  partner: staffPartnerApi('admin'),
  saveOccurrenceException: adminShifts.saveOccurrenceException,
  setVisitAssignees: adminShifts.setVisitAssignees,
  cancelVisit: adminShifts.cancelVisit,
  setExtraVisitEmployee: adminBranchVisits.setEmployee,
  employeeSchedule: adminShifts.employeeSchedule,
  bookings: { detail: adminBookings.detail, list: query => adminBookings.list(query), assign: adminBookings.assign, confirm: adminBookings.confirm, cancel: adminBookings.cancel },
};

async function managerRead<T>(path: string): Promise<T | null> {
  try {
    const response = await authorizedFetch(`/api/v1/manager${path}`, { cache: 'no-store' });
    return response.ok ? await response.json() as T : null;
  } catch { return null; }
}

const managerQueue: WorkQueueApi = {
  role: 'manager',
  scheduler: null,
  page: async params => {
    const qs = new URLSearchParams({ view: params.view, source: params.source, skip: String(params.skip), take: String(params.take) });
    if (params.assignee === 'unassigned') qs.set('unassigned', 'true'); else if (params.assignee) qs.set('assignee', params.assignee);
    if (params.q) qs.set('q', params.q);
    if (params.from) qs.set('from', params.from);
    if (params.to) qs.set('to', params.to);
    const page = await managerRead<WorkQueuePage>(`/work-queue?${qs.toString()}`);
    return page && Array.isArray(page.items) && Number.isInteger(page.total) && page.total >= 0 && page.counts ? page : null;
  },
  timeZone: async () => (await managerRead<{ timeZoneId: string }>('/time-zone'))?.timeZoneId ?? null,
  // The manager roster holds active work-role staff only, without e-mail, pay or notes.
  employees: async () => {
    const roster = await managerRead<Omit<Employee, 'role' | 'email' | 'certifications'>[]>('/employees');
    return Array.isArray(roster) ? roster.map(e => ({ ...e, role: 'employee', email: '', certifications: [], skills: e.skills ?? [], serviceAreas: e.serviceAreas ?? [], defaultHours: e.defaultHours ?? {} })) : null;
  },
  companies: async () => {
    const all: { id: string; name: string; isPartnerEnabled: boolean }[] = [];
    for (let skip = 0; ; skip += 100) {
      const page = await managerRead<{ items: { id: string; name: string; isPartnerEnabled: boolean }[]; total: number }>(`/companies?skip=${skip}&take=100`);
      if (!page || !Array.isArray(page.items) || !Number.isInteger(page.total)) return null;
      all.push(...page.items);
      if (skip + 100 >= page.total || page.items.length === 0) return all;
    }
  },
  partner: staffPartnerApi('manager'),
  saveOccurrenceException: (shiftId, fields) => occurrenceRequest(`/api/v1/manager/shifts/${shiftId}/occurrence-exceptions`, 'PUT', fields),
  setVisitAssignees: (shiftId, fields) => occurrenceRequest(`/api/v1/manager/shifts/${shiftId}/visit-assignees`, 'PUT', fields),
  cancelVisit: (shiftId, visitId, body) => occurrenceRequest(`/api/v1/manager/shifts/${shiftId}/visits/${visitId}/cancel`, 'POST', body),
  setExtraVisitEmployee: (shiftId, visitId, employeeId, offerRevision) =>
    adminSendJsonResult<BranchVisit>(`/api/v1/manager/branch-visits/shifts/${shiftId}/visits/${visitId}/employee`, 'PUT', { employeeId, offerRevision }),
  employeeSchedule: (fromDate, toDate) =>
    adminGetList<EmployeeDaySchedule>(`/api/v1/manager/shifts/employee-schedule?from=${fromDate}T00:00:00Z&to=${toDate}T00:00:00Z`, false),
  bookings: null,
};

export const workQueueApi = (role: WorkQueueRole): WorkQueueApi => role === 'manager' ? managerQueue : adminQueue;
