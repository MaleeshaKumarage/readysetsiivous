# Work order and visit scenarios

Part of the end-to-end scenario log (see also [login](login-scenarios.md), [booking](booking-scenarios.md) and
[employee](employee-scenarios.md)). Covers the office's Work orders page (`/admin/shifts/`): work orders, their
schedules, and each visit's lifecycle in the Visits window. Special pay for a visit is in
`special-pay-visit.spec.ts`; the Scheduler and calendars are listed at the end.

Status: **new** = added in `e2e/work-order-visit-paths.spec.ts`; **covered** = an existing spec; **gap**.

## Visit lifecycle (Visits window)

| ID | Scenario | Expected | Status |
| --- | --- | --- | --- |
| WO-01 | What an ongoing, completed and cancelled visit may still do | Ongoing: no time change or cancel. Completed: only cleaning type and price. Cancelled: only Restore. Each says why in the menu | new |
| WO-02 | The visit list fails to load | A notice says so; no "No visits match" | new |
| WO-03 | A status filter that matches nothing, then other filters | "No visits match…"; Completed shows only completed; All shows everything | new |
| WO-04 | Change time with the end before the start | "End time must be after start time.", nothing sent | new (found and fixed: it was sent) |
| WO-05 | Change time to a clock time that does not exist (spring daylight-saving gap) | Refused before sending | new |
| WO-06 | A time change the server refuses | Its reason in the dialog; typed values kept; the request carried the original start and the Helsinki times as UTC | new |
| WO-07 | Restoring a cancelled visit fails | A notice says so; the visit stays cancelled | new |
| WO-08 | Undo a moved visit | Asks first; Keep new time sends nothing; Restore original time removes the change | new |
| WO-09 | One Visits list for generated and manual visits; only manual visits can be deleted | As described | covered: `lifecycle-visits-unified.spec.ts` |
| WO-10 | Cancel a visit: who cancelled and why, reason required, Keep visit sends nothing, refused cancel keeps the dialog, restore | As described | covered: `lifecycle-visits-unified.spec.ts`, `shift-occurrences.spec.ts` |
| WO-11 | Move one visit in tenant local time and restore it; extra visit added and deleted; month changes reload | As described | covered: `shift-occurrences.spec.ts` |
| WO-12 | Visit notes edited, cleared, or left alone | As described | covered: `lifecycle-visits-unified.spec.ts` |
| WO-13 | Visit opens on the tenant-local month; reopening keeps the chosen month | As described | covered: `shift-occurrences.spec.ts` |
| WO-14 | Visit price only on per-visit pricing; history; network failure is a plain sentence | As described | covered: `lifecycle-visits-unified.spec.ts`, `shift-price-history.spec.ts` |
| WO-15 | Cleaning type Normal / Deep on new, finished and partner visits | As described | covered: `lifecycle-branch-visits.spec.ts` |

## Assigning employees

| ID | Scenario | Status |
| --- | --- | --- |
| WO-16 | Assign, team assignment, handover from a date; partners excluded | covered: `shift-occurrences.spec.ts`, `shift-assignment.spec.ts` |
| WO-17 | Overlap refusal names the clashing visit; remove the employee there and retry | covered: `shift-overlap.spec.ts`, `shift-assignment.spec.ts` |
| WO-18 | Main shift: default employee, per-visit employee and offers; refused change | covered: `lifecycle-branch-visits.spec.ts` |

## Work orders

| ID | Scenario | Status |
| --- | --- | --- |
| WO-19 | Create and edit: schedule types, start/end dates, varied times per weekday, generated name | covered: `shift-dates.spec.ts`, `shift-varied-times.spec.ts`, `shift-workspace.spec.ts`, `admin.spec.ts` |
| WO-20 | Refused save explains the fix and keeps edits | covered: `shift-save-toast.spec.ts` |
| WO-21 | On-call work orders and quick visits; one-time retired for new work orders | covered: `lifecycle-on-call-quick-visit.spec.ts`, `lifecycle-one-time-shifts.spec.ts` |
| WO-22 | Add a visit to a property (single day, range, employee offer, unassigned, refused, numbered) | covered: `lifecycle-branch-visits.spec.ts` |
| WO-23 | Deactivate, reactivate, delete (refused with started visits) | covered: `shift-workspace.spec.ts`, `shift-reactivation.spec.ts`, `shift-delete-refusal.spec.ts` |
| WO-24 | List: search, company and type filters, CSV export, layout, missing-detail warnings | covered: `shift-controls.spec.ts`, `shift-filters.spec.ts`, `shift-row-layout.spec.ts`, `shift-missing-details.spec.ts` |
| WO-25 | Property price with effective dates, history and picking an older version | covered: `branch-price-history.spec.ts` |
| WO-26 | Workspace (details) actions open the right dialogs; phone width | covered: `shift-workspace.spec.ts` |

## Scheduler and calendars

| ID | Scenario | Status |
| --- | --- | --- |
| WO-27 | Scheduler: design, side panel, locked visits, moves | covered: `scheduler.spec.ts` (33 tests) |
| WO-28 | Employee calendar: day/week, drag to move or reassign, Undo, refused moves, phones | covered: `lifecycle-employee-calendar*.spec.ts` |
| WO-29 | Admin calendar: past visit work times, failures keep values, cancelled and overlapping states | covered: `lifecycle-admin-calendar.spec.ts` |

## Not covered

| ID | Scenario | Why |
| --- | --- | --- |
| WO-30 | Two admins change the same visit at once (version conflict) | Needs the real API |
| WO-31 | Visits generated across the autumn daylight-saving change (repeated hour) | Backend recurrence; belongs in backend tests |

## Findings

1. **Fixed:** Change time accepted an end before the start and sent it to the server (WO-04). Adding a visit
   already checked this; changing one now does too.
2. **Open question:** a visit list that fails to load shows only a short-lived notice; afterwards the window is
   empty with no message or Retry. Other office lists show an inline error with Retry. Worth doing the same here.
