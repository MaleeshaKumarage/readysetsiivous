using CleaningSuite.Api.Tenancy;
using CleaningSuite.Application.Tenants;
using CleaningSuite.Domain.Tenants;
using CleaningSuite.Infrastructure.Notifications;

namespace CleaningSuite.Api;

/// <summary>
/// Checks each active tenant every minute for office alerts that come from the clock rather than an action: the morning
/// summary (DailySummaryRunner) and late visits (VisitTimingRunner). Runs whether or not push is configured.
/// </summary>
public sealed class OfficeAlertsWorker(IServiceScopeFactory scopes, ILogger<OfficeAlertsWorker> logger) : BackgroundService
{
    protected override async Task ExecuteAsync(CancellationToken ct)
    {
        try
        {
            await Task.Delay(TimeSpan.FromSeconds(30), ct);
            using var timer = new PeriodicTimer(TimeSpan.FromMinutes(1));
            do
            {
                try
                {
                    using var registry = scopes.CreateScope();
                    var tenants = await registry.ServiceProvider.GetRequiredService<ITenantRegistry>().ListAsync(ct);
                    foreach (var tenant in tenants.Where(x => x.Status == TenantRegistration.StatusActive))
                    {
                        try
                        {
                            using var scope = scopes.CreateScope();
                            scope.ServiceProvider.GetRequiredService<HttpTenantContext>().SetBackgroundTenant(tenant.Slug);
                            try { await scope.ServiceProvider.GetRequiredService<DailySummaryRunner>().RunAsync(ct); }
                            catch (OperationCanceledException) when (ct.IsCancellationRequested) { throw; }
                            catch { logger.LogError("Morning summary failed for tenant {Tenant}", tenant.Slug); }
                            // A fresh scope, so a failed summary's session state cannot affect the late-visit check.
                            using var timing = scopes.CreateScope();
                            timing.ServiceProvider.GetRequiredService<HttpTenantContext>().SetBackgroundTenant(tenant.Slug);
                            await timing.ServiceProvider.GetRequiredService<VisitTimingRunner>().RunAsync(ct);
                        }
                        catch (OperationCanceledException) when (ct.IsCancellationRequested) { throw; }
                        catch { logger.LogError("Late-visit alerts failed for tenant {Tenant}", tenant.Slug); }
                    }
                }
                catch (OperationCanceledException) when (ct.IsCancellationRequested) { throw; }
                catch { logger.LogError("Office alert tenant scan failed"); }
            } while (await timer.WaitForNextTickAsync(ct));
        }
        catch (OperationCanceledException) when (ct.IsCancellationRequested) { }
    }
}
