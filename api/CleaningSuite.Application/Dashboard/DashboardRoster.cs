using CleaningSuite.Application.Partners;
using CleaningSuite.Application.Shifts;
using CleaningSuite.Application.Tenants;
using CleaningSuite.Domain.Partners;
using CleaningSuite.Domain.Shifts;

namespace CleaningSuite.Application.Dashboard;

public sealed record DashboardRosterVisit(Guid CompanyId, IReadOnlyList<Guid> EmployeeIds, DateTime StartUtc, DateTime EndUtc, bool Cancelled);

/// <summary>The one roster walk the dashboard handlers share: every visit of every shift in a window.</summary>
public static class DashboardRoster
{
    /// <summary>
    /// Loads each shift's records for the window in one bulk query, then resolves the rosters in memory.
    /// Shifts keep their history: a deactivated shift's past visits are included. Its visits from now on are cancelled,
    /// as in the Work queue and the Scheduler, so they add no scheduled hours.
    /// A partner booking without a fixed start holds its whole requested window (every day of it) so nothing else is booked
    /// over it. It is still one cleaning, so it counts for the request's estimated cleaning time, not for the window.
    /// </summary>
    public static async Task<(List<DashboardRosterVisit> Visits, Dictionary<Guid, Guid> ShiftCompany)> LoadAsync(
        IShiftRepository shifts, DateTime fromUtc, DateTime toUtc, TimeZoneInfo zone, DateTime nowUtc, CancellationToken ct,
        IPartnerStore? partners = null)
    {
        var all = await shifts.ListAllAsync(ct);
        var inputs = await shifts.ListRosterInputsAsync(all.Select(s => s.Id).ToArray(), fromUtc, toUtc, ct);
        var cleaningTime = await EstimatedCleaningTimesAsync(inputs, partners, ct);
        var visits = new List<DashboardRosterVisit>();
        var shiftCompany = new Dictionary<Guid, Guid>();
        foreach (var shift in all)
        {
            shiftCompany[shift.Id] = shift.CompanyId;
            var exceptions = inputs.Exceptions.TryGetValue(shift.Id, out var e) ? e : Array.Empty<ShiftOccurrenceException>();
            var history = inputs.History.TryGetValue(shift.Id, out var h) ? h : Array.Empty<ShiftAssignment>();
            var overrides = inputs.Overrides.TryGetValue(shift.Id, out var o) ? o : Array.Empty<ShiftOccurrenceAssignment>();
            foreach (var entry in ShiftRosterReader.ResolveRoster(shift, fromUtc, toUtc, zone, exceptions, history, overrides))
            {
                var start = entry.Occurrence.StartUtc;
                var end = entry.Occurrence.EndUtc;
                if (entry.Occurrence.ExceptionId is { } visitId && cleaningTime.TryGetValue(visitId, out var length) && end - start > length)
                    end = start + length;
                visits.Add(new(shift.CompanyId, entry.EmployeeIds, start, end,
                    entry.IsCancelled || (!shift.IsActive && start >= nowUtc)));
            }
        }
        return (visits, shiftCompany);
    }

    /// <summary>The estimated cleaning time of each partner booking's visit, by visit id. Visits without one are left out.</summary>
    private static async Task<Dictionary<Guid, TimeSpan>> EstimatedCleaningTimesAsync(ShiftRosterInputs inputs, IPartnerStore? partners, CancellationToken ct)
    {
        var result = new Dictionary<Guid, TimeSpan>();
        if (partners is null) return result;
        var booked = inputs.Exceptions.Values.SelectMany(x => x).Where(x => x.PartnerRequestId.HasValue).ToList();
        if (booked.Count == 0) return result;
        var requests = (await partners.Session.LoadManyAsync<PartnerCleaningRequest>(ct, booked.Select(x => x.PartnerRequestId!.Value).Distinct().ToArray()) ?? [])
            .Where(r => r is not null && r.EstimatedDurationMinutes > 0).ToDictionary(r => r.Id);
        foreach (var visit in booked)
            if (requests.TryGetValue(visit.PartnerRequestId!.Value, out var request))
                result[visit.Id] = TimeSpan.FromMinutes(request.EstimatedDurationMinutes);
        return result;
    }
}
