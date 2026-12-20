using CleaningSuite.Application.Common;
using CleaningSuite.Application.Shifts;
using CleaningSuite.Application.Tenants;
using CleaningSuite.Domain.Employees;
using CleaningSuite.Domain.Shifts;
using FluentValidation;
using FluentValidation.Results;

namespace CleaningSuite.Application.Employees;

public interface ISpecialPayRepository
{
    Task<IReadOnlyList<SpecialPayAgreement>> ListAsync(CancellationToken ct = default);
    Task<IReadOnlyList<SpecialPayAgreement>> ListForEmployeeAsync(Guid employeeId, CancellationToken ct = default);
    Task<SpecialPayAgreement?> GetAsync(Guid id, CancellationToken ct = default);
    Task SaveAsync(SpecialPayAgreement agreement, CancellationToken ct = default);
}

/// <summary>A new agreement. VisitStartUtc set: for that visit only (its current start); otherwise for the work order from EffectiveFrom.</summary>
public record CreateSpecialPayRequest(Guid ShiftId, DateTime? VisitStartUtc, DateOnly? EffectiveFrom, DateOnly? EndsOn,
    decimal? HourlyRateNet, decimal? ExtraPerVisitNet, string Reason);

/// <summary>A change from a date (work order), or the new terms of a one-visit agreement (EffectiveFrom is then ignored).</summary>
public record ChangeSpecialPayRequest(DateOnly? EffectiveFrom, decimal? HourlyRateNet, decimal? ExtraPerVisitNet, string Reason);

public record EndSpecialPayRequest(DateOnly EndsOn);

public record SpecialPayResponse(Guid Id, Guid EmployeeId, Guid ShiftId, string ShiftName, string Scope, DateTime? VisitStartUtc,
    DateOnly? EndsOn, IReadOnlyList<SpecialPayVersion> Versions);

/// <summary>The agreement that sets one cleaner's pay for one visit, and the version in force.</summary>
public record SpecialPayMatch(SpecialPayAgreement Agreement, SpecialPayVersion Version);

/// <summary>
/// Finds the special pay for a cleaner's visit: a one-visit agreement first, then the work order agreement in force on the
/// visit's local date. Reads only.
/// </summary>
public sealed class SpecialPayLookup
{
    private readonly ILookup<(Guid EmployeeId, Guid ShiftId), SpecialPayAgreement> byWork;
    public static readonly SpecialPayLookup Empty = new([]);
    public SpecialPayLookup(IEnumerable<SpecialPayAgreement> agreements) => byWork = agreements.ToLookup(a => (a.EmployeeId, a.ShiftId));

    public SpecialPayMatch? For(Guid employeeId, Guid shiftId, VisitKey visit, DateOnly localDate)
    {
        var agreements = byWork[(employeeId, shiftId)].ToArray();
        var single = agreements.FirstOrDefault(a => a.IsVisit && visit.Matches(a));
        if (single?.VersionOn(localDate) is { } own) return new(single, own);
        foreach (var agreement in agreements.Where(a => !a.IsVisit).OrderByDescending(a => a.CreatedUtc))
            if (agreement.VersionOn(localDate) is { } version) return new(agreement, version);
        return null;
    }
}

/// <summary>A visit's lasting identity: its generated start (kept through a move), or its extra visit record.</summary>
public readonly record struct VisitKey(DateTime? OriginalStartUtc, Guid? ExceptionId)
{
    public bool Matches(SpecialPayAgreement a) => ExceptionId is { } id ? a.VisitExceptionId == id
        : a.VisitExceptionId is null && a.VisitOriginalStartUtc is { } s && OriginalStartUtc is { } o && Utc(s) == Utc(o);

    /// <summary>Maps a visit's current start to its key, from the work order's visit records.</summary>
    public static Func<DateTime, VisitKey> Resolver(IReadOnlyList<ShiftOccurrenceException> exceptions)
    {
        var extra = exceptions.Where(x => x.Status == ShiftOccurrenceExceptionStatus.Extra).GroupBy(x => Utc(x.StartUtc)).ToDictionary(g => g.Key, g => g.First().Id);
        var moved = exceptions.Where(x => x.Status == ShiftOccurrenceExceptionStatus.Moved && x.OriginalStartUtc.HasValue)
            .GroupBy(x => Utc(x.StartUtc)).ToDictionary(g => g.Key, g => Utc(g.First().OriginalStartUtc!.Value));
        return start =>
        {
            var at = Utc(start);
            if (extra.TryGetValue(at, out var id)) return new(null, id);
            return new(moved.TryGetValue(at, out var original) ? original : at, null);
        };
    }

    /// <summary>The current start of the visit an agreement is for, or null when it no longer exists in the records.</summary>
    public static DateTime? CurrentStart(SpecialPayAgreement a, IReadOnlyList<ShiftOccurrenceException> exceptions)
    {
        if (a.VisitExceptionId is { } id) return exceptions.FirstOrDefault(x => x.Id == id)?.StartUtc;
        if (a.VisitOriginalStartUtc is not { } original) return null;
        var move = exceptions.FirstOrDefault(x => x.Status == ShiftOccurrenceExceptionStatus.Moved && x.OriginalStartUtc is { } o && Utc(o) == Utc(original));
        return move?.StartUtc ?? Utc(original);
    }

    private static DateTime Utc(DateTime value) => DateTime.SpecifyKind(value, DateTimeKind.Utc);
}

/// <summary>
/// Special pay agreed with a cleaner. Owners and admins only: the API exposes it under the finance policy, and managers never
/// see pay. Changes add a version from a date, and an agreement is closed with an end date, so the ledger for earlier months
/// keeps the pay it had.
/// </summary>
public class SpecialPayService(ISpecialPayRepository agreements, IEmployeeRepository employees, IShiftRepository shifts,
    ITenantProfileRepository profiles, ITenantContext tenant)
{
    private const int MaxReason = 500;

    public async Task<IReadOnlyList<SpecialPayResponse>> ListAsync(Guid employeeId, CancellationToken ct)
    {
        _ = await employees.GetByIdAsync(employeeId, ct) ?? throw new NotFoundException("Employee", employeeId);
        var list = new List<SpecialPayResponse>();
        foreach (var a in (await agreements.ListForEmployeeAsync(employeeId, ct)).OrderBy(a => a.CreatedUtc))
            list.Add(await ResponseAsync(a, ct));
        return list;
    }

    public async Task<SpecialPayResponse> CreateAsync(Guid employeeId, CreateSpecialPayRequest request, CancellationToken ct)
    {
        _ = await employees.GetByIdAsync(employeeId, ct) ?? throw new NotFoundException("Employee", employeeId);
        var shift = await shifts.GetAsync(request.ShiftId, ct) ?? throw new NotFoundException("Shift", request.ShiftId);
        var terms = Terms(request.HourlyRateNet, request.ExtraPerVisitNet, request.Reason);
        var existing = (await agreements.ListForEmployeeAsync(employeeId, ct)).Where(a => a.ShiftId == shift.Id).ToArray();
        var agreement = new SpecialPayAgreement { EmployeeId = employeeId, ShiftId = shift.Id };
        if (request.VisitStartUtc is { } start)
        {
            if (request.EndsOn.HasValue) Invalid("A one-visit agreement has no end date.");
            var exceptions = await ExceptionsAsync(shift.Id, ct);
            var key = VisitKey.Resolver(exceptions)(start);
            if (existing.Any(a => a.IsVisit && key.Matches(a))) Invalid("This visit already has special pay for this employee. Change it instead.");
            agreement.Scope = SpecialPayAgreement.ScopeVisit;
            agreement.VisitOriginalStartUtc = key.OriginalStartUtc;
            agreement.VisitExceptionId = key.ExceptionId;
            var (_, zone) = await TenantTimeZone.LoadAsync(profiles, tenant, ct);
            agreement.Versions.Add(terms with { EffectiveFrom = DateOnly.FromDateTime(TenantTimeZone.LocalDate(DateTime.SpecifyKind(start, DateTimeKind.Utc), zone)) });
        }
        else
        {
            if (request.EffectiveFrom is not { } from) { Invalid("Choose the date the special pay starts from."); return null!; }
            if (request.EndsOn is { } end && end < from) Invalid("The end date cannot be before the start date.");
            // One work order agreement per cleaner at a time: a new rate is a change from a date on the agreement in force.
            if (existing.Any(a => !a.IsVisit && (a.EndsOn is null || a.EndsOn >= from)))
                Invalid("This employee already has special pay for this work order. Change it from a date instead.");
            agreement.EndsOn = request.EndsOn;
            agreement.Versions.Add(terms with { EffectiveFrom = from });
        }
        await agreements.SaveAsync(agreement, ct);
        return await ResponseAsync(agreement, ct);
    }

    public async Task<SpecialPayResponse> ChangeAsync(Guid employeeId, Guid id, ChangeSpecialPayRequest request, CancellationToken ct)
    {
        var agreement = await OwnAsync(employeeId, id, ct);
        var terms = Terms(request.HourlyRateNet, request.ExtraPerVisitNet, request.Reason);
        if (agreement.IsVisit)
            agreement.Versions = [terms with { EffectiveFrom = agreement.Versions[^1].EffectiveFrom }];
        else
        {
            if (request.EffectiveFrom is not { } from) { Invalid("Choose the date the change starts from."); return null!; }
            var latest = agreement.Versions.Max(v => v.EffectiveFrom);
            if (from < latest) Invalid($"A change starts on or after the latest one ({latest:yyyy-MM-dd}).");
            if (agreement.EndsOn is { } end && from > end) Invalid($"This agreement ended on {end:yyyy-MM-dd}. Add a new one instead.");
            // A change on the same date corrects that version; a later date adds one, so earlier visits keep their pay.
            agreement.Versions.RemoveAll(v => v.EffectiveFrom == from);
            agreement.Versions.Add(terms with { EffectiveFrom = from });
        }
        agreement.UpdatedUtc = DateTime.UtcNow;
        await agreements.SaveAsync(agreement, ct);
        return await ResponseAsync(agreement, ct);
    }

    public async Task<SpecialPayResponse> EndAsync(Guid employeeId, Guid id, EndSpecialPayRequest request, CancellationToken ct)
    {
        var agreement = await OwnAsync(employeeId, id, ct);
        if (agreement.IsVisit) Invalid("A one-visit agreement has no end date. Change it instead.");
        var first = agreement.Versions.Min(v => v.EffectiveFrom);
        if (request.EndsOn < first) Invalid($"The end date cannot be before the agreement starts ({first:yyyy-MM-dd}).");
        if (request.EndsOn < agreement.Versions.Max(v => v.EffectiveFrom)) Invalid("The end date cannot be before the latest change.");
        agreement.EndsOn = request.EndsOn;
        agreement.UpdatedUtc = DateTime.UtcNow;
        await agreements.SaveAsync(agreement, ct);
        return await ResponseAsync(agreement, ct);
    }

    private async Task<SpecialPayAgreement> OwnAsync(Guid employeeId, Guid id, CancellationToken ct)
    {
        var agreement = await agreements.GetAsync(id, ct);
        // Another cleaner's agreement reads as not found, so an id from one profile never changes another's pay.
        if (agreement is null || agreement.EmployeeId != employeeId) throw new NotFoundException("SpecialPayAgreement", id);
        return agreement;
    }

    private static SpecialPayVersion Terms(decimal? rate, decimal? extra, string? reason)
    {
        if (rate is null && extra is null) Invalid("Enter an hourly rate, an extra per visit, or both.");
        if (rate is <= 0) Invalid("The hourly rate must be more than zero.");
        if (extra is < 0) Invalid("The extra per visit cannot be negative.");
        if (rate is null && extra is 0) Invalid("An extra of zero changes nothing. Enter an amount or an hourly rate.");
        var text = reason?.Trim() ?? "";
        if (text.Length == 0) Invalid("Give the reason for the special pay.");
        if (text.Length > MaxReason) Invalid($"Keep the reason under {MaxReason} characters.");
        return new(default, rate is { } r ? decimal.Round(r, 2) : null, extra is { } e ? decimal.Round(e, 2) : null, text, DateTime.UtcNow);
    }

    private async Task<IReadOnlyList<ShiftOccurrenceException>> ExceptionsAsync(Guid shiftId, CancellationToken ct) =>
        await shifts.ListOccurrenceExceptionsAsync(shiftId, new DateTime(2000, 1, 1, 0, 0, 0, DateTimeKind.Utc),
            new DateTime(2200, 1, 1, 0, 0, 0, DateTimeKind.Utc), ct) ?? [];

    private async Task<SpecialPayResponse> ResponseAsync(SpecialPayAgreement a, CancellationToken ct)
    {
        var shift = await shifts.GetAsync(a.ShiftId, ct);
        DateTime? visitStart = a.IsVisit ? VisitKey.CurrentStart(a, await ExceptionsAsync(a.ShiftId, ct)) : null;
        return new(a.Id, a.EmployeeId, a.ShiftId, shift?.Name ?? "Deleted work order", a.Scope, visitStart, a.EndsOn,
            a.Versions.OrderBy(v => v.EffectiveFrom).ToArray());
    }

    private static void Invalid(string message) => throw new ValidationException([new ValidationFailure("SpecialPay", message)]);
}
