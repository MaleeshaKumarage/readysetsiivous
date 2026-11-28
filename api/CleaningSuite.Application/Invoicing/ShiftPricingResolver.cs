using CleaningSuite.Domain.Invoicing;
using CleaningSuite.Domain.Partners;
using CleaningSuite.Domain.Shifts;
using CleaningSuite.Application.Companies;
using static CleaningSuite.Application.Invoicing.ShiftBillingSettingsService;

namespace CleaningSuite.Application.Invoicing;

/// <summary>
/// The price a shift is billed at: its own contract price, a partner booking's frozen price, the branch price version it
/// was created against, or (for a branch main shift) the branch price history. Shared by invoicing and the finance
/// ledger, so both read income from the same agreed prices. Reads only; never changes stored documents.
/// </summary>
public static class ShiftPricingResolver
{
    public static async Task<(ShiftBillingProfile Pricing, PartnerCleaningRequest? PartnerRequest)> ResolveAsync(Shift shift,
        IReadOnlyList<PartnerCleaningRequest> partnerRequests, IShiftBillingRepository billing, IBranchRepository branches, CancellationToken ct)
    {
        var pricing = await billing.GetAsync(shift.Id, ct) ?? new ShiftBillingProfile { Id = shift.Id, ShiftId = shift.Id, CreatedUtc = shift.CreatedUtc, UpdatedUtc = shift.CreatedUtc };
        PartnerCleaningRequest? partnerRequest = null;
        if (shift.PartnerRequestId.HasValue)
        {
            partnerRequest = partnerRequests.SingleOrDefault(r => r.Id == shift.PartnerRequestId && r.LinkedShiftId == shift.Id);
            if (partnerRequest is null || partnerRequest.Status == "Cancelled" || !partnerRequest.FirstAcceptedAtUtc.HasValue)
                Invalid("A partner visit has no accepted request or was cancelled. Refresh the selection to continue.");
            pricing = new() { Id = shift.Id, ShiftId = shift.Id, CreatedUtc = partnerRequest!.CreatedUtc, UpdatedUtc = partnerRequest.CreatedUtc, Plans = [new("PerOccurrence", partnerRequest.PriceNet, partnerRequest.VatRatePercent, new(2000, 1, 1))] };
        }
        // A shift with its own contract price bills at that price: a monthly fee or a price per completed visit.
        // A partner booking keeps the price frozen on its request. Shifts without a price keep the branch price below.
        var contractPriced = shift.PricingMode is not null && shift.RateNet is not null && shift.VatRatePercent is not null;
        if (partnerRequest is null && contractPriced)
        {
            var planMode = shift.PricingMode == ShiftPricingMode.Monthly ? "Monthly" : "PerOccurrence";
            pricing = new() { Id = shift.Id, ShiftId = shift.Id, CreatedUtc = pricing.CreatedUtc, UpdatedUtc = pricing.UpdatedUtc,
                Overrides = pricing.Overrides, Plans = [new(planMode, shift.RateNet!.Value, shift.VatRatePercent!.Value, new(2000, 1, 1))] };
        }
        // A shift billed at a branch price reads that version from the branch: one price, never a copy on the shift.
        if (partnerRequest is null && !contractPriced && pricing.BranchPriceEffectiveFrom is { } branchFrom)
        {
            var branchForPrice = await branches.GetAsync(shift.BranchId, ct);
            var version = branchForPrice?.VersionFrom(branchFrom);
            if (version is null) ShiftBillingSettingsService.Invalid($"{shift.Name}: the branch price from {branchFrom:yyyy-MM-dd} is missing. Restore the branch price history before invoicing.");
            pricing = new() { Id = shift.Id, ShiftId = shift.Id, CreatedUtc = pricing.CreatedUtc, UpdatedUtc = pricing.UpdatedUtc,
                BranchPriceEffectiveFrom = branchFrom, Overrides = pricing.Overrides,
                Plans = [new(version!.Mode, version.PriceNet, version.VatRatePercent, new(2000, 1, 1))] };
        }
        // A branch main shift inherits the branch price in force on each visit's date. A partner booking keeps the
        // price and VAT frozen on its request. Visits already on an issued or paid invoice are never billed again.
        // A one-time shift with no price of its own bills at the property's price history, as a visit shift does.
        // Legacy one-time shifts were created before the property price history, so they have no plan of their own.
        if (partnerRequest is null && pricing.Plans.Count == 0 && pricing.BranchPriceEffectiveFrom is null && shift.Schedule.Type == ShiftScheduleType.OneTime)
        {
            var propertyVersions = (await branches.GetAsync(shift.BranchId, ct))?.Versions ?? [];
            if (propertyVersions.Count > 0)
                pricing = new() { Id = shift.Id, ShiftId = shift.Id, CreatedUtc = pricing.CreatedUtc, UpdatedUtc = pricing.UpdatedUtc,
                    Overrides = pricing.Overrides, Plans = PropertyPricePlans.From(propertyVersions) };
        }
        if (shift.IsBranchMain)
        {
            var versions = (await branches.GetAsync(shift.BranchId, ct))?.Versions ?? [];
            var booked = partnerRequests.Where(r => r.LinkedShiftId == shift.Id && r.OccurrenceStartUtc.HasValue
                && r.Status != "Cancelled" && r.FirstAcceptedAtUtc.HasValue).OrderBy(r => r.Id).ToArray();
            // Timestamps come from stored documents only, so two previews of the same data give the same token.
            var stored = await billing.GetAsync(shift.Id, ct);
            pricing = new() { Id = shift.Id, ShiftId = shift.Id, CreatedUtc = stored?.CreatedUtc ?? shift.CreatedUtc, UpdatedUtc = stored?.UpdatedUtc ?? shift.CreatedUtc,
                // The earliest version also prices visits entered for dates before it.
                Plans = PropertyPricePlans.From(versions),
                Overrides = booked.Select(r => new ShiftOccurrencePrice(r.OccurrenceStartUtc!.Value, r.PriceNet, null, r.VatRatePercent))
                    .Concat(pricing.Overrides.Where(o => !booked.Any(r => r.OccurrenceStartUtc == o.OccurrenceStartUtc))).ToList() };
        }
        return (pricing, partnerRequest);
    }
}
