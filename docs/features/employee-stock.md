# Stock with employees

How many of each counted item every employee has now, such as 10 sets of bed linen. Release 6 of keys and supplies.

## Choosing what is counted

Inventory, **Items**, Edit, **Count per employee**. Sprays and other things that run out stay on the weekly Enough, Low or Out check. Counting starts at zero: earlier take log entries are not added, because nobody recorded what was used since.

## What changes a count

| What happened | Who records it | Effect |
|---|---|---|
| Took items from a store | The employee, under Log items taken, with a photo as before | Adds |
| Used | The employee, under My stock | Subtracts |
| Returned to a store | The employee, under My stock | Subtracts |
| Handed to a colleague | The giver sends it, the receiver confirms | Moves when confirmed |
| Given from the office, or counted again | The office, with a reason | Sets the new number |

- While a handover waits, the giver keeps the count but cannot use or give the same items again. The giver can cancel it, and the receiver can say they did not get the items.
- The receiver sees the handover above their schedule. The office can confirm or cancel it for them.
- Nobody can use or give more than they have. A repeated tap carries an old version and is refused with a 409.
- Marking a supply request fulfilled does not change the count, so a pickup that is also logged is not counted twice.

## In the office

Inventory, **Stock with employees** lists everyone and what they have. Choose an item under **Who has** to see who has it and the total. **Open** shows a person's history and lets the office correct the count. A deactivated employee stays on the list while they still have something.

## How it is stored

`EmployeeStock` has the employee's own id and the counts. Every change is also a `StockMove`, saved together with it. Changes share the work reservation, so two answers at once move the items once. Switching an item's counting off hides its counts and keeps them; pickups while it is off are not added, so correct the count after switching it back on.

| Endpoint | Who |
|---|---|
| `GET /api/v1/admin/employee-stock`, `GET .../{employeeId}/history`, `PUT .../{employeeId}`, `POST .../handovers/{id}/answer` | admin and manager |
| `GET /api/v1/me/stock`, `GET .../colleagues` (names only), `POST .../use`, `.../return`, `.../handovers`, `.../handovers/{id}/answer`, `.../handovers/{id}/cancel` | the signed-in employee, their own only |
