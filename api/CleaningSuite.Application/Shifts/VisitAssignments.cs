using CleaningSuite.Application.Common;
using CleaningSuite.Application.Employees;
using CleaningSuite.Application.QualityCycle;
using CleaningSuite.Application.Tenants;
using CleaningSuite.Domain.Shifts;
using FluentValidation;
using MediatR;

namespace CleaningSuite.Application.Shifts;

public record SetVisitAssigneesCommand(Guid ShiftId, DateTime? OriginalStartUtc, Guid? ExtraExceptionId,
    OccurrenceAssignmentMode Mode, IReadOnlyList<Guid> EmployeeIds, string Reason,
    string RosterVersion, Guid? AssignmentVersion = null, bool FromThisDate = false,
    bool Preview = false) : IRequest<VisitAssignmentResult>;
public record VisitAssignmentResult(IReadOnlyList<Guid> EmployeeIds, string Message, bool Preview);

public sealed class SetVisitAssigneesHandler(IShiftRepository shifts, IEmployeeRepository employees,
    IQualityCycleRepository forms, ITenantProfileRepository? profiles = null,
    ITenantContext? tenant = null, IShiftWorkReservation? reservation = null, TimeProvider? clock = null)
    : IRequestHandler<SetVisitAssigneesCommand, VisitAssignmentResult>
{
    public async Task<VisitAssignmentResult> Handle(SetVisitAssigneesCommand request, CancellationToken ct)
    {
        await using var lease = reservation is null || request.Preview ? null : await reservation.AcquireAsync(ct);
        if (request.EmployeeIds is null || !Enum.IsDefined(request.Mode)
            || request.EmployeeIds.Any(x => x == Guid.Empty) || request.EmployeeIds.Count > 100
            || (request.Mode != OccurrenceAssignmentMode.Inherit && request.EmployeeIds.Count == 0)
            || string.IsNullOrWhiteSpace(request.Reason) || request.Reason.Trim().Length > 500)
            throw new ValidationException("Select employees, a supported action and a reason of at most 500 characters.");
        if (request.FromThisDate && request.Mode == OccurrenceAssignmentMode.Inherit)
            throw new ValidationException("Restore assignment is available for one visit only.");
        if (request.OriginalStartUtc.HasValue == request.ExtraExceptionId.HasValue)
            throw new ValidationException("Choose one scheduled visit or extra visit.");
        var shift = await shifts.GetAsync(request.ShiftId, ct) ?? throw new NotFoundException("Shift", request.ShiftId);
        CleaningSuite.Application.Partners.PartnerShiftGuard.EnsureOrdinary(shift);
        if (!shift.IsActive) throw new ShiftConflictException("Activate the work order before assigning visits.");
        if (request.ExtraExceptionId is { } bookedId)
            CleaningSuite.Application.Partners.PartnerShiftGuard.EnsureOrdinary(await shifts.GetOccurrenceExceptionAsync(bookedId, ct));
        var (_, zone) = await TenantTimeZone.LoadAsync(profiles, tenant, ct);
        var now = (clock ?? TimeProvider.System).GetUtcNow().UtcDateTime;
        var anchor = request.OriginalStartUtc.HasValue ? Utc(request.OriginalStartUtc.Value)
            : (await shifts.GetOccurrenceExceptionAsync(request.ExtraExceptionId!.Value, ct) is { } extra && extra.ShiftId == shift.Id
                ? extra.StartUtc : throw new ShiftConflictException("The extra visit no longer exists."));
        var originalDay = TenantTimeZone.LocalDate(anchor, zone);
        var from = TenantTimeZone.StartOfLocalDay(originalDay, zone);
        var to = TenantTimeZone.StartOfLocalDay(originalDay.AddDays(1), zone);
        var roster = await shifts.ResolveRosterAsync(shift, from, to, zone, ct, includeCancelled: true);
        // A moved visit can be outside the original day. Locate it using its stable key.
        var exceptions = await shifts.ListOccurrenceExceptionsAsync(shift.Id, from, to, ct) ?? [];
        var moved = exceptions.FirstOrDefault(x => x.OriginalStartUtc == anchor);
        if (moved is not null && (moved.StartUtc < from || moved.StartUtc >= to))
            roster = await shifts.ResolveRosterAsync(shift, moved.StartUtc, moved.StartUtc.AddTicks(1), zone, ct, includeCancelled: true);
        var visit = roster.SingleOrDefault(x => request.ExtraExceptionId.HasValue
            ? x.ExtraExceptionId == request.ExtraExceptionId : x.OriginalStartUtc == anchor)
            ?? throw new ShiftConflictException("This visit no longer exists. Reload the list.");
        if (visit.IsCancelled) throw new ShiftConflictException("Restore the cancelled visit before assigning employees.");
        var day = TenantTimeZone.LocalDate(visit.Occurrence.StartUtc, zone);
        if (day < TenantTimeZone.LocalDate(now, zone)) throw new ShiftConflictException("Past visits cannot be reassigned.");
        if (request.RosterVersion != visit.RosterVersion || request.AssignmentVersion != visit.Assignment?.Version)
            throw new ShiftConflictException("The roster changed. Reload visits and try again.");
        var selected = request.EmployeeIds.Distinct().Order().ToArray();
        foreach (var id in selected)
        {
            var employee = await employees.GetByIdAsync(id, ct) ?? throw new NotFoundException("Employee", id);
            if (!employee.IsActive || !CleaningSuite.Domain.Employees.Employee.IsWorkRole(employee.Role)) throw new ShiftConflictException("Choose active employees only.");
        }
        var boundary = TenantTimeZone.StartOfLocalDay(day, zone);
        var saved = await forms.ListFormsAsync(shift.Id, request.FromThisDate ? boundary : null, null, ct) ?? [];
        if (saved.Any(f => (f.IsSubmitted || f.StartedAtUtc.HasValue) && (request.FromThisDate
                ? f.ShiftOccurrenceUtc >= boundary
                : f.ShiftOccurrenceUtc == anchor || f.ShiftOccurrenceUtc == visit.Occurrence.StartUtc)))
            throw new ShiftConflictException("This assignment affects started or completed work and cannot be changed.");
        var history = (await shifts.ListAssignmentHistoryAsync(shift.Id, ct) ?? []).ToList();
        ShiftOccurrenceAssignment? change = null;
        IReadOnlyList<ShiftVisitRosterEntry> candidate;
        var end = visit.Occurrence.EndUtc;
        if (request.FromThisDate)
        {
            // Match the established bounded recurring-assignment conflict window.
            end = TenantTimeZone.StartOfLocalDay(day.AddDays(180), zone);
            if (shift.ValidUntil.HasValue)
            {
                var until = TenantTimeZone.StartOfLocalDay(shift.ValidUntil.Value.Date.AddDays(1), zone);
                if (until < end) end = until;
            }
            if (end <= boundary) throw new ShiftConflictException("The handover date is outside this work order’s date range.");
            foreach (var item in history.Where(x => x.IsActive && x.Periods.Count == 0 && shift.ValidFrom.HasValue))
                item.Periods.Add(new() { FromUtc = TenantTimeZone.StartOfLocalDay(shift.ValidFrom!.Value.Date, zone) });
            if (request.Mode == OccurrenceAssignmentMode.Replace)
                foreach (var item in history) item.EndFrom(boundary, now);
            foreach (var id in selected)
            {
                var item = history.FirstOrDefault(x => x.EmployeeId == id);
                if (item is null) { item = new ShiftAssignment { ShiftId = shift.Id, EmployeeId = id, AssignedAtUtc = boundary }; history.Add(item); }
                item.BeginFrom(boundary, now, request.Reason.Trim());
            }
            var (localFrom, localTo) = TenantTimeZone.LocalDatesForUtcRange(boundary, end, zone);
            var changes = await shifts.ListOccurrenceExceptionsAsync(shift.Id, boundary, end, ct) ?? [];
            var overrides = await shifts.ListOccurrenceAssignmentsAsync(shift.Id, ct) ?? [];
            candidate = ShiftVisitRoster.Resolve(shift.Id, ShiftScheduleCalculator.GenerateOccurrences(shift, localFrom, localTo, zone), changes, history, overrides, legacyStartUtc: shift.ValidFrom.HasValue ? TenantTimeZone.StartOfLocalDay(shift.ValidFrom.Value.Date, zone) : null)
                .Where(x => x.Occurrence.StartUtc >= boundary && x.Occurrence.StartUtc < end).ToList();
        }
        else
        {
            change = visit.Assignment ?? ShiftOccurrenceAssignment.Create(shift.Id, visit.OriginalStartUtc,
                visit.ExtraExceptionId, request.Mode, selected, request.Reason);
            change.Update(request.Mode, selected, request.Reason);
            var regular = ShiftVisitRoster.BaselineOf(visit.Occurrence, history.Where(x => x.CoversVisit(visit.Occurrence.StartUtc, visit.Occurrence.EndUtc, shift.ValidFrom.HasValue ? TenantTimeZone.StartOfLocalDay(shift.ValidFrom.Value.Date, zone) : null)).Select(x => x.EmployeeId));
            var ids = request.Mode switch { OccurrenceAssignmentMode.Replace => selected,
                OccurrenceAssignmentMode.Add => regular.Concat(selected).Distinct().Order().ToArray(),
                _ => regular.Distinct().Order().ToArray() };
            candidate = [visit with { EmployeeIds = ids, Assignment = change }];
        }
        await VisitAssignmentSafety.CheckConflicts(shifts, shift, candidate, zone, ct);
        var effective = candidate.FirstOrDefault(x => x.Occurrence.StartUtc == visit.Occurrence.StartUtc)?.EmployeeIds ?? selected;
        var message = request.FromThisDate
            ? "Recurring assignments updated from this tenant-local date. Later recurring handovers are replaced when using Replace. One-off assignments are preserved. Overlaps are checked through " + TenantTimeZone.LocalDate(end.AddTicks(-1), zone).ToString("yyyy-MM-dd") + "."
            : "Assignment updated for this visit only. Other visits are unchanged.";
        if (!request.Preview)
        {
            if (request.FromThisDate) await shifts.SaveAssignmentPeriodsAsync(history, ct);
            else await shifts.SaveOccurrenceAssignmentAsync(change!, ct);
        }
        return new(effective, message, request.Preview);
    }
    private static DateTime Utc(DateTime value) => value.Kind == DateTimeKind.Local ? value.ToUniversalTime() : DateTime.SpecifyKind(value, DateTimeKind.Utc);
}

public static class VisitAssignmentSafety
{
    public static Task CheckConflicts(IShiftRepository shifts, Shift current,
        IReadOnlyList<ShiftVisitRosterEntry> candidate, TimeZoneInfo zone, CancellationToken ct) =>
        CheckConflicts(shifts, [(current, candidate)], zone, ct);

    /// <summary>
    /// Checks changes to visits on several work orders as one: each visit is checked against the others' new times, not
    /// their saved ones, so a whole day can be reordered even when no single move would fit on its own.
    /// </summary>
    public static async Task CheckConflicts(IShiftRepository shifts,
        IReadOnlyList<(Shift Shift, IReadOnlyList<ShiftVisitRosterEntry> Candidate)> changes, TimeZoneInfo zone, CancellationToken ct)
    {
        var candidate = changes.SelectMany(x => x.Candidate).ToList();
        if (candidate.Count == 0) return;
        var current = changes[0].Shift;
        var changedShifts = changes.Select(x => x.Shift).DistinctBy(x => x.Id).ToList();
        var from = candidate.Min(x => x.Occurrence.StartUtc).AddDays(-1);
        var to = candidate.Max(x => x.Occurrence.EndUtc).AddDays(1);
        // Discover only shifts involving the affected employees, including future periods and override-only work.
        var affected = candidate.SelectMany(x => x.EmployeeIds).Distinct().ToArray();
        var ids = new HashSet<Guid>();
        foreach (var employee in affected)
        {
            var history = await shifts.ListAssignmentHistoryByEmployeeAsync(employee, ct) ?? [];
            var active = await shifts.ListAssignmentsByEmployeeAsync(employee, ct) ?? [];
            var overrides = await shifts.ListOccurrenceAssignmentsByEmployeeAsync(employee, ct) ?? [];
            var legacy = await shifts.ListOccurrenceExceptionsByEmployeeAsync(employee, from, to, ct) ?? [];
            ids.UnionWith(history.Concat(active).Select(x => x.ShiftId));
            ids.UnionWith(overrides.Select(x => x.ShiftId)); ids.UnionWith(legacy.Select(x => x.ShiftId));
        }
        foreach (var shift in changedShifts) ids.Remove(shift.Id);
        var others = ids.Count == 0 ? [] : await shifts.ListByIdsAsync(ids, ct) ?? [];
        var visits = candidate.ToList();
        foreach (var shift in changedShifts)
        {
            var own = await shifts.ResolveRosterAsync(shift, from, to, zone, ct);
            var changedKeys = candidate.Where(x => x.ShiftId == shift.Id).Select(x => (x.OriginalStartUtc, x.ExtraExceptionId)).ToHashSet();
            visits.AddRange(own.Where(x => !changedKeys.Contains((x.OriginalStartUtc, x.ExtraExceptionId))));
        }
        foreach (var other in others.Where(x => x.IsActive && changedShifts.All(c => c.Id != x.Id)))
            visits.AddRange(await shifts.ResolveRosterAsync(other, from, to, zone, ct));
        var named = others.Concat(changedShifts.Where(x => x.Id != current.Id)).ToList();
        var changed = new HashSet<ShiftVisitRosterEntry>(candidate, ReferenceEqualityComparer.Instance);
        foreach (var employee in affected)
        {
            var allEnd = DateTime.MinValue; var changedEnd = DateTime.MinValue;
            ShiftVisitRosterEntry? latest = null;
            foreach (var visit in visits.Where(x => x.EmployeeIds.Contains(employee)).OrderBy(x => x.Occurrence.StartUtc))
            {
                var isChanged = changed.Contains(visit);
                if (visit.Occurrence.StartUtc < (isChanged ? allEnd : changedEnd))
                    // Always name the visit being offered against the visit the employee already holds, whichever sorts first.
                    throw isChanged ? OverlapConflict(visit, latest, zone, current, named) : OverlapConflict(latest ?? visit, visit, zone, current, named);
                if (visit.Occurrence.EndUtc > allEnd) { allEnd = visit.Occurrence.EndUtc; latest = visit; }
                if (isChanged && visit.Occurrence.EndUtc > changedEnd) changedEnd = visit.Occurrence.EndUtc;
            }
        }
    }

    // Names the requested visit and the visit it clashes with, in tenant-local time, and says how to recover.
    private static ShiftConflictException OverlapConflict(ShiftVisitRosterEntry visit, ShiftVisitRosterEntry? other, TimeZoneInfo zone, Shift current, IReadOnlyList<Shift> others)
    {
        var definitions = others.ToDictionary(x => x.Id);
        definitions[current.Id] = current;
        var conflicts = new List<ShiftConflictDetail>();
        var otherName = other is null ? null : definitions.GetValueOrDefault(other.ShiftId)?.Name ?? "another work order";
        if (other is not null)
        {
            definitions.TryGetValue(other.ShiftId, out var definition);
            conflicts.Add(new ShiftConflictDetail(other.ShiftId, definition?.Name ?? "Another work order", other.Occurrence.StartUtc, other.Occurrence.EndUtc,
                definition is null ? null : RecurrenceLabel(definition.Schedule), definition is { ValidUntil: null } && definition.Schedule.Type is not (ShiftScheduleType.OneTime or ShiftScheduleType.OnCallFlexible)));
        }
        return new ShiftConflictException(OverlapMessage(visit, other, otherName, zone), conflicts);
    }

    internal static string RecurrenceLabel(ShiftSchedule schedule) => schedule.Type switch
    {
        ShiftScheduleType.DailySameTime => "Daily",
        ShiftScheduleType.DailyDifferentTime => "Daily: " + string.Join(", ", schedule.DailyTimes.Keys),
        ShiftScheduleType.Weekly => "Weekly: " + string.Join(", ", schedule.WeeklyDays.Count > 0 ? schedule.WeeklyDays : schedule.WeeklyDay.HasValue ? [schedule.WeeklyDay.Value] : []),
        ShiftScheduleType.BiWeekly => $"Every other {schedule.BiWeeklyDay} (week parity {schedule.BiWeeklyWeekParity})",
        ShiftScheduleType.Monthly => $"Monthly on day {schedule.MonthlyDay}",
        ShiftScheduleType.OneTime => "One-time visit",
        _ => "On-call visit"
    };

    public static string OverlapMessage(ShiftVisitRosterEntry visit, ShiftVisitRosterEntry? other, string? otherName, TimeZoneInfo zone)
    {
        string Local(DateTime utc) => TimeZoneInfo.ConvertTimeFromUtc(DateTime.SpecifyKind(utc, DateTimeKind.Utc), zone).ToString("d MMM yyyy HH:mm", System.Globalization.CultureInfo.InvariantCulture);
        var clash = other is null ? "" : $" The clashing visit is \"{otherName}\", {Local(other.Occurrence.StartUtc)} to {Local(other.Occurrence.EndUtc)}.";
        return $"This employee already has a visit at the same time as this one, {Local(visit.Occurrence.StartUtc)} to {Local(visit.Occurrence.EndUtc)}.{clash} No assignments were saved. Choose another employee, change the time, or remove the employee from the clashing visit first. For a flexible visit, set a planned start that does not clash.";
    }
}
