using CleaningSuite.Api.Tenancy;
using CleaningSuite.Application.Tenants;
using CleaningSuite.Domain.Tenants;
using CleaningSuite.Infrastructure.Notifications;

namespace CleaningSuite.Api;

/// <summary>Checks each active tenant every minute and sends the office's morning summary once a day (see DailySummaryRunner).</summary>
public sealed class DailySummaryWorker(IServiceScopeFactory scopes, ILogger<DailySummaryWorker> logger) : BackgroundService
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
                            await scope.ServiceProvider.GetRequiredService<DailySummaryRunner>().RunAsync(ct);
                        }
                        catch (OperationCanceledException) when (ct.IsCancellationRequested) { throw; }
                        catch { logger.LogError("Morning summary failed for tenant {Tenant}", tenant.Slug); }
                    }
                }
                catch (OperationCanceledException) when (ct.IsCancellationRequested) { throw; }
                catch { logger.LogError("Morning summary tenant scan failed"); }
            } while (await timer.WaitForNextTickAsync(ct));
        }
        catch (OperationCanceledException) when (ct.IsCancellationRequested) { }
    }
}
