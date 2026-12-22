// Each company sets its own deep and super deep cleaning prices, and a visit freezes the price of its type when it
// becomes Deep or SuperDeep. The server refuses either type for a company without a price for it.

/** €12.50 style, two decimals. */
export function formatEuro(value: number): string { return `€${value.toFixed(2)}`; }

/** The cleaning types a visit can have, in the order they are offered. */
export type CleaningType = 'Normal' | 'Deep' | 'SuperDeep';
export const CLEANING_TYPES: CleaningType[] = ['Normal', 'Deep', 'SuperDeep'];

/** The short name of a cleaning type: Normal, Deep or Super deep. */
export function cleaningTypeLabel(type: string | null | undefined): string {
  return type === 'SuperDeep' ? 'Super deep' : type === 'Deep' ? 'Deep' : 'Normal';
}

/** Select options for the three cleaning types. With suffix ' cleaning', labels read "Deep cleaning" and so on. */
export function cleaningTypeOptions(suffix = ''): { value: CleaningType; label: string }[] {
  return CLEANING_TYPES.map(value => ({ value, label: `${cleaningTypeLabel(value)}${suffix}` }));
}

/** Any known type, or Normal. */
export function asCleaningType(value: string | null | undefined): CleaningType {
  return value === 'Deep' || value === 'SuperDeep' ? value : 'Normal';
}

/** True for a type billed with a surcharge: Deep or SuperDeep. */
export function hasSurcharge(type: string | null | undefined): boolean { return type === 'Deep' || type === 'SuperDeep'; }

/** The company's price for the type, from a company or branch record. Undefined for Normal. */
export function companyCleaningPrice(type: string | null | undefined,
  prices: { deepCleaningPriceNet?: number | null; superDeepCleaningPriceNet?: number | null } | null | undefined): number | null | undefined {
  if (!prices) return undefined;
  if (type === 'Deep') return prices.deepCleaningPriceNet ?? null;
  if (type === 'SuperDeep') return prices.superDeepCleaningPriceNet ?? null;
  return undefined;
}

/** The note shown next to a Deep choice: what it adds, or that the company has no price yet. Undefined means not loaded yet. */
export function deepPriceNote(priceNet: number | null | undefined, subject = 'this visit'): string {
  return cleaningPriceNote('Deep', priceNet, subject);
}

/** The note shown next to a Deep or Super deep choice. Undefined price means not loaded yet. */
export function cleaningPriceNote(type: 'Deep' | 'SuperDeep', priceNet: number | null | undefined, subject = 'this visit'): string {
  const name = type === 'SuperDeep' ? 'super deep' : 'deep';
  const Name = type === 'SuperDeep' ? 'Super deep' : 'Deep';
  if (priceNet === undefined) return `${Name} cleaning adds the customer's ${name} cleaning price excl. VAT to ${subject}.`;
  return priceNet === null
    ? `This customer has no ${name} cleaning price yet. Set it on the customer's page before choosing ${Name}.`
    : `${Name} cleaning adds ${formatEuro(priceNet)} excl. VAT to ${subject}.`;
}
