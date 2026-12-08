# Employee (My shifts) scenarios

Part of the end-to-end scenario log (see also [login](login-scenarios.md) and [booking](booking-scenarios.md)).
Covers `/me/shifts/`: the calendar, starting and ending a visit, checklists, notes and photos, cleaning offers,
inventory and settings. Signing in to My shifts is in the login log (LOGIN-10, LOGIN-26, LOGIN-27).

Status: **new** = added in `e2e/employee-offer-paths.spec.ts`; **covered** = an existing spec; **gap**.

## Cleaning offers (Offers tab)

| ID | Scenario | Expected | Status |
| --- | --- | --- | --- |
| EMP-01 | Automatic acceptance is on | "Offers are assigned to you directly…"; no offers listed once the preference is confirmed | new |
| EMP-02 | Offer details | Address, dates, duration, zone, Deep/Normal, notes; a fixed time is labelled as set by the office and has no start field | new |
| EMP-03 | Offers fail to load, then Refresh offers | Server reason shown, no "No pending offers"; Refresh recovers | new |
| EMP-04 | Offers cannot be reached (network) | "Could not reach the server…", not "Failed to fetch" | new (found and fixed) |
| EMP-05 | Accept a flexible offer with a chosen start | Sends version and start; "Cleaning accepted for X, starting …"; My shifts reloads | new |
| EMP-06 | Decline an office-set time with a reason | Sends version and reason; "Offer declined… Staff have been told." | new |
| EMP-07 | Decision refused (409) | Server reason; the offer stays | new |
| EMP-08 | Decision response lost | Plain network sentence; no automatic resend | new (found and fixed) |
| EMP-09 | Work preferences fail; offers stay usable and can be accepted | Error + Retry work preferences; offer still decidable | covered: `my-shifts.spec.ts` (A01) |
| EMP-10 | Preferences refresh on focus without losing drafts or an in-flight decision | Drafts kept | covered: `my-shifts.spec.ts` (A01) |
| EMP-11 | Acceptance end to end with the partner request, failed acceptance retried once | One booked visit | covered: `partner-acceptance-flow.spec.ts` |

## Calendar

| ID | Scenario | Status |
| --- | --- | --- |
| EMP-12 | Today is the default; Past / Future tabs; week and day folding; nearest first | covered: `my-shifts-calendar.spec.ts` |
| EMP-13 | Earlier and later pages, failure keeps history, retry uses the same cursor; late responses ignored | covered: `my-shifts-calendar.spec.ts` |
| EMP-14 | Past date filter (from, to, both, empty, clear, bounds, not after today, failed load retry) | covered: `lifecycle-my-shifts-past-filter.spec.ts` |
| EMP-15 | Tenant midnight reloads Today and keeps an open draft | covered: `my-shifts.spec.ts` |
| EMP-16 | One-time visits in Past / Future / today | covered: `my-shifts-one-time.spec.ts` |
| EMP-17 | Visit names on main shifts; Deep cleaning marked | covered: `my-shifts-visit-name.spec.ts` |
| EMP-18 | Failed work read is an error with retry, not an empty schedule | covered: `my-shifts.spec.ts` |
| EMP-19 | Same-day shifts side by side on desktop, stacked on phones | covered: `lifecycle-employee-portal-final.spec.ts` |

## Doing the visit

| ID | Scenario | Status |
| --- | --- | --- |
| EMP-20 | Start and end with none / some / all checklist items; no checklist | covered: `my-shifts.spec.ts` |
| EMP-21 | Start allowed only on the scheduled local date (before or after the time); past visits can be done today | covered: `my-shifts.spec.ts` |
| EMP-22 | Instructions, access instructions, contact and general instructions shown before the start | covered: `my-shifts.spec.ts` |
| EMP-23 | Each photo needs its own note; removing photos; photo still reading blocks End; unreadable files | covered: `my-shifts.spec.ts` |
| EMP-24 | Partner visit cannot end until each required photo section has a photo | covered: `my-shifts.spec.ts` |
| EMP-25 | Start / End fail and retry keep the work; lost responses recover the saved state; API refusal reason shown | covered: `my-shifts.spec.ts` |
| EMP-26 | Drafts survive tab and day changes | covered: `my-shifts.spec.ts` |
| EMP-27 | Admin and manager reach their own shifts and return to their portal | covered: `my-shifts.spec.ts` |

## Sections, inventory, layout

| ID | Scenario | Status |
| --- | --- | --- |
| EMP-28 | Schedules / Offers / Inventory / Settings show only their own content; arrow keys; phone menu | covered: `my-shifts-sections.spec.ts` |
| EMP-29 | Inventory take-log form; session check failure shows sign-in | covered: `my-shifts-sections.spec.ts`, `inventory-employee.spec.ts` |
| EMP-30 | Header fits the phone, Start is a regular control, fonts and labels | covered: `my-shifts.spec.ts`, `lifecycle-employee-fonts-labels.spec.ts` |

## Not covered

| ID | Scenario | Why |
| --- | --- | --- |
| EMP-31 | Real photo upload size limits and slow mobile networks | Needs the real API and a device |
| EMP-32 | Push notification for a new offer arriving on the phone | Needs a real push service; subscription is covered in `push-notifications.spec.ts` |

## Findings

1. **Fixed:** when offers or an offer decision could not reach the server, the cleaner saw the browser's raw
   "Failed to fetch". It now reads "Could not reach the server. Check your connection and try again." (EMP-04,
   EMP-08). The work-preferences check had the same pattern and uses the same wording now.
