# Login scenarios

The sign-in paths the web app has, what each should do, and the test that covers it. This is the first part of the
end-to-end scenario log; other areas follow in their own files ([booking](booking-scenarios.md)).

Sign-in uses Keycloak (PKCE, public client, token in memory). Every portal checks the session itself with `initAuth()`,
then the office and manager areas verify the login against `GET /api/v1/me` before showing anything. `login()` always
returns the person to the portal screen, `/account/` (see `site/src/lib/loginReturn.ts`).

How the browser tests sign in: the mocked suite (`playwright.config.ts`) replaces Keycloak with
`window.__MOCK_AUTHED__` / `__MOCK_ROLES__` / `__MOCK_AUTH_ERROR__` and `sessionStorage.__MOCK_LOGGED_OUT__`. A real
PKCE login against an owned Keycloak runs only in `playwright.auth-live.config.ts`. Scenarios marked **live only** need
that suite or a person on shared dev; the mock cannot show them.

Status: **new** = added in `e2e/login-paths.spec.ts`; **covered** = an existing spec; **live only**; **gap**.

## Portal screen (`/account/`)

| ID | Scenario | Expected | Status |
| --- | --- | --- | --- |
| LOGIN-01 | Signed-out visitor opens `/account/`, then signs in | Only the sign-in prompt, no Profile / Sign out, no API reads. After sign-in: "Account ready" with one tile per portal the login can open | new |
| LOGIN-02 | Login with no employee profile and no admin role | "Your login is not linked to an employee. Contact your tenant administrator." No portals. Sign out still works | new |
| LOGIN-03 | `/me` fails | The server's `detail` is shown; with no detail, "Could not verify your account. Please try again." | new |
| LOGIN-04 | Sign out from `/account/`, then reload | Back to the sign-in prompt; stays signed out after reload, with no further reads | new |
| LOGIN-12 | Login from another tenant's realm | "This login belongs to a different tenant…" and not shown as ready | covered: `employee-invite.spec.ts` "mismatched account realm" |
| LOGIN-13 | Invalid `?tenant=` in an invitation link | Login does not start | covered: `employee-invite.spec.ts` "invalid tenant link" |
| LOGIN-14 | Which tiles each role gets (partner, manager+employee, admin+employee, employee, admin without profile) | Only the portals the login may open | covered: `account-sections.spec.ts`, LOGIN-01 |
| LOGIN-15 | Partner whose company is disabled | "Partner access is unavailable…", no portal link, no company reads | covered: `partner-owner.spec.ts` "disabled company account" |

## Office (`/admin/…`)

| ID | Scenario | Expected | Status |
| --- | --- | --- | --- |
| LOGIN-05 | Signed-out deep link (`/admin/employees/`), then sign in | Admin sign-in card, no navigation, no office reads; signed in, the page opens | new (see finding 1) |
| LOGIN-06 | Employee login opens `/admin/` | "Admin access required", Portals link to `/account/?tenant=…`, no office reads; Sign out works | new |
| LOGIN-07 | Admin whose employee profile is deactivated | "Admin access required", no office reads | new |
| LOGIN-08 | Sign out when removing the push device fails, and the person chooses "Sign out anyway" | Asked once, then signed out | new |
| LOGIN-16 | Same, but the person cancels | "Sign-out failed. Please retry.", still signed in | covered: `admin.spec.ts` "a failed sign-out says so" |
| LOGIN-17 | Push-device removal hangs | Sign-out finishes after the 5 s limit | covered: `admin.spec.ts` "sign-out completes when removing the push device stalls" |
| LOGIN-18 | Signed-out `/admin/` and sign out from the header | Sign-in card; sign out returns to it | covered: `admin.spec.ts` |
| LOGIN-19 | Session check throws | "Could not verify access" + Retry verification, which recovers | covered: `admin-scope.spec.ts` |
| LOGIN-20 | `/me` 401/403, other realm, stale role, malformed roles, non-admin roles on direct navigation | Refused, no office reads | covered: `admin-scope.spec.ts` |
| LOGIN-21 | `/me` network error or HTTP 5xx | Error with support reference (ACCESS-NETWORK / ACCESS-HTTP-nnn) and retry | covered: `admin-scope.spec.ts`, `lifecycle-critical-ten.spec.ts` |
| LOGIN-22 | "Checking login…" while the session is checked | Shown until the check ends | gap: `lifecycle-nav-polish.spec.ts` only waits for it to go |

## Manager, employee, partner and inventory

| ID | Scenario | Expected | Status |
| --- | --- | --- | --- |
| LOGIN-09 | Signed-out `/manager/`, then an administrator signs in | Only Sign in, no Sign out, no reads; then operations open | new |
| LOGIN-23 | Employee / no-role / stale-role / unbound manager | "Access denied…", no operations | covered: `manager.spec.ts` |
| LOGIN-24 | Manager `/me` fails, then retry | Error and Retry verification | covered: `manager.spec.ts` |
| LOGIN-25 | Manager sign out | Operational access removed | covered: `manager.spec.ts` |
| LOGIN-10 | Session check fails on `/me/shifts/` | Sign-in prompt, not an endless loading screen; no shift reads | new (found and fixed a bug: it loaded forever) |
| LOGIN-26 | Signed-out `/me/shifts/` | "Sign in to view your shifts.", no shift reads | covered: `my-shifts.spec.ts` |
| LOGIN-27 | Session check fails on the Inventory tab | Sign-in prompt, not "Loading…" | covered: `my-shifts-sections.spec.ts` |
| LOGIN-11 | Office login opens `/partner/` | "Access denied. An active partner account…", no partner reads | new |
| LOGIN-28 | Partner signs in, uses Account, signs out, reloads | Portal, then signed out and stays so | covered: `partner-cancellation.spec.ts` |

## Real Keycloak (live only)

| ID | Scenario | Where |
| --- | --- | --- |
| LOGIN-29 | PKCE login, token refresh, API access with the right audience, browser logout | `api-audience-live.spec.ts` (owned Keycloak) |
| LOGIN-30 | Wrong password, unknown user, locked or disabled user on the Keycloak page | gap: Keycloak's own page; needs the live suite |
| LOGIN-31 | Token expires and refresh fails mid-session: `refreshToken()` starts a new login | gap: live only |
| LOGIN-32 | Invited employee and manager sign in for real; reinvite; a stale role is refused | `employee-invite-live.spec.ts` (live) |

## Findings

1. **Deep links are lost on a real sign-in.** `login()` always returns to `/account/`, so someone who opens
   `/admin/employees/` signed out lands on the portal screen, not the page they opened. LOGIN-05 passes only because
   the mock reloads the current page. This looks deliberate (the portal screen lists every portal), but it should be
   confirmed; if not, pass the current path through `loginReturnPath()`, which already only accepts same-site paths.
2. **Fixed:** My shifts did not handle a failed session check and showed its loading screen forever (LOGIN-10).
