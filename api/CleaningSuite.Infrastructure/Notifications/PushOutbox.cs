using CleaningSuite.Application.Notifications;
using CleaningSuite.Domain.Employees;
using CleaningSuite.Domain.Notifications;
using Marten;

namespace CleaningSuite.Infrastructure.Notifications;

public sealed class PushOutbox : IPushOutbox
{
    // A newer shift change replaces any not-yet-sent change for the same shift and person, whatever its kind.
    private static readonly string[] ScheduleKinds = ["ShiftAssigned", "ShiftRemoved", "ShiftUpdated", "ScheduleChanged"];

    public async Task StageScheduleChangeAsync(IDocumentSession session, Guid shiftId, IEnumerable<Guid> employeeIds, DateTimeOffset occurredAt, CancellationToken ct = default, string kind = "ShiftUpdated", string? detail = null)
    {
        foreach (var employeeId in employeeIds.Distinct())
        {
            var pending = await session.Query<PushIntent>().Where(i => i.EmployeeId == employeeId && i.ShiftId == shiftId && ScheduleKinds.Contains(i.Kind) && !i.Materialized && !i.Cancelled).ToListAsync(ct);
            foreach (var previous in pending) { previous.Cancelled = true; session.Store(previous); }
            await StageAsync(session, new PushIntent { EmployeeId = employeeId, ShiftId = shiftId, Kind = kind, Detail = detail, EventKey = $"schedule:{shiftId}:{employeeId}:{Guid.NewGuid()}", OccurredUtc = occurredAt.UtcDateTime, DueUtc = occurredAt.UtcDateTime, ExpiresUtc = occurredAt.UtcDateTime.AddHours(24) }, ct);
        }
    }
    public async Task StagePartnerRequestAsync(IDocumentSession session, Guid requestId, int revision, DateTimeOffset occurredAt, CancellationToken ct = default)
    {
        var admins = await session.Query<Employee>().Where(e => e.IsActive && !e.IdentitySyncPending && (e.Role == Employee.RoleAdmin || e.Role == Employee.RoleManager)).ToListAsync(ct);
        foreach (var admin in admins)
            await StageAsync(session, new PushIntent { EmployeeId = admin.Id, PartnerRequestId = requestId, RequestRevision = revision, AdminAudience = true, Kind = "PartnerRequest", EventKey = $"partner:{requestId}:{revision}:{admin.Id}", OccurredUtc = occurredAt.UtcDateTime, DueUtc = occurredAt.UtcDateTime, ExpiresUtc = occurredAt.UtcDateTime.AddHours(24) }, ct);
    }
    public Task StagePartnerOfferAsync(IDocumentSession session, Guid requestId, int revision, Guid offerId, Guid employeeId, DateTimeOffset occurredAt, CancellationToken ct = default) =>
        StageAsync(session, new PushIntent { EmployeeId = employeeId, PartnerRequestId = requestId, RequestRevision = revision, OfferId = offerId, Kind = "PartnerOffer",
            EventKey = $"partner-offer:{requestId}:{revision}:{offerId}:{employeeId}", OccurredUtc = occurredAt.UtcDateTime,
            DueUtc = occurredAt.UtcDateTime, ExpiresUtc = occurredAt.UtcDateTime.AddHours(24) }, ct);

    public async Task StageStaffAlertAsync(IDocumentSession session, string kind, string key, DateTimeOffset occurredAt, CancellationToken ct = default, string? detail = null, Guid? except = null)
    {
        var admins = (await session.Query<Employee>().Where(e => e.IsActive && !e.IdentitySyncPending && (e.Role == Employee.RoleAdmin || e.Role == Employee.RoleManager)).ToListAsync(ct))
            .Where(e => e.Id != except && (e.Role == Employee.RoleAdmin || !NotificationEvents.IsAdminOnly(kind))).ToList();
        var copy = CleaningSuite.Application.Notifications.StaffAlertCopy.For(kind);
        var text = detail is null ? copy.Body : $"{copy.Body} {detail}";
        // One query for everyone's choices, instead of one per recipient.
        var ids = admins.Select(a => a.Id).ToArray();
        var preferences = ids.Length == 0 ? [] : await session.Query<NotificationPreference>().Where(x => ids.Contains(x.EmployeeId)).ToListAsync(ct);
        var switchedOff = preferences.Where(p => NotificationPreferenceService.AppTurnedOff(p, kind)).Select(p => p.EmployeeId).ToHashSet();
        foreach (var admin in admins)
        {
            // Switched off in the person's notification settings: nothing is kept or sent for this event.
            if (switchedOff.Contains(admin.Id)) continue;
            // The in-app inbox keeps the event even when push is off or not yet enabled on a device.
            var inboxId = PushValidation.Id($"inbox:{kind}:{key}:{admin.Id}");
            if (await session.LoadAsync<CleaningSuite.Domain.Notifications.StaffInboxItem>(inboxId, ct) is null)
                session.Store(new CleaningSuite.Domain.Notifications.StaffInboxItem { Id = inboxId, EmployeeId = admin.Id, Kind = kind, Title = copy.Title, Body = text, Link = LinkFor(admin, copy.Link), CreatedUtc = occurredAt.UtcDateTime, UpdatedUtc = occurredAt.UtcDateTime });
            // The preference was checked above for this whole batch, so only the device and duplicate checks remain.
            await StageUnchecked(session, new PushIntent { EmployeeId = admin.Id, AdminAudience = true, Kind = kind, Detail = detail, EventKey = $"staff:{kind}:{key}:{admin.Id}",
                OccurredUtc = occurredAt.UtcDateTime, DueUtc = occurredAt.UtcDateTime, ExpiresUtc = occurredAt.UtcDateTime.AddHours(24) }, ct);
        }
    }

    // Managers cannot open the admin app; their alerts open the manager area instead, as push does.
    private static string LinkFor(Employee admin, string link) => StaffAlertCopy.PathFor(link, admin.Role == Employee.RoleManager);

    public async Task StageAsync(IDocumentSession session, PushIntent intent, CancellationToken ct = default)
    {
        // Switched off in the person's notification settings: nothing is queued.
        if (NotificationPreferenceService.AppTurnedOff(await session.LoadAsync<NotificationPreference>(NotificationPreference.IdFor(intent.EmployeeId), ct), intent.Kind)) return;
        await KeepInInboxAsync(session, intent, ct);
        await StageUnchecked(session, intent, ct);
    }

    // The in-app inbox keeps the event even when push is off or not yet enabled on a device.
    private static async Task KeepInInboxAsync(IDocumentSession session, PushIntent intent, CancellationToken ct)
    {
        if (!WorkAlertCopy.Knows(intent.Kind)) return;
        var id = PushValidation.Id($"inbox:{intent.EventKey}");
        if (await session.LoadAsync<StaffInboxItem>(id, ct) is not null) return;
        var copy = WorkAlertCopy.For(intent.Kind);
        var link = copy.Link;
        if (intent.AdminAudience && await session.LoadAsync<Employee>(intent.EmployeeId, ct) is { } admin) link = LinkFor(admin, link);
        if (intent.ShiftId is { } shiftId && NotificationEvents.IsScheduleKind(intent.Kind))
        {
            // Like push, a newer change to the same shift replaces an older one the person has not opened yet.
            var older = await session.Query<StaffInboxItem>().Where(i => i.EmployeeId == intent.EmployeeId && i.ShiftId == shiftId && i.ReadUtc == null
                && (i.Kind == "ShiftAssigned" || i.Kind == "ShiftRemoved" || i.Kind == "ShiftUpdated" || i.Kind == "ScheduleChanged")).ToListAsync(ct);
            foreach (var previous in older) session.Delete(previous);
        }
        session.Store(new StaffInboxItem { Id = id, EmployeeId = intent.EmployeeId, ShiftId = intent.ShiftId, Kind = NotificationEvents.Normalize(intent.Kind), Title = copy.Title,
            Body = string.IsNullOrWhiteSpace(intent.Detail) ? copy.Body : $"{copy.Body} {intent.Detail}", Link = link, CreatedUtc = intent.OccurredUtc, UpdatedUtc = intent.OccurredUtc });
    }

    private async Task StageUnchecked(IDocumentSession session, PushIntent intent, CancellationToken ct)
    {
        // No device at commit means no event to backfill when a user opts in later.
        var devices = await session.Query<PushDevice>().Where(d => d.EmployeeId == intent.EmployeeId && d.Enabled).ToListAsync(ct);
        if (!devices.Any(d => d.OptedInUtc <= intent.OccurredUtc)) return;
        intent.Id = PushValidation.Id(intent.EventKey);
        if (await session.LoadAsync<PushIntent>(intent.Id, ct) is not null) return;
        session.Store(intent);
    }
}
