using CleaningSuite.Domain.Activity;

namespace CleaningSuite.Application.Activity;

/// <summary>Keeps each sign-in's record: logs "Signed in" the first time a session is seen, then moves its last active time.</summary>
public interface IActivitySessions
{
    Task TouchAsync(string tenantId, ActivitySessionTouch touch, CancellationToken ct);
}

/// <param name="SignedInUtc">When the person signed in, from the token, if it says.</param>
public sealed record ActivitySessionTouch(Guid SessionId, ActivityActorSnapshot Actor, string Device, DateTime? SignedInUtc, DateTime NowUtc);
