using CleaningSuite.Domain.Activity;

namespace CleaningSuite.Application.Activity;

/// <summary>Reads the activity log of one work order, newest first.</summary>
public interface IActivityLog
{
    /// <param name="visitStartUtc">Only entries about this visit (by its scheduled start).</param>
    /// <param name="beforeUtc">The previous page's <see cref="ActivityPage.NextBeforeUtc"/>.</param>
    Task<ActivityPage> ListForWorkOrderAsync(Guid shiftId, DateTime? visitStartUtc, DateTime? beforeUtc, int limit, CancellationToken ct);
}

public sealed record ActivityPage(IReadOnlyList<ActivityEntryDto> Items, DateTime? NextBeforeUtc);

public sealed record ActivityEntryDto(Guid Id, DateTime OccurredUtc, string ActorName, string ActorRole, string Action, string Summary,
    string? Reason, DateTime? VisitStartUtc, IReadOnlyList<ActivityChangeDto> Changes)
{
    public static ActivityEntryDto From(ActivityEntry e) => new(e.Id, DateTime.SpecifyKind(e.OccurredUtc, DateTimeKind.Utc), e.Actor.Name, e.Actor.Role,
        e.Action, e.Summary, e.Reason, e.VisitStartUtc is { } v ? DateTime.SpecifyKind(v, DateTimeKind.Utc) : null,
        e.Changes.Select(c => new ActivityChangeDto(c.Record, c.Kind, c.Field, c.Before, c.After,
            c.VisitStartUtc is { } s ? DateTime.SpecifyKind(s, DateTimeKind.Utc) : null)).ToList());
}

public sealed record ActivityChangeDto(string Record, string Kind, string Field, string? Before, string? After, DateTime? VisitStartUtc);
