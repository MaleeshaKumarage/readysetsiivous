using System.Globalization;
using CleaningSuite.Application.Activity;
using CleaningSuite.Domain.Activity;
using CleaningSuite.Infrastructure.Persistence;
using Marten;

namespace CleaningSuite.Infrastructure.Activity;

public sealed class ActivityFeed(ITenantSession tenant) : IActivityFeed
{
    public const int MaxLimit = 100;
    public const int MaxSearch = 100;

    public async Task<ActivityFeedPage> ListAsync(ActivityFeedQuery q, CancellationToken ct)
    {
        var limit = Math.Clamp(q.Limit, 1, MaxLimit);
        // Entries saved by one call share a time, so the cursor is a time and how many entries at that time were already shown.
        var (before, skip) = ParseCursor(q.Cursor);
        var query = tenant.Session.Query<ActivityEntry>().AsQueryable();
        if (q.EmployeeId is { } employee) query = query.Where(e => e.Actor.EmployeeId == employee);
        if (q.SessionId is { } session) query = query.Where(e => e.Actor.SessionId == session);
        if (!string.IsNullOrWhiteSpace(q.Role)) { var role = q.Role.Trim(); query = query.Where(e => e.Actor.Role == role); }
        if (!string.IsNullOrWhiteSpace(q.Area)) { var area = q.Area.Trim(); query = query.Where(e => e.SubjectType == area); }
        if (q.FromUtc is { } from) { var f = Unspecified(from); query = query.Where(e => e.OccurredUtc >= f); }
        if (q.ToUtc is { } to) { var t = Unspecified(to); query = query.Where(e => e.OccurredUtc < t); }
        if (!string.IsNullOrWhiteSpace(q.Search))
        {
            var text = q.Search.Trim();
            if (text.Length > MaxSearch) text = text[..MaxSearch];
            query = query.Where(e => e.Summary.Contains(text, StringComparison.OrdinalIgnoreCase) || e.Actor.Name.Contains(text, StringComparison.OrdinalIgnoreCase));
        }

        if (before is { } b) { var bu = Unspecified(b); query = query.Where(e => e.OccurredUtc <= bu); }
        var read = await query.OrderByDescending(e => e.OccurredUtc).ThenByDescending(e => e.Id).Take(limit + 1 + skip).ToListAsync(ct);
        var rows = read.Skip(before is null ? 0 : CountAt(read, before.Value, skip)).ToList();

        var page = rows.Take(limit).ToList();
        string? next = null;
        if (rows.Count > limit)
        {
            var last = page[^1].OccurredUtc;
            var shownAtLast = page.Count(e => Same(e.OccurredUtc, last)) + (before is { } prior && Same(prior, last) ? skip : 0);
            next = $"{Utc(last).Ticks.ToString(CultureInfo.InvariantCulture)}:{shownAtLast.ToString(CultureInfo.InvariantCulture)}";
        }

        var sessionIds = page.Select(e => e.Actor.SessionId).Where(x => x.HasValue).Select(x => x!.Value).Distinct().ToArray();
        var sessions = sessionIds.Length == 0 ? new Dictionary<Guid, ActivitySessionDto>()
            : (await tenant.Session.LoadManyAsync<ActivitySession>(ct, sessionIds)).ToDictionary(s => s.Id, ActivitySessionDto.From);
        return new ActivityFeedPage(page.Select(ActivityFeedItem.From).ToList(), next, sessions);
    }

    /// <summary>How many of the leading rows sit at the cursor's time and were shown already.</summary>
    private static int CountAt(IReadOnlyList<ActivityEntry> read, DateTime before, int skip)
    {
        var n = 0;
        while (n < read.Count && n < skip && Same(read[n].OccurredUtc, before)) n++;
        return n;
    }

    private static (DateTime? Before, int Skip) ParseCursor(string? cursor)
    {
        if (string.IsNullOrWhiteSpace(cursor)) return (null, 0);
        var parts = cursor.Split(':');
        if (parts.Length != 2 || !long.TryParse(parts[0], NumberStyles.None, CultureInfo.InvariantCulture, out var ticks)
            || !int.TryParse(parts[1], NumberStyles.None, CultureInfo.InvariantCulture, out var skip)
            || ticks < DateTime.MinValue.Ticks || ticks > DateTime.MaxValue.Ticks || skip > 10_000)
            throw new ArgumentException("The page cursor is not valid.", nameof(cursor));
        return (new DateTime(ticks, DateTimeKind.Utc), skip);
    }

    // The database keeps microseconds, so two times are the same when they agree to the microsecond.
    private static bool Same(DateTime a, DateTime b) => Utc(a).Ticks / 10 == Utc(b).Ticks / 10;
    private static DateTime Utc(DateTime d) => DateTime.SpecifyKind(d, DateTimeKind.Utc);
    private static DateTime Unspecified(DateTime d) => DateTime.SpecifyKind(d.Kind == DateTimeKind.Local ? d.ToUniversalTime() : d, DateTimeKind.Unspecified);
}
