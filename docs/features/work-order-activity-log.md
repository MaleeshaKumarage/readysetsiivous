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

## Every other change (app-wide log)

Work orders are not the only thing people change, so the same `ActivityEntry` record also logs every other change made through the API. `ActivityRecorderMiddleware` runs after authorization. For each successful (2xx) POST, PUT, PATCH or DELETE in a tenant, it saves one entry with:

- `SubjectType`: the endpoint's area, such as `Invoice`, `Employee`, `Company`, `Branch` or `PartnerRequest`.
- `SubjectId`: the first id in the route.
- `Action` and `Summary`: `<Area>.<ControllerMethod>` and a sentence such as "Voided invoice".
- `Actor`: the same person as work order changes.
- `Request`: the method and path.

Each change endpoint names itself with `[Activity(area, summary)]`, or with `[NoActivity]` when it changes nothing, such as a preview, a PDF or a lookup. `ActivityEndpointCoverageTests` fails if a new change endpoint has neither.

Some calls are not logged:

- Refused or failed calls, reads, and calls outside a tenant, such as platform tenant provisioning.
- A call that already logged work order changes. That call keeps its work order entry, which has before and after values, instead of a second line. `ActivityScope.BeginTrail` and `NoteLogged` count those entries.

Field values for employees, customers (`Company`), branches and invoices come from `RecordChangeListener`. During an API call it records each changed field with its value before and after, flattened the same way as for work orders. These changes are added to the call's trail, and the middleware puts them in the call's entry. A call that logged work order entries still gets its own entry when it also changed one of these records. Saves outside an API call, such as background jobs, are not followed. Old values stay in the log after a record is deleted, as they do for work orders.

The entry is saved in its own session after the response is built. If that save fails, the error is logged and the change still succeeds. The work order history leaves out request entries (`Request != null`), because those calls saved no work order change.

## Sign-ins and last active

Keycloak handles sign-in, so the API notes a sign-in the first time it sees one. `ActivityActorMiddleware` gives each signed-in request a session id: a hash of the token's issuer, subject and Keycloak session (`sid`), or of its `auth_time` when `sid` is missing. Refreshing the token or reloading the page keeps the same id, and signing in again gives a new one.

`ActivitySessionMiddleware` (after `ActivityActorMiddleware`) calls `IActivitySessions.TouchAsync` at most once every 5 minutes per session. The throttle is kept in memory.

- **First touch.** It saves an `ActivitySession` with the person, `SignedInUtc`, `LastActiveUtc` and a device label such as "Chrome on Windows" (`DeviceLabel`). It also saves a "Signed in" `ActivityEntry` (`SubjectType` `Session`, action `Session.SignedIn`) at the token's `auth_time`. If `auth_time` is missing, more than 31 days old or in the future, the current time is used instead. When two first requests race, one sign-in is kept.
- **Later touches.** They only move `LastActiveUtc`.

Every entry's actor carries `SessionId`, so the Activity page can group a person's actions under the sign-in they made them in. If the note can't be saved, the error is logged and the request carries on.

## Reading the history

`GET /api/v1/admin/shifts/{id}/activity?visitStartUtc=&beforeUtc=&limit=` returns `{ items, nextBeforeUtc }`, newest first, at most 100 a page (default 50). Pass `nextBeforeUtc` back as `beforeUtc` for the next page. `visitStartUtc` keeps only entries about that visit. Only administrators can read it; there is no manager route. A deleted work order still returns its history.

## The Activity page (whole app)

`GET /api/v1/admin/activity` is admin only. Filters:

- `employeeId`, `role`, `area` (the `SubjectType`, such as `Session` for sign-ins) and `sessionId`.
- `fromUtc` and `toUtc`: the start is included, the end is not.
- `q`: matches the summary or the person's name, case-insensitive.

Each response has:

- `items`, newest first, 50 a page by default and at most 100.
- `next`: an opaque cursor made of a time and a count of entries already shown at that time. Entries saved by one call share a time, so paging never skips or repeats one.
- `sessions`: the sign-ins referenced on that page, with their device and last active time.

`/admin/activity/` (`site/src/app/admin/activity/page.tsx`) lists the entries by Helsinki day.

- **Rows.** Each row shows the time, summary, area, person and role, visit, reason and before → after values. A sign-in row shows the device and "Active until".
- **Filters.** Person, Role, What, From and To dates (Helsinki days), and Search (which waits for a pause in typing). Filters are kept in the address, for example `?person=<employee id>`.
- **Row buttons.** "Only <name>" and "What they did in this sign-in" narrow the list.
- **Where to find it.** The page is reached from the Employees page: its Activity button, and the Activity item in each employee's row menu, which opens that person's activity. It is not in the sidebar, so the sidebar still fits a laptop screen.

Tests: `e2e/admin-activity.spec.ts`, on desktop and mobile.

## History in the app

The work order's Manage window (`ShiftWorkspace`, admin shifts page only) has a History section (`WorkOrderHistory`). It shows 30 entries at a time, newest first: the summary, who (name and role), when in Helsinki time, the visit and the reason. "Show changes" opens each field as before → after. "Load older" reads the next page. "Only this visit" narrows the list to that visit, and "Show all" goes back. Empty and failed loads say so, and a failed load can be retried. Covered by `e2e/work-order-history.spec.ts` on desktop and mobile.

## Delivery

1. Record and capture (this document).
2. Action names for work order and pricing changes (above).
3. Action names for visits, assignees, employee work, partner and background jobs (above).
4. Admin-only read endpoint (above).
5. History section in the work order's Manage window, with Playwright coverage on desktop and mobile (above).

App-wide activity log ([proposal](https://claude.ai/artifact/HfsnaucGHx3qpYJ93WoQz1)), covering everyone's actions, filterable by person:

1. Record every other change (above).
2. Sign-ins and last active.
3. Admin Activity page with filters.
4. Before and after values for invoices, employees and companies.
