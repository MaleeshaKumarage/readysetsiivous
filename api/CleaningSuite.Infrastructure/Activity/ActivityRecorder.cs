using CleaningSuite.Application.Activity;
using CleaningSuite.Domain.Activity;
using Marten;

namespace CleaningSuite.Infrastructure.Activity;

public sealed class ActivityRecorder(IDocumentStore store) : IActivityRecorder
{
    public async Task RecordAsync(string tenantId, ActivityEntry entry, CancellationToken ct)
    {
        await using var session = store.LightweightSession(tenantId);
        session.Insert(entry);
        await session.SaveChangesAsync(ct);
    }
}
