// Each company sets its own deep cleaning price, and a visit freezes it when it becomes Deep.
// The server refuses Deep for a company without a price.

/** €12.50 style, two decimals. */
export function formatEuro(value: number): string { return `€${value.toFixed(2)}`; }

/** The note shown next to a Deep choice: what it adds, or that the company has no price yet. Undefined means not loaded yet. */
export function deepPriceNote(priceNet: number | null | undefined, subject = 'this visit'): string {
 if (priceNet === undefined) return `Deep cleaning adds the customer's deep cleaning price excl. VAT to ${subject}.`;
  return priceNet === null
    ? 'This customer has no deep cleaning price yet. Set it on the customer\'s page before choosing Deep.'
    : `Deep cleaning adds ${formatEuro(priceNet)} excl. VAT to ${subject}.`;
}
