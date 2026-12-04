using CleaningSuite.Domain.Companies;
using CleaningSuite.Domain.Shifts;

namespace CleaningSuite.Application.Shifts;

/// <summary>Sets one visit's cleaning type, found by its work order and current start. ExceptionId is the visit's record, when it has one.</summary>
public record SetScheduledVisitCleaningType(DateTime StartUtc, string CleaningType, Guid? ExceptionId = null);

/// <summary>A visit's cleaning type. Managers receive it too, so it carries no price.</summary>
public record VisitCleaningDto(Guid ShiftId, DateTime StartUtc, string CleaningType);

/// <summary>Deep cleaning prices: each company sets its own, and a visit freezes it when it becomes Deep.</summary>
public static class DeepCleaningPrice
{
    /// <summary>The company's deep cleaning price, or a refusal that says where to set it.</summary>
    public static decimal Require(Company company) => company.DeepCleaningPriceNet
        ?? throw new ShiftConflictException($"{company.Name} has no deep cleaning price yet. Set it on the company's page under Deep cleaning price, then mark the visit Deep.");

    /// <summary>
    /// The type and frozen price after a change. Normal clears the price. A visit that is already Deep keeps the price it
    /// froze; a visit that becomes Deep freezes the company's current price.
    /// </summary>
    public static (string CleaningType, decimal? DeepSurchargeNet) Apply(string cleaningType, string? currentType, decimal? currentPrice, Company company)
    {
        if (cleaningType != CleaningTypes.Deep) return (CleaningTypes.Normal, null);
        return currentType == CleaningTypes.Deep ? (CleaningTypes.Deep, currentPrice) : (CleaningTypes.Deep, Require(company));
    }

    /// <summary>The price a Deep visit bills: its frozen price, or the legacy amount for a visit marked before prices were per company.</summary>
    public static decimal? Billed(string? cleaningType, decimal? frozen) =>
        cleaningType == CleaningTypes.Deep ? CleaningTypes.DeepSurchargeOf(frozen) : null;
}

/// <summary>Finds each visit's cleaning type from the records that hold it.</summary>
public sealed class VisitCleaningLookup
{
    private readonly Dictionary<(Guid ShiftId, DateTime OriginalStartUtc), VisitCleaningChoice> choices;
    private VisitCleaningLookup(IEnumerable<VisitCleaningChoice> items) =>
        choices = items.GroupBy(x => (x.ShiftId, x.OriginalStartUtc)).ToDictionary(g => g.Key, g => g.OrderByDescending(x => x.UpdatedUtc).First());

    public static async Task<VisitCleaningLookup> LoadAsync(IShiftRepository shifts, IEnumerable<Guid> shiftIds, CancellationToken ct)
    {
        var items = new List<VisitCleaningChoice>();
        foreach (var id in shiftIds.Distinct()) items.AddRange(await shifts.ListVisitCleaningChoicesAsync(id, ct) ?? []);
        return new VisitCleaningLookup(items);
    }

    /// <summary>
    /// The visit's type and billed deep price. An extra visit keeps them on its own record. A generated visit keeps them
    /// under its generated start, which a move does not change.
    /// </summary>
    public (string CleaningType, decimal? DeepSurchargeNet) For(Guid shiftId, ShiftOccurrenceException? extraVisit, DateTime? originalStartUtc)
    {
        if (extraVisit is not null)
        {
            var type = CleaningTypes.Normalize(extraVisit.CleaningType);
            return (type, DeepCleaningPrice.Billed(type, extraVisit.DeepSurchargeNet));
        }
        if (originalStartUtc is { } original && choices.TryGetValue((shiftId, Utc(original)), out var choice))
            return (CleaningTypes.Normalize(choice.CleaningType), DeepCleaningPrice.Billed(choice.CleaningType, choice.DeepSurchargeNet));
        return (CleaningTypes.Normal, null);
    }

    /// <summary>
    /// One work order's visits by current start: an extra visit holds its type and frozen deep price itself; a generated
    /// visit, moved or not, holds them under its generated start. Visits without one are Normal. Invoicing and the finance
    /// ledger both read visits through this, so a Deep visit earns its surcharge in both.
    /// </summary>
    public static async Task<Func<DateTime, (string CleaningType, decimal? DeepSurchargeNet)>> ForShiftAsync(IShiftRepository shifts, Guid shiftId,
        IReadOnlyList<ShiftOccurrenceException> exceptions, CancellationToken ct)
    {
        var cleaning = await LoadAsync(shifts, [shiftId], ct);
        var extraByStart = exceptions.Where(x => x.Status == ShiftOccurrenceExceptionStatus.Extra)
            .GroupBy(x => x.StartUtc).ToDictionary(g => g.Key, g => g.First());
        var originalByStart = exceptions.Where(x => x.Status == ShiftOccurrenceExceptionStatus.Moved && x.OriginalStartUtc.HasValue)
            .GroupBy(x => x.StartUtc).ToDictionary(g => g.Key, g => g.First().OriginalStartUtc!.Value);
        return start => extraByStart.TryGetValue(start, out var extra)
            ? cleaning.For(shiftId, extra, null)
            : cleaning.For(shiftId, null, originalByStart.TryGetValue(start, out var original) ? original : start);
    }

    private static DateTime Utc(DateTime value) => DateTime.SpecifyKind(value, DateTimeKind.Utc);
}
