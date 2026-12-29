using CleaningSuite.Application.Activity;
using CleaningSuite.Domain.Activity;
using Marten;
using JasperFx;
using Npgsql;

namespace CleaningSuite.Infrastructure.Activity;

public sealed class ActivitySessions(IDocumentStore store) : IActivitySessions
{
    /// <summary>A token's sign-in time older than this is not trusted as the sign-in time (a session restored from long ago).</summary>
    private static readonly TimeSpan MaxSignInAge = TimeSpan.FromDays(31);

    public async Task TouchAsync(string tenantId, ActivitySessionTouch touch, CancellationToken ct)
    {
        await using var session = store.LightweightSession(tenantId);
        var existing = await session.LoadAsync<ActivitySession>(touch.SessionId, ct);
        if (existing is not null)
        {
            if (existing.LastActiveUtc >= touch.NowUtc) return;
            existing.LastActiveUtc = touch.NowUtc;
            existing.UpdatedUtc = touch.NowUtc;
            session.Update(existing);
            try { await session.SaveChangesAsync(ct); }
            catch (ConcurrencyException) { /* Another request moved it at the same moment. */ }
            return;
        }

        var signedIn = touch.SignedInUtc is { } at && at <= touch.NowUtc && touch.NowUtc - at <= MaxSignInAge ? at : touch.NowUtc;
        var actor = touch.Actor.Copy();
        actor.SessionId = touch.SessionId;
        session.Insert(new ActivitySession
        {
            Id = touch.SessionId, Actor = actor, SignedInUtc = signedIn, LastActiveUtc = touch.NowUtc, Device = touch.Device,
            CreatedUtc = touch.NowUtc, UpdatedUtc = touch.NowUtc,
        });
        session.Insert(new ActivityEntry
        {
            SubjectType = ActivityEntry.SubjectSession, SubjectId = touch.SessionId, OccurredUtc = signedIn, Actor = actor,
            Action = "Session.SignedIn", Summary = "Signed in", Device = touch.Device,
            CreatedUtc = touch.NowUtc, UpdatedUtc = touch.NowUtc,
        });
        try { await session.SaveChangesAsync(ct); }
        catch (Exception ex) when (IsDuplicate(ex))
        {
            // Two first requests of one sign-in raced; the other one logged it.
        }
    }

    private static bool IsDuplicate(Exception ex) =>
        ex is DocumentAlreadyExistsException || ex is ConcurrencyException
        || ex.InnerException is PostgresException { SqlState: PostgresErrorCodes.UniqueViolation }
        || ex is PostgresException { SqlState: PostgresErrorCodes.UniqueViolation };
}
