/**
 * Tables inside .admin-card-table become one card per row on a phone (see admin.css). A cell without its own data-label
 * takes its column's header, so a card reads "Status: Approved" without the header row. The first cell leads the card as
 * its title and takes no label. Labels written by a page are kept.
 */
export function labelPhoneCards(root: ParentNode = document) {
  root.querySelectorAll<HTMLTableElement>('.admin-card-table table, table.admin-card-table').forEach(table => {
    const headerRow = table.tHead?.rows[0];
    if (!headerRow) return;
    const headers: string[] = [];
    for (const th of Array.from(headerRow.cells)) for (let i = 0; i < th.colSpan; i++) headers.push((th.textContent ?? '').trim());
    for (const body of Array.from(table.tBodies)) for (const row of Array.from(body.rows)) {
      let column = 0;
      Array.from(row.cells).forEach((cell, index) => {
        // The first cell is the card's title (styled by position in admin.css), so it takes no label.
        if (index > 0 && !cell.hasAttribute('data-label') && cell.colSpan === 1 && headers[column]) cell.dataset.label = headers[column];
        column += cell.colSpan;
      });
    }
  });
}
