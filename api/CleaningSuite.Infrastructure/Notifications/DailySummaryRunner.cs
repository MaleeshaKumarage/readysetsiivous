using CleaningSuite.Application.Notifications;
using CleaningSuite.Application.Shifts;
using CleaningSuite.Application.Tenants;
using CleaningSuite.Application.WorkQueue;
using CleaningSuite.Domain.Employees;
using CleaningSuite.Domain.Notifications;
using CleaningSuite.Infrastructure.Persistence;
using Marten;

namespace CleaningSuite.Infrastructure.Notifications;

/// <summary>
/// Sends the morning summary once per tenant-local day. Runs every minute from the push worker, but only counts the
/// Work queue when some admin or manager still wants today's summary and has not had it.
/// </summary>
public sealed class DailySummaryRunner(ITenantSession tenant, IWorkQueueReader queue, IPushOutbox outbox,
    ITenantProfileRepository profiles, ITenantContext context, TimeProvider clock)
{
    public async Task RunAsync(CancellationToken ct = default)
    {
        var (_, zone) = await TenantTimeZone.LoadAsync(profiles, context, ct);
        var now = clock.GetUtcNow().UtcDateTime;
        var local = TimeZoneInfo.ConvertTimeFromUtc(now, zone);
        if (!DailySummary.IsDue(local)) return;
        var today = DateOnly.FromDateTime(local);
        var key = today.ToString("yyyy-MM-dd");

        var session = tenant.Session;
        var staff = await session.Query<Employee>().Where(e => e.IsActive && !e.IdentitySyncPending && (e.Role == Employee.RoleAdmin || e.Role == Employee.RoleManager)).ToListAsync(ct);
        if (staff.Count == 0) return;
        var ids = staff.Select(e => e.Id).ToArray();
        var preferences = await session.Query<NotificationPreference>().Where(p => ids.Contains(p.EmployeeId)).ToListAsync(ct);
        var wanted = staff.Where(e => !NotificationPreferenceService.AppTurnedOff(preferences.FirstOrDefault(p => p.EmployeeId == e.Id), DailySummary.Kind)).ToList();
        // The bell keeps one summary per person and day, with an id built from the same key the outbox uses.
        var waiting = false;
        foreach (var person in wanted)
            if (await session.LoadAsync<StaffInboxItem>(PushValidation.Id($"inbox:{DailySummary.Kind}:{key}:{person.Id}"), ct) is null) { waiting = true; break; }
        if (!waiting) return;

        var text = DailySummary.Text(await DailySummary.CountAsync(queue, today, ct));
        await outbox.StageStaffAlertAsync(session, DailySummary.Kind, key, new DateTimeOffset(now), ct, text);
        await session.SaveChangesAsync(ct);
    }
}
