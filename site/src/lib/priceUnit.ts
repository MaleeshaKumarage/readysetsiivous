// The unit a branch price is charged in, so a price never shows as a bare amount.
export function priceUnit(mode?: string | null): string {
  return mode === 'Hourly' ? '/ hour' : mode === 'Monthly' ? '/ month' : mode === 'PerOccurrence' ? '/ visit' : '';
}

// The basis of the price in force today: the API's own value, or the latest dated version that has started.
export function currentPriceMode(branch: { pricingMode?: string | null; priceVersions?: { effectiveFrom: string; mode: string }[] | null }, today = new Date().toISOString().slice(0, 10)): string | null {
  if (branch.pricingMode) return branch.pricingMode;
  const started = (branch.priceVersions ?? []).filter(v => v.effectiveFrom <= today).sort((a, b) => a.effectiveFrom.localeCompare(b.effectiveFrom));
  return started.at(-1)?.mode ?? null;
}
