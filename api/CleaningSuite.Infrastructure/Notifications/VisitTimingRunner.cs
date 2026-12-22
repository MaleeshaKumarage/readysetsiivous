using CleaningSuite.Application.Notifications;
using CleaningSuite.Application.QualityCycle;
using CleaningSuite.Application.Shifts;
using CleaningSuite.Application.Tenants;
using CleaningSuite.Domain.Companies;
using CleaningSuite.Domain.Employees;
using CleaningSuite.Domain.Notifications;
using CleaningSuite.Domain.Shifts;
using CleaningSuite.Infrastructure.Persistence;
using Marten;

namespace CleaningSuite.Infrastructure.Notifications;

/// <summary>
/// Every minute, finds assigned visits that have not started an hour after their start, or are still running an hour
/// after their end, and tells admins and managers once (see VisitTimingAlerts).
/// </summary>
public sealed class VisitTimingRunner(ITenantSession tenant, IShiftRepository shifts, IQualityCycleRepository forms, IPushOutbox outbox,
    ITenantProfileRepository profiles, ITenantContext context, TimeProvider clock)
{
    public async Task RunAsync(CancellationToken ct = default)
    {
        using var activity = CleaningSuite.Application.Activity.ActivityScope.BeginSystem("Visit timing alerts");
        var session = tenant.Session;
        var staff = await session.Query<Employee>().Where(e => e.IsActive && !e.IdentitySyncPending && (e.Role == Employee.RoleAdmin || e.Role == Employee.RoleManager)).ToListAsync(ct);
        if (staff.Count == 0) return;
        var ids = staff.Select(e => e.Id).ToArray();
        var preferences = await session.Query<NotificationPreference>().Where(p => ids.Contains(p.EmployeeId)).ToListAsync(ct);

        var now = clock.GetUtcNow().UtcDateTime;
        var (_, zone) = await TenantTimeZone.LoadAsync(profiles, context, ct);
        // Visits up to two days long can still be within their reporting window.
        var from = now - TimeSpan.FromDays(2) - VisitTimingAlerts.Grace - VisitTimingAlerts.ReportFor;
        var all = await shifts.ListAsync(null, null, ct);
        if (all.Count == 0) return;
        var inputs = await shifts.ListRosterInputsAsync(all.Select(s => s.Id).ToArray(), from, now, ct);
        var recorded = (await forms.ListFormsAsync(null, from, now, ct) ?? []).Where(f => f.ShiftDeletedUtc is null).ToList();
        var staged = false;
        foreach (var shift in all)
        {
            var visits = ShiftRosterReader.ResolveRoster(shift, from, now, zone,
                inputs.Exceptions.GetValueOrDefault(shift.Id) ?? Array.Empty<ShiftOccurrenceException>(),
                inputs.History.GetValueOrDefault(shift.Id) ?? Array.Empty<ShiftAssignment>(),
                inputs.Overrides.GetValueOrDefault(shift.Id) ?? Array.Empty<ShiftOccurrenceAssignment>());
            foreach (var visit in visits)
            {
                var occurrence = visit.Occurrence;
                var work = recorded.Where(f => f.ShiftId == shift.Id && f.ShiftOccurrenceUtc == occurrence.StartUtc)
                    .Select(f => new VisitTimingAlerts.FormState(f.EmployeeId, f.StartedAtUtc.HasValue, f.IsSubmitted)).ToList();
                var kind = VisitTimingAlerts.Due(new(occurrence.StartUtc, occurrence.EndUtc, visit.EmployeeIds, visit.IsCancelled), work, now);
                if (kind is null) continue;
                var key = $"{shift.Id:N}:{(visit.OriginalStartUtc ?? occurrence.StartUtc).Ticks}:{visit.ExtraExceptionId}";
                // Only when someone who wants this alert has not had it yet; otherwise the visit was already reported.
                var waiting = false;
                foreach (var person in staff.Where(e => !NotificationPreferenceService.AppTurnedOff(preferences.FirstOrDefault(p => p.EmployeeId == e.Id), kind)))
                    if (await session.LoadAsync<StaffInboxItem>(PushValidation.Id($"inbox:{kind}:{key}:{person.Id}"), ct) is null) { waiting = true; break; }
                if (!waiting) continue;
                var cleaners = (await session.LoadManyAsync<Employee>(ct, visit.EmployeeIds.ToArray()))
                    .Select(e => $"{e.FirstName} {e.LastName}".Trim()).Where(n => n.Length > 0).ToList();
                var branch = await session.LoadAsync<Branch>(shift.BranchId, ct);
                await outbox.StageStaffAlertAsync(session, kind, key, new DateTimeOffset(now), ct,
                    VisitTimingAlerts.Text(cleaners, VisitDetail.Describe(branch?.Name ?? shift.Name, occurrence.StartUtc, zone)));
                staged = true;
            }
        }
        if (staged) await session.SaveChangesAsync(ct);
    }
}
