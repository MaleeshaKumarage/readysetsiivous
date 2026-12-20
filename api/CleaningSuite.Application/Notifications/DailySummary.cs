using CleaningSuite.Application.WorkQueue;

namespace CleaningSuite.Application.Notifications;

/// <summary>
/// The office's morning summary: today's visits, how many have no cleaner, and what needs action. The numbers come from
/// the Work queue, so they match what the summary opens. Sent once a day to admins and managers.
/// </summary>
public static class DailySummary
{
    public const string Kind = "StaffDailySummary";

    /// <summary>Sent from 07:00 tenant time. A summary missed while the server was down still goes out until noon, never later.</summary>
    public static readonly TimeOnly SendFrom = new(7, 0);
    public static readonly TimeOnly SendUntil = new(12, 0);

    public static bool IsDue(DateTime localNow) => TimeOnly.FromDateTime(localNow) is var time && time >= SendFrom && time < SendUntil;

    public sealed record Counts(int VisitsToday, int WithoutCleanerToday, int VisitsNeedingAction, int PartnerRequestsNeedingAction, int BookingsNeedingAction);

    /// <summary>Reads the counts for a tenant-local day from the Work queue, by its own rules.</summary>
    public static async Task<Counts> CountAsync(IWorkQueueReader queue, DateOnly today, CancellationToken ct)
    {
        var day = today.ToString("yyyy-MM-dd");
        var todays = (await queue.ReadAsync(new WorkQueueQuery(WorkQueueViews.NeedsAction, "shift", null, 0, 1, day, day), ct)).Counts;
        var unassigned = (await queue.ReadAsync(new WorkQueueQuery(WorkQueueViews.NeedsAction, "shift", null, 0, 1, day, day, UnassignedOnly: true), ct)).Counts;
        async Task<int> NeedsAction(string source) => (await queue.ReadAsync(new WorkQueueQuery(WorkQueueViews.NeedsAction, source, null, 0, 1), ct)).Counts[WorkQueueViews.NeedsAction];
        var visitsToday = WorkQueueViews.All.Where(v => v != WorkQueueViews.Cancelled).Sum(v => todays.GetValueOrDefault(v));
        return new(visitsToday, unassigned.GetValueOrDefault(WorkQueueViews.NeedsAction), await NeedsAction("shift"), await NeedsAction("partner"), await NeedsAction("booking"));
    }

    /// <summary>Example: "2 visits today, 2 without a cleaner. Needs action: 3 visits, 1 partner request."</summary>
    public static string Text(Counts c)
    {
        var today = c.VisitsToday == 0 ? "No visits today."
            : $"{Plural(c.VisitsToday, "visit")} today, {(c.WithoutCleanerToday == 0 ? "all with an employee" : $"{c.WithoutCleanerToday} without an employee")}.";
        var action = new[] { (c.VisitsNeedingAction, "visit"), (c.PartnerRequestsNeedingAction, "partner request"), (c.BookingsNeedingAction, "booking") }
            .Where(x => x.Item1 > 0).Select(x => Plural(x.Item1, x.Item2)).ToList();
        return $"{today} {(action.Count == 0 ? "Nothing needs action." : $"Needs action: {string.Join(", ", action)}.")}";
    }

    private static string Plural(int count, string noun) => $"{count} {noun}{(count == 1 ? "" : "s")}";
}
