# Booking scenarios

Part of the end-to-end scenario log (see also [login](login-scenarios.md)). Covers the public booking request
(`/{lang}/varaus/`), managing a booking with its number and key (`/{lang}/booking/`), and the office Bookings page.
The browser tests mock the public API; nothing is booked for real.

Status: **new** = added in `e2e/booking-paths.spec.ts`; **covered** = an existing spec; **live only**; **gap**.

## Booking a cleaning (`/{lang}/varaus/`)

| ID | Scenario | Expected | Status |
| --- | --- | --- | --- |
| BOOK-01 | Full booking: service → date → time → details → confirm | One request with trimmed fields, empty notes as null, the shown gross price and a 64-hex request key; the result shows number, reference, read-only key and "awaiting confirmation"; the key never goes into the URL | new |
| BOOK-02 | Service list cannot be loaded | WhatsApp contact instead of an empty list or endless loading | new |
| BOOK-03 | A date before today in Helsinki | "Choose a date on or after today…", no times shown and no availability request | new (found and fixed: the request was still sent) |
| BOOK-04 | The day passes between choosing a time and submitting | Nothing sent; back to the time step with the date message | new |
| BOOK-05 | Success reply without a management key | Treated as unconfirmed; "Recover booking result" re-sends the identical request | new |
| BOOK-06 | After a refusal (time taken), book again | A new request with a new request key; details kept | new |
| BOOK-11 | Price and confirmation in FI / EN / SV, download of the booking details | Gross price shown and sent; private download; key not stored in the browser | covered: `public-website-ux.spec.ts` |
| BOOK-12 | Time taken (409) | Message, availability refreshed, details kept | covered: `public-website-ux.spec.ts` |
| BOOK-13 | Price changed (409 "price" / 404) | Back to the service list with fresh prices, details kept | covered: `public-website-ux.spec.ts` |
| BOOK-14 | Rate limited (429), server error (503) | Specific message, form kept | covered: `public-website-ux.spec.ts` |
| BOOK-15 | Response lost (network) | No blind resubmit; recovery re-sends the same request and key, including through a 429 | covered: `public-website-ux.spec.ts`, `lifecycle-critical-ten.spec.ts` |
| BOOK-16 | Server rejects a field (400) | That field is marked and focused | covered: `public-website-ux.spec.ts` |
| BOOK-17 | Missing required fields, bad email, terms not accepted; Back keeps details | Fields marked, first one focused, nothing sent | covered: `public-website-ux.spec.ts` |
| BOOK-18 | Earliest date follows Helsinki, not UTC | `min` is the Helsinki date | covered: `public-website-ux.spec.ts` |
| BOOK-19 | No services for online booking | "No services are available…" with WhatsApp | covered: `public-website-ux.spec.ts` |
| BOOK-20 | Availability fails, then Try again; no times; a late reply for the previous date | Error and retry; "No available times"; the late reply is ignored | covered: `booking-availability.spec.ts` |
| BOOK-21 | Copy the management key (success and denied clipboard), in FI / EN / SV | Status message; key not sent in any URL or stored; gone after reload | covered: `booking-management-key.spec.ts` |
| BOOK-22 | Booking reaches the real dev API | Services load from the dev API | live only: `api-booking.spec.ts` |

## Managing a booking (`/{lang}/booking/`)

| ID | Scenario | Expected | Status |
| --- | --- | --- | --- |
| BOOK-07 | Status of New / Confirmed / Completed / Cancelled | Plain status; only New and Confirmed can be cancelled | new |
| BOOK-08 | Service name by language | Swedish name on `/sv/`; Finnish when there is no translation | new |
| BOOK-09 | Cancellation refused (404) | "Booking not found or management key incorrect.", booking stays open, can be tried again | new |
| BOOK-10 | Booking number or key edited after a lookup | The booking shown for the old one disappears | new |
| BOOK-23 | Look up by POST, cancel with confirmation, download the acknowledgement, clear private details | Key only in the POST body; two-step cancel; fields cleared | covered: `public-website-ux.spec.ts` |
| BOOK-24 | Lookup not found / server unreachable | Message, result cleared, focus on the field to fix | covered: `public-website-ux.spec.ts` |
| BOOK-25 | Cancellation response lost | No second write; status unchanged | covered: `public-website-ux.spec.ts` |
| BOOK-26 | Header and footer links open Manage a booking | Correct language route | covered: `public-website-ux.spec.ts` |

## Office Bookings page (`/admin/bookings/`)

All covered by `booking-admin-management.spec.ts` (30 tests): list and status filter (server-side, stale replies
ignored, failure alert), confirm / cancel / complete with the allowed actions per status, assign and unassign (active
employees only), status history, the day view per employee (empty, failures, deactivated employees), and managers
are refused the page.

## Not covered

| ID | Scenario | Why |
| --- | --- | --- |
| BOOK-27 | Two customers book the last slot at the same moment | Needs the real API and database |
| BOOK-28 | Confirmation email or SMS to the customer | Not sent by the web app; backend |
| BOOK-29 | The WhatsApp button opens WhatsApp with the draft message | Opens an external app; only the button is checked |

## Findings

1. **Fixed:** choosing a date in the past still asked the server for that day's times, although the page hid
   them (BOOK-03).
