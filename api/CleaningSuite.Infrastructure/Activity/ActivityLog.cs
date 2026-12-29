using CleaningSuite.Application.Activity;
using CleaningSuite.Domain.Activity;
using CleaningSuite.Infrastructure.Persistence;
using Marten;

namespace CleaningSuite.Infrastructure.Activity;

public sealed class ActivityLog(ITenantSession tenant) : IActivityLog
{
    public const int MaxLimit = 100;
    private const int VisitScanBatch = 200;

    public async Task<ActivityPage> ListForWorkOrderAsync(Guid shiftId, DateTime? visitStartUtc, DateTime? beforeUtc, int limit, CancellationToken ct)
    {
        limit = Math.Clamp(limit, 1, MaxLimit);
        var rows = new List<ActivityEntry>();
        var cursor = beforeUtc;
        // Only the saved changes with their values: a call that changed nothing is in the app-wide log, not here.
        // A visit's entries are found by reading the work order's history newest first in batches: a change's visit lives
        // inside the stored entry, and one work order's history is small enough to scan.
        var batch = visitStartUtc is null ? limit + 1 : VisitScanBatch;
        while (rows.Count <= limit)
        {
            var query = tenant.Session.Query<ActivityEntry>().Where(e => e.SubjectType == ActivityEntry.SubjectWorkOrder && e.SubjectId == shiftId && e.Request == null);
            if (cursor is { } before)
            {
                var b = DateTime.SpecifyKind(before, DateTimeKind.Unspecified);
                query = query.Where(e => e.OccurredUtc < b);
            }
            var read = await query.OrderByDescending(e => e.OccurredUtc).Take(batch).ToListAsync(ct);
            rows.AddRange(visitStartUtc is { } visit ? read.Where(e => About(e, visit)) : read);
            if (read.Count < batch) break;
            cursor = read[^1].OccurredUtc;
        }
        var page = rows.Take(limit).Select(ActivityEntryDto.From).ToList();
        return new ActivityPage(page, rows.Count > limit ? page[^1].OccurredUtc : null);
    }

    private static bool About(ActivityEntry entry, DateTime visitStartUtc)
    {
        var visit = DateTime.SpecifyKind(visitStartUtc, DateTimeKind.Utc);
        bool Same(DateTime? value) => value is { } v && DateTime.SpecifyKind(v, DateTimeKind.Utc) == visit;
        return Same(entry.VisitStartUtc) || entry.Changes.Any(c => Same(c.VisitStartUtc));
    }
}
