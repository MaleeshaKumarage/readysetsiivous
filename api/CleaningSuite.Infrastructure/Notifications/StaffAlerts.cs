using CleaningSuite.Application.Notifications;
using CleaningSuite.Application.Tenants;
using Marten;
using Microsoft.Extensions.Logging;

namespace CleaningSuite.Infrastructure.Notifications;

/// <summary>Saves an office alert in its own session for the current tenant. Failures are logged, never thrown.</summary>
public sealed class StaffAlerts(IDocumentStore store, ITenantContext tenant, IPushOutbox outbox, TimeProvider clock, ILogger<StaffAlerts> logger) : IStaffAlerts
{
    public async Task SendAsync(string kind, string key, string? detail, CancellationToken ct = default)
    {
        try
        {
            await using var session = store.LightweightSession(tenant.TenantId);
            await outbox.StageStaffAlertAsync(session, kind, key, clock.GetUtcNow(), ct, detail);
            await session.SaveChangesAsync(ct);
        }
        catch (OperationCanceledException) when (ct.IsCancellationRequested) { throw; }
        catch (Exception error) { logger.LogWarning(error, "Office alert {Kind} could not be saved", kind); }
    }
}
