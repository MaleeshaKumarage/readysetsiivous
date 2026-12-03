# End-to-end test findings — 3 Dec 2026

A full manual and scripted run of the office, partner and employee portals against a local stack. The stack was Postgres 16, Keycloak 26, the API and the static site.

The run covered these flows:
- Company, branch and agreement, with both signers signing.
- Every work order type: specific days, bi-weekly, on-call, monthly fee, varied times, and price per completed visit.
- Employee assignment.
- Visit moves and cancellations by the customer and by the company, restores, and extra visits.
- Dashboard visit and hour counts.
- Partner cleaning requests, normal and deep, with offers and acceptance.
- Key pickups and handovers.
- Employee schedules.
- Invoices for each pricing basis: preview, issue, mark paid, void, PDF, and re-billing after a void.

> **Build tested.** The run used commit `9e27ff06`, which is 35 commits behind `main` at `4d6e2233`. Each finding has been rechecked against `main`, and the **Status on main** column gives the result:
> - **Confirmed**: reproduced on `main`, or the cause is still in `main`'s code.
> - **Fixed on main**: already fixed by a later PR.
> - **Retest**: the screen was redesigned after the tested build (Work orders, Scheduler and Work queue in #445–#450; Partner operations was removed), so it needs a fresh run.
> - **Fixed here**: fixed in this PR.

Severity:
- **Critical**: blocks a core flow.
- **High**: produces wrong money or wrong records.
- **Medium**: wrong or confusing behaviour that has a workaround.
- **Low**: polish.

## What worked

- Agreement signing reaches 2/2 complete.
- Dashboard counts matched the schedule after every change: December had 28 visits and 76.5 h.
- Cancelled visits drop out of counts and invoices; extra visits are added.
- Invoice maths is correct once a price is linked:
  - HQ Mon/Wed/Fri: 13 slots − 2 cancelled + 1 extra = 12 × €120.
  - Varied: 22.5 h × €35.
  - Monthly: €800 for 3/3 visits.
  - VAT is 25.5%.
  - The deep surcharge adds €15 per deep visit.
- Mark paid works. A paid invoice cannot be voided. A voided period becomes billable again, and a billed period cannot be billed twice. The PDF renders.
- Partner bookings become numbered visits on the property's main work order. Employees see them in Future.

## Bugs

| ID | Severity | Area | Finding | Status on main |
|----|----------|------|---------|----------------|
| B6 | Critical | Visits | Every add, change or cancel of a visit fails with 409 "Scheduling is being updated" after 5 s. `SchedulingWriteBehavior` takes the tenant advisory lock, and the handler takes it again on a second connection, so it waits on itself until `lock_timeout`. Unit tests call the handlers without the pipeline and miss it. | Fixed on main (#444) |
| B16 | Critical | Invoicing | `CreateShiftCommandHandler` never assigns its `IShiftBillingRepository`, so a new work order is never linked to the branch price. Invoicing any work order without its own contract price fails with "no price is configured for <date>". | Fixed here |
| B7 | High | Visits | In the cancel form, picking the already-selected Action option clears it. The form then falls back to "Move / change time" and saves a time change instead of a cancellation, so the visit stays scheduled and billable. | Fixed here |
| B10 | High | Partner pricing | A partner request is priced at the branch price as a flat amount whatever the pricing basis. Hourly €35 with a 2 h estimate is charged €35 instead of €70. Monthly €800 is charged €800 for each cleaning. | Fixed here: an hourly property charges the rate × estimated hours; a monthly-fee property cannot be booked directly |
| B14 | High | Partner offers | A flexible offer (no start time) treats the whole request window as busy. Offering a 14–16 Dec window fails if the employee has any other visit in it. | By design on main: the offer takes a planned start, and the clash message says to set one |
| B19 | High | Key requests | The key request fee (frozen at €12.50 on each request) never reaches an invoice: no invoicing code reads key requests. | Fixed on main (#470) |
| B1 | Medium | Notifications | An admin without an employee profile gets 403 from `/me/inbox` on every office page, and the bell shows a load error. | Fixed here |
| B3 | Medium | Agreements | The Signers dialog reads "Signers (/ signed)", because the detail response has no signer counts. | Fixed here |
| B5 | Medium | Invoice settings | Payment terms accept 0–365 days in the UI, but the server allows 0–120, so a valid-looking value is rejected. | Fixed here |
| B8 | Medium | Key requests | The key fee is disabled for an admin without an employee profile, with only "An active staff account is required." and no way forward. | Fixed here: the box explains that an employee profile is needed instead of offering Retry; the server rule stays |
| B11 | Medium | Key requests | A partner can request a key pickup or handover for a past date and is charged the fee. | Fixed here |
| B12 | Medium | Key requests | Staff can mark a key request completed before its date. | Fixed here: completing a request before its day asks for confirmation first (the office chose to allow early completion with a warning) |
| B18 | Low | Invoicing | A monthly-priced property's main work order adds a stray "€800.00 × 0/0 completed visits" line at €0. | Fixed here |
| B20 | Medium | Employee | The employee's view of a deep-cleaning partner visit does not say it is a deep clean. | Fixed here |
| B21 | Medium | Work orders | Found while retesting. The visit-progress ring asked for every visit from 2000 to 2100 for a work order with no end date. The API allows at most one year per request, so the ring never loaded for open-ended or multi-year work orders. | Fixed here: such work orders count the year around today, and the ring shows those dates |
| B2 | Low | Companies | Hydration warning: a `<div>` inside a `<p>`. | Not reproduced on main: no hydration warning on Companies or any other office page |
| B9 | Low | Dev setup | `api/deploy/keycloak-realm.json` has no `partner` role, so partner logins on a fresh dev realm fail. | Fixed here |

## UX issues

| ID | Area | Finding | Status on main |
|----|------|---------|----------------|
| U1 | Companies | When partner access is on, a quality cycle template is required, but nothing hints at that. | Fixed on main: the template is only required once Quality cycle is ticked, and that field is marked required |
| U2 | Branches, partner | Prices show no unit (/hour, /month, /visit). | Fixed here: partner cards say per cleaning, per hour or per month; office branch prices and price history show / visit, / hour or / month |
| U3 | Companies | Deactivate is a filled red button next to Open and Edit. | Fixed on main: Deactivate is a light button |
| U4 | Navigation | At 950 px height the sidebar's People section is hidden behind the sticky footer. | Fixed on main: People is visible at 950 px, and the sidebar scrolls above the footer |
| U5 | Agreements | The PDF field is required but has no asterisk. | Fixed here |
| U6 | Agreements | Signer name and email inputs have placeholders only, no labels. | Fixed here |
| U7 | Signing | The `/fi/sign` page is in English. | Fixed here: Finnish and Swedish, including the signature pad |
| U8 | Employees | The invite error shows an empty "()" and Keycloak jargon, with no next step. | Fixed here: the office user gets a next step, and the technical reason goes to the server log |
| U9 | Work orders | "Add shift" stays disabled with no message when scheduling settings fail to load. | Fixed on main: the page says the scheduling time zone could not be loaded |
| U10 | Invoices | An error leaks the type name "tenantprofile" and says refreshing will help, which it won't. | Fixed here: record types are named in words, and missing workspace details say where to enter them |
| U11 | Work orders | After creating an on-call work order, a second "Change visit" modal opens on top. It requires a reason and has no cleaning type. | Fixed here: the dialog is titled Add visit, takes the work order's quick-visit defaults, and offers a cleaning type |
| U12 | Work orders | The list never shows the branch name, only the generated address name. | Fixed here: rows name the property, and search finds it by name |
| U13 | Work orders | On-call requires a start date. | By design on main: the start date is prefilled with today, so nothing has to be typed |
| U14 | Work orders | The Today figures do not refresh after a change. | Fixed on main: the redesigned page has no Today figures |
| U15 | Work orders | An on-call row shows "0 assigned" even when its visits are assigned. | Fixed on main: the list no longer shows an assigned count |
| U16 | Work orders | Generated names such as "…\|200m2\|6H\|0V" are cryptic, and two work orders can have the same name. | Fixed on main: rows show the address and schedule chips instead of the generated name |
| U17 | Visits | Cancel opens a form titled "Change visit" with time and employee fields. | Fixed here |
| U18 | Visits | Restore discards the change at once, with no confirmation. | Fixed here: restoring or deleting asks first and says what is discarded |
| U19 | Visits | A cancelled visit still shows an Assign button. | Fixed on main: Assign is disabled for a cancelled visit |
| U20 | Visits | Cancel defaults to "Customer cancelled" on recurring visits and "Company cancelled" on extra visits. | Fixed on main |
| U21 | Visits | An unassigned extra visit is labelled "Recurring". | Fixed here: it is labelled Extra visit |
| U22 | Partner | The "for this visit only" helper text sits under the wrong field. | Fixed here: the hint sits under Cleaning instructions and describes that field |
| U23 | Partner | The Keys form inputs have no labels. | Fixed on main: every Keys form field has a label |
| U24 | Partner | The Arrange dialog says "accepts offers manually" before an employee is chosen. | Fixed on main: the Arrange dialog was removed, and the Work queue says nothing about acceptance until an employee is chosen |
| U25 | Invoices | The billing address is typed in again on every invoice; it is not saved or prefilled. | Fixed here: choosing a company fills in the address from its latest invoice; a typed address is kept |
| U26 | Invoices | Field labels show raw key names such as "Billing postalCode". | Fixed here: the address fields read Billing street address, Billing postal code, and so on |
| U27 | Employee (mobile) | On My Shifts → Future, the day chips sit beside the week heading and are cut off at the right edge. | Fixed here: on a phone the chips sit under the week heading and wrap |

## Not reproduced

- B4: Remove signer and Open mail app do exist in the Signers dialog.
