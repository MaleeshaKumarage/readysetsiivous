using CleaningSuite.Domain.Activity;

namespace CleaningSuite.Application.Activity;

/// <summary>Saves one activity entry in a tenant's own store, apart from the request's other changes.</summary>
public interface IActivityRecorder
{
    Task RecordAsync(string tenantId, ActivityEntry entry, CancellationToken ct);
}
