# Apartment keys

Release 1 of keys and supplies. Every physical key belongs to one apartment (a customer's branch) and has one holder at a time.

## Where

- **Inventory, Keys** (`/admin/inventory/`): all apartments with their keys, search, and a filter by where a key is.
- **Customer, Branches** (`/admin/companies/customer/?section=properties`): the same keys for one customer's apartments.

Both are for administrators only, like the rest of Inventory.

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

## Not included yet

Choosing keys in pickups and handovers, key jobs in the ledger, employee supplies, and warnings come in later releases.
