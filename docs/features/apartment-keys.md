# Apartment keys

Releases 1 to 3 of keys and supplies. Every physical key belongs to one apartment (a customer's branch) and has one holder at a time.

## Where

- **Inventory, Keys** (`/admin/inventory/`): all apartments with their keys, search, and a filter by where a key is.
- **Customer, Branches** (`/admin/companies/customer/?section=properties`): the same keys for one customer's apartments.

Both are for administrators only, like the rest of Inventory. Managers and employees see key numbers only through pickups, handovers and the keys they have.

## Rules

- A key is in the office, with an employee, with the customer, or missing. Marking it missing needs a reason and keeps who had it last.
- A number is used once among an apartment's keys in use, ignoring case. Copies get their own number, such as 4721-1 and 4721-2.
- Each key gets a running tag per tenant (K-001). Only the tag goes on the key ring, so a lost ring does not tell which door it opens.
- Only active staff can be given a key. Partner accounts cannot.
- Keys are not deleted. A key that is no longer used is retired with a reason; it leaves the lists and its number can be used again. A key with an employee must be taken back first.
- Removing a branch, or clearing or removing a customer, is refused while a key is in the office, with an employee or missing. Returned and retired keys are removed with the branch.
- Every step is kept in the key's history with who, when and why. Calls are also in the activity log, area `Key`.

## API

`ApartmentKeyService`, all under `/api/v1/admin/keys` with the admin policy:

| Call | Does |
| --- | --- |
| `GET /?companyId=` | Keys in use, for all customers or one |
| `GET /apartments` | Active apartments of active customers, for the add form |
| `POST /` | Registers up to 50 numbers at once; one refused number saves nothing |
| `PUT /{id}` | Corrects the number, what it opens or the notes |
| `POST /{id}/move` | `place`: `Office`, `Employee` (with `employeeId`), `Customer`, `Missing` or `Retired` (both with `reason`) |

`PUT` and `move` send the key's `version`; a stale one is answered with 409.

## Pickups and handovers

Completing a key request says which keys changed hands. The employee's Keys section, the Work queue and the Scheduler use the same form (`KeyRequestComplete`), and `KeyHandling` applies it in the same save as the request.

- A pickup lists the apartment's keys that are with the customer. Ticked keys are then with the assigned employee, also when the office completes the request.
- A handover lists the keys in the office or with an employee, and says where each one is. Ticked keys are then with the customer.
- Keys start unticked. A pickup needs at least one key. A handover needs one unless the apartment has no registered keys we hold.
- A number that is not in the list can be typed; it is registered for the apartment. A number already registered elsewhere is refused with where that key is.
- A key that was expected but not ticked stays where it was, and its history says so. For a handover, only keys the assigned employee carries count as expected.
- The request keeps the numbers as they were (`PartnerKeyRequest.Keys`). Partners do not see `keys` or `keyChoices`.
- Requests completed earlier have no keys. A page loaded before this release sends only the revision, and the request completes without keys.

`POST .../key-requests/{id}/complete` takes `revision`, `keyIds` and `newNumbers`.

## Keys I have

The employee's Keys section lists the keys they have: `GET /api/v1/me/keys`. `POST /api/v1/me/keys/{id}/move` accepts only `Office` or `Missing` (with a reason), and only for a key the caller has.

## In the ledger

A person's work list (Ledger, a person) shows their completed pickups and handovers by the job's day, with the key numbers, and can be filtered to cleaning or keys. The pay statement PDF and the employee's work summary PDF have the same jobs under "Key handling".

Key jobs carry no hours and no pay. They are a separate list on the person (`LedgerPerson.KeyJobs`), so income, pay, VAT and profit are the same with and without them. Someone who only handled keys in the month is listed with nothing to pay. Jobs completed before key numbers were recorded say so.

## Related

[Employee supplies](employee-supplies.md) and [key and supply warnings](office-warnings.md).
