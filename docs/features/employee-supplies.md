# Employee supplies

Who has enough cleaning supplies, and who is running out, without counting bottles. Release 4 of keys and supplies.

## In the office

Inventory, **Employee supplies** lists every active employee. Tracking is off until the office presses **Change** on a person, switches on **Track supplies** and chooses the items they use from the Items tab. Leave it off for someone who gets supplies elsewhere: no weekly check, no reminders, no warnings. Partner contractors are not listed.

People who are Out of something come first, then Low, then those who have not checked for two weeks. The buttons above the list show only who needs something, who has not checked, or who is not tracked.

## On the phone

A tracked employee sees a reminder above their schedule when a week has passed since their last check. Under Inventory, **My supplies**, they tap Enough, Low or Out for each item and send it.

- Low and Out items go on one supply request, with how many they need (1 unless they change it).
- An item that is already on an open request is not asked for again.
- Marking the request fulfilled in **Supply requests** sets its items back to Enough. Declining it leaves the level as it was, so the next check asks again.

## How it is stored

`EmployeeSupplies` has the employee's own id, so there is one per employee, with the chosen items, their levels and the time of the last check. Changes carry the version, so an older copy is refused with a 409. Items retired from the catalogue are left out of the list and the check.

| Endpoint | Who |
|---|---|
| `GET /api/v1/admin/employee-supplies`, `PUT /api/v1/admin/employee-supplies/{employeeId}` | admin and manager, as for supply requests |
| `GET /api/v1/me/supplies`, `POST /api/v1/me/supplies/check` | the signed-in employee, their own only |

For items that are counted, such as bed linen and towels, see [stock with employees](employee-stock.md).
