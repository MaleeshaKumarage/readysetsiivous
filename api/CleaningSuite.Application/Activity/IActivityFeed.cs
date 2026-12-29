using CleaningSuite.Domain.Activity;

namespace CleaningSuite.Application.Activity;

/// <summary>Reads the whole app's activity log, newest first: sign-ins and every change, by anyone.</summary>
public interface IActivityFeed
{
    Task<ActivityFeedPage> ListAsync(ActivityFeedQuery query, CancellationToken ct);
}

/// <param name="EmployeeId">Only this person.</param>
/// <param name="SessionId">Only what was done in this sign-in.</param>
/// <param name="Area">Only this kind of thing, such as "Invoice" or "Session" for sign-ins.</param>
/// <param name="Search">Text in the summary or the person's name.</param>
/// <param name="Cursor">The previous page's <see cref="ActivityFeedPage.Next"/>.</param>
public sealed record ActivityFeedQuery(Guid? EmployeeId = null, string? Role = null, string? Area = null, Guid? SessionId = null,
    DateTime? FromUtc = null, DateTime? ToUtc = null, string? Search = null, string? Cursor = null, int Limit = 50);

public sealed record ActivityFeedPage(IReadOnlyList<ActivityFeedItem> Items, string? Next, IReadOnlyDictionary<Guid, ActivitySessionDto> Sessions);

public sealed record ActivityFeedItem(Guid Id, DateTime OccurredUtc, string ActorName, string ActorRole, Guid? ActorEmployeeId, Guid? SessionId,
    string Area, Guid SubjectId, string Action, string Summary, string? Reason, string? Device, DateTime? VisitStartUtc, IReadOnlyList<ActivityChangeDto> Changes)
{
    public static ActivityFeedItem From(ActivityEntry e)
    {
        var dto = ActivityEntryDto.From(e);
        return new(e.Id, dto.OccurredUtc, e.Actor.Name, e.Actor.Role, e.Actor.EmployeeId, e.Actor.SessionId, e.SubjectType, e.SubjectId,
            e.Action, e.Summary, e.Reason, e.Device, dto.VisitStartUtc, dto.Changes);
    }
}

public sealed record ActivitySessionDto(DateTime SignedInUtc, DateTime LastActiveUtc, string Device)
{
    public static ActivitySessionDto From(ActivitySession s) =>
        new(DateTime.SpecifyKind(s.SignedInUtc, DateTimeKind.Utc), DateTime.SpecifyKind(s.LastActiveUtc, DateTimeKind.Utc), s.Device);
}
