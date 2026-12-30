import { expect, type Page } from '@playwright/test';
import { setupAdminMocks } from './admin-helpers';

// A Scheduler fixture shaped like the design canvas: Anna, Ville and Minna on Tuesday 15 January 2030.
// Times are Europe/Helsinki, UTC+2 in January.
export const headers = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Methods': 'GET,PUT,POST,OPTIONS', 'Access-Control-Allow-Headers': 'Authorization,Content-Type' };
export const DAY = '2030-01-15';
export const PAST = '2030-01-14';

const hours = (start: string, end: string) => Object.fromEntries(['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday'].map(day => [day, { start, end }]));
const visit = (fields: Record<string, unknown>) => ({ status: null, originalStartUtc: null, extraExceptionId: null, exceptionId: null, visitEmployeeId: null,
  assignmentVersion: null, isBranchMain: false, isPartnerBooking: false, moveLockReason: null, reassignLockReason: null, ...fields });

export type SchedulerState = {
  calendarCalls: string[]; scheduleCalls: string[]; saved: { method: string; path: string; body: any }[];
  workSaved: boolean; failWork: number; failVisit: boolean; failOffer: boolean;
  keyRequests: Record<string, unknown>[]; failKeys: boolean; newWorkOrders: Record<string, unknown>[];
  // Cleaning type per shift, as saved from the visit panel.
  cleaning: Record<string, string>;
  // Shifts whose visit on DAY was cancelled from the panel; they leave the schedule until restored.
  cancelled: string[]; failCancel: boolean;
};

export async function setupScheduler(page: Page, options: { calendar?: boolean; query?: string; thirdOverlap?: boolean; offered?: boolean; partner?: boolean; moved?: boolean } = {}) {
  await setupAdminMocks(page);
  const state: SchedulerState = { calendarCalls: [], scheduleCalls: [], saved: [], workSaved: false, failWork: 0, failVisit: false, failOffer: false, keyRequests: [], failKeys: false, newWorkOrders: [], cleaning: {}, cancelled: [], failCancel: false };
  const calendar = options.calendar ?? true;
  await page.route(/\/api\/v1\/me$/, route => route.fulfill({ headers, json: { realm: 'readysetsiivous', roles: [JSON.stringify({ roles: ['admin'] })], canUseShiftCalendar: calendar, employee: null } }));
  await page.route(/\/api\/v1\/admin\//, route => {
    const request = route.request(); const url = new URL(request.url()); const path = url.pathname;
    if (request.method() === 'OPTIONS') return route.fulfill({ status: 200, headers });
    if (request.method() !== 'GET') {
      // Photo uploads are multipart, not JSON.
      let body: any = null; try { body = request.postDataJSON(); } catch { body = null; }
      state.saved.push({ method: request.method(), path, body });
      if (path.endsWith('/calendar/work-time')) {
        if (state.failWork) return route.fulfill({ status: state.failWork, headers, json: { detail: 'Work times changed. Reload the calendar before saving.' } });
        state.workSaved = true; return route.fulfill({ headers, json: { id: 'work' } });
      }
      // Hietaniemi office Oy has a deep cleaning price; Virtanen Oy has none, so the server refuses Deep for it.
      const cleaningType = path.match(/\/branch-visits\/shifts\/([^/]+)\/cleaning-type$/);
      if (cleaningType) {
        if ((body.cleaningType === 'Deep' || body.cleaningType === 'SuperDeep') && cleaningType[1] !== 'hietaniemi')
          return route.fulfill({ status: 409, headers, json: { detail: 'Virtanen Oy has no deep cleaning price yet. Set it on the company\'s page under Deep cleaning price, then mark the visit Deep.' } });
        state.cleaning[cleaningType[1]] = body.cleaningType;
        return route.fulfill({ headers, json: { shiftId: cleaningType[1], startUtc: body.startUtc, cleaningType: body.cleaningType } });
      }
      // Cancelling: a visit added by hand by its id, a scheduled visit as a change to its date. Undo restores or removes it.
      const manualCancel = path.match(/\/admin\/shifts\/([^/]+)\/visits\/([^/]+)\/(cancel|restore)$/);
      const occurrence = path.match(/\/admin\/shifts\/([^/]+)\/occurrence-exceptions(?:\/([^/]+))?$/);
      if (manualCancel || (occurrence && (request.method() === 'DELETE' || body?.status === 2 || body?.status === 3 || body?.reason === 'Undo in the scheduler'))) {
        const shiftId = (manualCancel ?? occurrence)![1];
        const cancelling = manualCancel ? manualCancel[3] === 'cancel' : request.method() === 'PUT' && body.status !== 1;
        if (cancelling && state.failCancel) return route.fulfill({ status: 409, headers, json: { detail: 'Activate the work order before changing its visits.' } });
        state.cancelled = cancelling ? [...state.cancelled, shiftId] : state.cancelled.filter(id => id !== shiftId);
        if (request.method() === 'DELETE') return route.fulfill({ status: 204, headers });
        return route.fulfill({ headers, json: { shiftId, exceptionId: manualCancel ? manualCancel[2] : body.id ?? `exc-${shiftId}`, startUtc: body?.startUtc, endUtc: body?.endUtc } });
      }
      if (path.endsWith('/calendar/work-photos')) return route.fulfill({ headers, json: { id: 'photos' } });
      // Offering a waiting visit to someone else: Ville accepts work automatically, anyone else gets an offer.
      if (/\/branch-visits\/shifts\/[^/]+\/visits\/[^/]+\/employee$/.test(path)) {
        if (state.failOffer) return route.fulfill({ status: 409, headers, json: { detail: 'The visit was offered to someone else. Reload and try again.' } });
        return route.fulfill({ headers, json: { id: 'offer-1', shiftId: 'toolo', status: body.employeeId === 'ville' ? 'Assigned' : 'Offered', offerRevision: (body.offerRevision ?? 0) + 1,
          employeeId: body.employeeId === 'ville' ? 'ville' : null, offeredEmployeeId: body.employeeId === 'ville' ? null : body.employeeId } });
      }
      const keyAction = path.match(/\/partner\/key-requests\/([^/]+)\/(complete|photos)$/);
      if (keyAction) {
        const item = state.keyRequests.find(entry => entry.id === keyAction[1])!;
        if (keyAction[2] === 'complete') Object.assign(item, { status: 'Completed', completedUtc: `${DAY}T12:00:00Z` });
        else item.photos = [...(item.photos as unknown[]), { id: `photo-${(item.photos as unknown[]).length + 1}`, sizeBytes: 10, uploadedUtc: `${DAY}T12:00:00Z` }];
        item.revision = (item.revision as number) + 1;
        return route.fulfill({ headers, json: item });
      }
      if (path.endsWith('/partner/key-requests')) {
        // 10:00 local in January is 08:00 UTC: the stored request carries its time like the real API.
        const item = { id: 'key-1', revision: 1, companyId: 'c', branchId: body.branchId, branchName: 'Helsinki showroom', kind: body.kind, date: body.date,
          notes: body.notes, feeNet: 20, vatRatePercent: 25.5, status: 'Requested', cancellationReason: null, assignedEmployeeId: body.employeeId,
          assignedEmployeeName: 'Anna Korhonen', photos: [], startUtc: `${body.date}T${String(Number(body.startTime.slice(0, 2)) - 2).padStart(2, '0')}${body.startTime.slice(2)}:00Z`,
          endUtc: `${body.date}T${String(Number(body.endTime.slice(0, 2)) - 2).padStart(2, '0')}${body.endTime.slice(2)}:00Z` };
        state.keyRequests.push(item);
        return route.fulfill({ headers, json: item });
      }
      if (path.endsWith('/branch-visits')) {
        if (state.failVisit) return route.fulfill({ status: 409, headers, json: { detail: 'Anna Korhonen already has a visit at this time.' } });
        return route.fulfill({ headers, json: { id: 'new-visit', shiftId: 'kallio', branchId: 'kallio-branch', number: 4, startUtc: `${DAY}T06:00:00Z`, endUtc: `${DAY}T07:00:00Z` } });
      }
      return route.fulfill({ headers, json: {} });
    }
    if (path.endsWith('/shifts/employee-schedule')) {
      state.scheduleCalls.push(url.searchParams.get('from')!.slice(0, 10));
      const live = (rows: { employeeId: string; localDay: string; visits: Record<string, unknown>[] }[]) =>
        rows.map(row => ({ ...row, visits: row.visits.filter(item => !state.cancelled.includes(item.shiftId as string)) }));
      return route.fulfill({ headers, json: live([
        { employeeId: 'anna', localDay: `${PAST}T00:00:00`, visits: [visit({ shiftId: 'kallio', shiftName: 'Kallio, Lindqvist flat', startUtc: `${PAST}T06:00:00Z`, endUtc: `${PAST}T09:00:00Z`,
          companyName: 'Virtanen Oy', branchName: 'Kallio', workStatus: 'completed', visitNumber: 3, checklistDone: 12, checklistTotal: 12, assigneeIds: ['anna'], rosterVersion: 'r-kallio',
          isBranchMain: true, moveLockReason: 'Started or completed work cannot be moved or reassigned.' })] },
        { employeeId: 'anna', localDay: `${DAY}T00:00:00`, visits: [
          ...(options.offered ? [visit({ shiftId: 'toolo', shiftName: 'Töölö, move-out', startUtc: `${DAY}T11:00:00Z`, endUtc: `${DAY}T13:00:00Z`, companyName: 'Aurora clinic',
            branchName: 'Töölö', workStatus: 'Offered', status: 4, exceptionId: 'offer-1', extraExceptionId: 'offer-1', visitNumber: 2, isBranchMain: true, assigneeIds: [],
            offerPending: true, offerRevision: 2, moveLockReason: 'Waiting for the employee to accept. Drag it to another employee to offer it to them instead.' })] : []),
          visit({ shiftId: 'espoo', shiftName: 'Espoo, weekly clean', startUtc: `${DAY}T07:00:00Z`, endUtc: `${DAY}T10:00:00Z`,
          companyName: 'Virtanen Oy', branchName: 'Espoo', workStatus: 'in-progress', checklistDone: 4, checklistTotal: 10, assigneeIds: ['anna'], rosterVersion: 'r-espoo',
          moveLockReason: 'Started or completed work cannot be moved or reassigned.' })] },
        { employeeId: 'ville', localDay: `${DAY}T00:00:00`, visits: [
          visit({ shiftId: 'hietaniemi', shiftName: 'Hietaniemi office', startUtc: `${DAY}T08:00:00Z`, endUtc: `${DAY}T12:00:00Z`, companyName: 'Hietaniemi office Oy', branchName: 'Hietaniemi',
            companyId: 'hietaniemi-oy', cleaningType: state.cleaning.hietaniemi ?? 'Normal', workStatus: 'scheduled', visitNumber: 1, checklistDone: 0, checklistTotal: 9, assigneeIds: ['ville'], rosterVersion: 'r-hieta' }),
          visit({ shiftId: 'kallio-ville', shiftName: 'Kallio, Ville R.', startUtc: `${DAY}T10:00:00Z`, endUtc: `${DAY}T12:00:00Z`, companyName: 'Virtanen Oy', branchName: 'Kallio',
            ...(options.partner ? { isPartnerBooking: true, isBranchMain: true } : {}),
            // Moved from 11:00 to 12:00 local: it already has a change record for its date.
            ...(options.moved ? { status: 1, exceptionId: 'moved-1', originalStartUtc: `${DAY}T09:00:00Z`, visitEmployeeId: 'ville' } : {}),
            companyId: 'virtanen', cleaningType: state.cleaning['kallio-ville'] ?? 'Normal', workStatus: 'scheduled', assigneeIds: ['ville'], rosterVersion: 'r-kv' }),
          ...(options.thirdOverlap ? [visit({ shiftId: 'third', shiftName: 'Third overlapping clean with a long property name', startUtc: `${DAY}T09:00:00Z`, endUtc: `${DAY}T11:00:00Z`,
            companyName: 'Virtanen Oy', branchName: 'Töölö', workStatus: 'scheduled', assigneeIds: ['ville'], rosterVersion: 'r-third' })] : [])] },
        { employeeId: 'minna', localDay: `${DAY}T00:00:00`, visits: [visit({ shiftId: 'espoo-minna', shiftName: 'Espoo, weekly clean', startUtc: `${DAY}T05:30:00Z`, endUtc: `${DAY}T07:30:00Z`,
          companyName: 'Virtanen Oy', branchName: 'Espoo', workStatus: 'needs-action', visitNumber: 3, visitNotes: 'Not started. Call the assignee.', assigneeIds: ['minna'], rosterVersion: 'r-em' })] },
      ]) });
    }
    if (path.endsWith('/shifts/overlap-audit')) return route.fulfill({ headers, json: [{ employeeId: 'ville',
      earlier: { shiftId: 'hietaniemi', shiftName: 'Hietaniemi office', startUtc: `${DAY}T08:00:00Z`, endUtc: `${DAY}T12:00:00Z` },
      later: { shiftId: 'kallio-ville', shiftName: 'Kallio, Ville R.', startUtc: `${DAY}T10:00:00Z`, endUtc: `${DAY}T12:00:00Z` } }] });
    if (path.endsWith('/shifts/calendar')) {
      const date = url.searchParams.get('date')!;
      state.calendarCalls.push(date);
      const person = (employeeId: string, name: string, extra: Record<string, unknown> = {}) => ({ employeeId, name, status: 'Not started', actualStartUtc: null, actualEndUtc: null,
        hours: null, version: null, canRecord: date < DAY, review: null, ...extra });
      const occurrences = date === PAST ? [{ shiftId: 'kallio', shiftName: 'Kallio, Lindqvist flat', companyName: 'Virtanen Oy', branchName: 'Kallio', startUtc: `${PAST}T06:00:00Z`, endUtc: `${PAST}T09:00:00Z`,
        exceptionId: null, cancelled: false, ambiguous: false, needsReview: false,
        assignees: [person('anna', 'Anna Korhonen', state.workSaved
          ? { status: 'Recorded', actualStartUtc: `${PAST}T06:15:00Z`, actualEndUtc: `${PAST}T09:00:00Z`, hours: 2.75, version: 'v-2' }
          : { status: 'Recorded', actualStartUtc: `${PAST}T06:05:00Z`, actualEndUtc: `${PAST}T09:02:00Z`, hours: 2.95, version: 'v-1' })] }]
        : date === DAY ? [
          { shiftId: 'espoo', shiftName: 'Espoo, weekly clean', companyName: 'Virtanen Oy', branchName: 'Espoo', startUtc: `${DAY}T07:00:00Z`, endUtc: `${DAY}T10:00:00Z`, exceptionId: null,
            cancelled: false, ambiguous: false, needsReview: true, assignees: [person('anna', 'Anna Korhonen', { status: 'Started', actualStartUtc: `${DAY}T07:02:00Z`,
              review: { kind: 'missing-completion', label: 'Started but never ended' } })] },
          { shiftId: 'hietaniemi', shiftName: 'Hietaniemi office', companyName: 'Hietaniemi office Oy', branchName: 'Hietaniemi', startUtc: `${DAY}T08:00:00Z`, endUtc: `${DAY}T12:00:00Z`, exceptionId: null,
            cancelled: false, ambiguous: false, needsReview: false, assignees: [person('ville', 'Ville Rantanen')] },
          { shiftId: 'espoo-minna', shiftName: 'Espoo, weekly clean', companyName: 'Virtanen Oy', branchName: 'Espoo', startUtc: `${DAY}T05:30:00Z`, endUtc: `${DAY}T07:30:00Z`, exceptionId: null,
            cancelled: false, ambiguous: false, needsReview: true, assignees: [person('minna', 'Minna Salo', { review: { kind: 'missing-completion', label: 'No start or end recorded' },
              // Today's visit whose scheduled end has passed: the server lets work times be recorded.
              canRecord: true })] },
          { shiftId: 'showroom', shiftName: 'Helsinki showroom', companyName: 'Virtanen Oy', branchName: 'Helsinki showroom', startUtc: `${DAY}T13:00:00Z`, endUtc: `${DAY}T14:00:00Z`, exceptionId: 'cancelled-1',
            cancelled: true, ambiguous: false, needsReview: false, assignees: [person('minna', 'Minna Salo')] },
        ] : [];
      return route.fulfill({ headers, json: { date, today: DAY, timeZoneId: 'Europe/Helsinki', occurrences } });
    }
    if (path.endsWith('/admin/shifts')) return route.fulfill({ headers, json: [
      { id: 'kallio', companyId: 'virtanen', branchId: 'kallio-branch', name: 'Kallio, Lindqvist flat', isActive: true, isBranchMain: true, schedule: {} },
      { id: 'helsinki', companyId: 'virtanen', branchId: 'helsinki-branch', name: 'Helsinki showroom', isActive: true, isBranchMain: true, schedule: {} },
      { id: 'old', companyId: 'virtanen', branchId: 'old-branch', name: 'Closed office', isActive: false, isBranchMain: true, schedule: {} },
      { id: 'weekly', companyId: 'virtanen', branchId: 'weekly-branch', name: 'Weekly contract', isActive: true, isBranchMain: false, schedule: {} },
      ...state.newWorkOrders,
    ] });
    if (path.endsWith('/employees')) return route.fulfill({ headers, json: [
      { id: 'anna', firstName: 'Anna', lastName: 'Korhonen', role: 'employee', isActive: true, defaultHours: hours('08:00', '16:00') },
      { id: 'ville', firstName: 'Ville', lastName: 'Rantanen', role: 'employee', isActive: true, defaultHours: hours('07:00', '15:00') },
      { id: 'minna', firstName: 'Minna', lastName: 'Salo', role: 'employee', isActive: true, defaultHours: {} },
    ] });
    if (path.endsWith('/companies/hietaniemi-oy')) return route.fulfill({ headers, json: { company: { id: 'hietaniemi-oy', name: 'Hietaniemi office Oy', isActive: true, deepCleaningPriceNet: 20, superDeepCleaningPriceNet: 35 }, branches: [] } });
    if (path.endsWith('/companies/virtanen')) return route.fulfill({ headers, json: { company: { id: 'virtanen', name: 'Virtanen Oy', isActive: true, deepCleaningPriceNet: null }, branches: [] } });
    if (path.endsWith('/tenant')) return route.fulfill({ headers, json: { companyName: 'QA', timeZoneId: 'Europe/Helsinki' } });
    if (path.endsWith('/partner/key-requests')) return state.failKeys ? route.fulfill({ status: 500, headers, json: {} })
      : route.fulfill({ headers, json: { feeNet: 20, vatRatePercent: 25.5, items: state.keyRequests } });
    return route.fulfill({ headers, json: [] });
  });
  await page.goto(`/admin/shifts/scheduler/${options.query ?? `?date=${DAY}`}`);
  await expect(page.getByRole('heading', { name: 'Scheduler', exact: true })).toBeVisible();
  return state;
}

export const column = (page: Page, name: string, day = DAY) => page.getByRole('group', { name: `${name}, ${day}` });
export const panel = (page: Page) => page.getByRole('complementary', { name: 'Visit details' });
