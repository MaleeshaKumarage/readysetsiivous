# Key and supply warnings

The admin **Work queue** opens with the key and supply problems the office should act on. Release 5 of keys and supplies.

| Warning | When it shows |
|---|---|
| A visit without a key | A visit from now to the end of tomorrow where none of the assigned employees has a door key for the apartment |
| A missing key | A key is marked missing |
| Someone left with keys | A deactivated employee still has keys |
| Supplies that are Out | A tracked employee said Out at their last check, with where the request stands |

Each warning links to the Inventory tab where it is fixed (`/admin/inventory/?tab=keys` or `?tab=employee-supplies`). Nothing is stored: warnings are worked out on each read and go away when the cause does.

## When a visit does not warn

- Nobody is assigned yet: the visit already waits in the queue itself.
- One of the assigned employees has a door key. Only keys marked "Apartment" count as door keys.
- The apartment has no registered door key, or every one is with the customer, who then opens the door.
- The employee has an open key pickup for that apartment by the day of the visit.

Managers do not see the warnings, because apartment keys are an administrator's work.

`GET /api/v1/admin/office-warnings` (admin only) returns `id`, `kind`, `title`, `detail` and `href`.
