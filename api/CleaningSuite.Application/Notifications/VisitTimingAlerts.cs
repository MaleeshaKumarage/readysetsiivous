namespace CleaningSuite.Application.Notifications;

/// <summary>
/// Office alerts for visits that slip: nobody has started an assigned visit an hour after its start, or a started visit
/// is still not finished an hour after its scheduled end. Each is reported once, and only within a few hours of
/// becoming late, so a server restart never reports old visits.
/// </summary>
public static class VisitTimingAlerts
{
    public const string NotStarted = "StaffVisitNotStarted";
    public const string RunningLate = "StaffVisitRunningLate";
    public static readonly TimeSpan Grace = TimeSpan.FromHours(1);
    public static readonly TimeSpan ReportFor = TimeSpan.FromHours(3);

    public sealed record VisitWork(DateTime StartUtc, DateTime EndUtc, IReadOnlyList<Guid> EmployeeIds, bool Cancelled);
    public sealed record FormState(Guid EmployeeId, bool Started, bool Submitted);

    /// <summary>The alert a visit needs now, or null. Unassigned visits are left to the morning summary.</summary>
    public static string? Due(VisitWork visit, IReadOnlyList<FormState> forms, DateTime nowUtc)
    {
        if (visit.Cancelled || visit.EmployeeIds.Count == 0) return null;
        if (visit.EmployeeIds.All(id => forms.Any(f => f.EmployeeId == id && f.Submitted))) return null;
        var started = forms.Any(f => f.Started || f.Submitted);
        return !started ? (Within(visit.StartUtc + Grace, nowUtc) ? NotStarted : null)
            : Within(visit.EndUtc + Grace, nowUtc) ? RunningLate : null;
    }

    private static bool Within(DateTime dueUtc, DateTime nowUtc) => nowUtc >= dueUtc && nowUtc < dueUtc + ReportFor;

    /// <summary>Example: "Cleaner: Aino Korhonen. Visit: Apartment, 9 Dec 08:00."</summary>
    public static string Text(IReadOnlyList<string> cleaners, string? visit) =>
        $"{(cleaners.Count == 0 ? "" : $"{(cleaners.Count == 1 ? "Cleaner" : "Cleaners")}: {string.Join(", ", cleaners)}. ")}{visit}".Trim();
}
