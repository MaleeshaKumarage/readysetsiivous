using CleaningSuite.Domain.Common;

namespace CleaningSuite.Domain.Employees;

/// <summary>
/// Pay agreed with one cleaner on top of, or instead of, their profile rate: for all their visits on a work order, or for one
/// visit. A work order agreement keeps every change as a version from a date, so months already paid keep the pay they had;
/// it is closed with an end date, never deleted. A one-visit agreement has one version.
/// </summary>
public class SpecialPayAgreement : BaseDocument
{
    public const string ScopeWorkOrder = "WorkOrder";
    public const string ScopeVisit = "Visit";

    public Guid EmployeeId { get; set; }
    public Guid ShiftId { get; set; }
    public string Scope { get; set; } = ScopeWorkOrder;
    /// <summary>A one-visit agreement on a generated visit: its generated start, which a move does not change.</summary>
    public DateTime? VisitOriginalStartUtc { get; set; }
    /// <summary>A one-visit agreement on an extra visit: that visit's record.</summary>
    public Guid? VisitExceptionId { get; set; }
    /// <summary>A work order agreement's last day in force, in the tenant's time zone. Null while it runs on.</summary>
    public DateOnly? EndsOn { get; set; }
    public List<SpecialPayVersion> Versions { get; set; } = [];

    public bool IsVisit => Scope == ScopeVisit;

    /// <summary>The version in force on a visit's local date: none before the first version or after the end date.</summary>
    public SpecialPayVersion? VersionOn(DateOnly date)
    {
        if (IsVisit) return Versions.LastOrDefault();
        if (EndsOn is { } end && date > end) return null;
        return Versions.Where(v => v.EffectiveFrom <= date).OrderBy(v => v.EffectiveFrom).LastOrDefault();
    }
}

/// <summary>
/// One version of a special pay agreement. HourlyRateNet replaces the profile rate; ExtraPerVisitNet is added once per visit
/// for this cleaner, never split with others on the visit. At least one of the two is set.
/// </summary>
public record SpecialPayVersion(DateOnly EffectiveFrom, decimal? HourlyRateNet, decimal? ExtraPerVisitNet, string Reason, DateTime ChangedUtc);
