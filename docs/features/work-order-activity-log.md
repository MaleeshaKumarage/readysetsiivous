# Work order activity log

Every change to a work order or one of its records is logged, so a mistaken edit can be traced later: who made it, when, what it was called, and each field's value before and after. The log is append-only. Nothing edits or deletes an entry, and a deleted work order keeps its history. Undo is out of scope.

Decisions (December 2026): only administrators will see the history; entries are kept indefinitely; employee actions (visit start, finish, work time, photos) are logged too; the record has a subject type so other things can be logged later, but only work orders are logged now.

## How capture works

`ActivityEntry` is a tenant-scoped Marten document, indexed by `SubjectId` (the work order id) and `OccurredUtc`. `WorkOrderActivityListener` is a store-wide session listener. In `BeforeSaveChangesAsync` it looks at the pending inserts, updates and deletions of these records, loads their stored versions through a separate query session and writes field-level differences:

| Record label | Document | Visit key |
| --- | --- | --- |
| Work order | `Shift` | none |
| Assignment | `ShiftAssignment` | none |
| Visit | `ShiftOccurrenceException` | original start, else start |
| Visit assignees | `ShiftOccurrenceAssignment` | original start |
| Cancelled visit | `CancelledVisit` | start |
| Visit cleaning type | `VisitCleaningChoice` | original start |
| Pricing | `ShiftBillingProfile` | none |
| Special pay | `SpecialPayAgreement` | visit original start |
| Visit work | `QualityCycleForm` | occurrence |

One save produces one entry per work order it touches. The entry is written in the same transaction, so a failed save leaves no entry. `Id`, `CreatedUtc`, `UpdatedUtc`, `Version` and the quality form link `Token` are never copied. A save that changes only those fields writes nothing. Values longer than 500 characters are cut. Lists are compared whole.

Marten bulk inserts, patches and `DeleteWhere` bypass the unit of work and are not logged. Work order code should not use them for these records.

## Who and what

`ActivityScope` holds the actor and an optional action name in an `AsyncLocal`. `ActivityActorMiddleware` sets the signed-in employee (name and role at that moment) for each request, a tenant owner without an employee record from their login name, and anonymous requests as a website visitor. Anything else, such as a background job, is logged as System; jobs may name themselves with `ActivityScope.BeginSystem`. Services name their action with `ActivityScope.Describe(action, summary, reason)`. Without one, the entry is called "Created work order", "Deleted work order" or "Changed work order".

## Action names

`ActivityNamingBehavior` names MediatR commands from `ActivityNames.For`; services outside MediatR use `ActivityNames.Use`. Both use `ActivityScope.DescribeUnlessNamed`, so the outermost action wins: a partner flow that creates a work order keeps the partner action's name.

| Action | Summary | Where |
| --- | --- | --- |
| `WorkOrder.Created` | Created work order | `CreateShiftCommand` (admin and manager) |
| `WorkOrder.Edited` | Edited work order | `UpdateShiftCommand`, manager update |
| `WorkOrder.Deactivated` | Deactivated work order | `DeactivateShiftCommand` |
| `WorkOrder.Reactivated` | Reactivated work order | `ReactivateShiftCommand` |
| `WorkOrder.Deleted` | Deleted work order | `DeleteShiftCommand` |
| `WorkOrder.ChecklistChanged` / `WorkOrder.ChecklistRemoved` | Changed / Removed checklist template | `SetShiftQualityCycleTemplateCommand` |
| `Pricing.Changed` | Changed work order price | `ShiftBillingSettingsService.SaveAsync` |
| `Pricing.BranchPriceChosen` | Chose branch price version | `ShiftBillingSettingsService.SelectBranchPriceAsync` |
| `Pricing.VisitPriceChanged` | Changed visit price (with its reason) | `ShiftBillingSettingsService.SaveOccurrenceAsync` |
| `Visit.Added` / `Visit.Moved` / `Visit.Changed` / `Visit.Cancelled` | by status, with the reason | `SaveShiftOccurrenceExceptionCommand`, `BranchVisitService.Add` |
| `Visit.Cancelled` / `Visit.Restored` | Cancelled visit (customer or company) / Restored cancelled visit | `CancelManualVisitCommand`, `RestoreManualVisitCommand` |
| `Visit.ChangeRemoved` | Removed a visit change | `DeleteShiftOccurrenceExceptionCommand` |
| `Visit.EmployeesChanged` | Changed visit employees, or from this visit on (with the reason) | `SetVisitAssigneesCommand` |
| `Visit.EmployeeChanged`, `WorkOrder.DefaultEmployeeChanged`, `Visit.CleaningTypeChanged` | branch main visits | `BranchVisitService` |
| `Visit.OfferAccepted` / `Visit.OfferDeclined` | employee answers a visit offer | `BranchVisitService` |
| `Assignment.Added` / `Assignment.Removed` | Assigned / Removed employee | assignment commands |
| `VisitWork.Started` / `VisitWork.Finished` / `VisitWork.ChecklistSubmitted` / `VisitWork.ChecklistsPrepared` | employee work and checklists | quality cycle commands |
| `VisitWork.TimeRecorded` / `VisitWork.PhotosAdded` | admin records work time (with the reason) or photos | `ShiftCalendarAdminController` |
| `Partner.*` | partner request created, edited, cancelled, offered, accepted, declined; change applied or resolved | `PartnerService` |

Background jobs name themselves with `ActivityScope.BeginSystem`: work order date correction, stale assignment repair, visit timing alerts, checklist scheduler, partner notifications and startup repair. `ActivityNamingCoverageTests` fails when a scheduling command has no name.

## Reading the history

`GET /api/v1/admin/shifts/{id}/activity?visitStartUtc=&beforeUtc=&limit=` returns `{ items, nextBeforeUtc }`, newest first, at most 100 a page (default 50). Pass `nextBeforeUtc` back as `beforeUtc` for the next page. `visitStartUtc` keeps only entries about that visit. Only administrators can read it; there is no manager route. A deleted work order still returns its history.

## History in the app

The work order's Manage window (`ShiftWorkspace`, admin shifts page only) has a History section (`WorkOrderHistory`). It shows 30 entries at a time, newest first: the summary, who (name and role), when in Helsinki time, the visit and the reason. "Show changes" opens each field as before → after. "Load older" reads the next page. "Only this visit" narrows the list to that visit, and "Show all" goes back. Empty and failed loads say so, and a failed load can be retried. Covered by `e2e/work-order-history.spec.ts` on desktop and mobile.

## Delivery

1. Record and capture (this document).
2. Action names for work order and pricing changes (above).
3. Action names for visits, assignees, employee work, partner and background jobs (above).
4. Admin-only read endpoint (above).
5. History section in the work order's Manage window, with Playwright coverage on desktop and mobile (above).
