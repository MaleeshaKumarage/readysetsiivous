using CleaningSuite.Domain.Employees;
using CleaningSuite.Domain.Notifications;
using CleaningSuite.Infrastructure.Notifications;
using CleaningSuite.Tests.QualityCycle;
using Marten;

using Fixture = CleaningSuite.Tests.PushReminderDatabaseTests.Fixture;

namespace CleaningSuite.Tests;

// Employees' own work events are kept in the in-app inbox, whether or not push is enabled on a device.
[Collection("Database integration")]
public class EmployeeInboxDatabaseTests
{
    [QualityCycleDatabaseFact]
    public async Task A_shift_change_is_kept_for_an_employee_without_push_and_a_newer_unread_change_replaces_it()
    {
        using var f = await Fixture.Create();
        var cleaner = new Employee { Role = Employee.RoleEmployee, KeycloakUserId = "cleaner-no-push" };
        var shiftId = Guid.NewGuid();
        using (var db = f.Store.LightweightSession(f.Tenant)) { db.Store(cleaner); await db.SaveChangesAsync(); }

        foreach (var kind in new[] { "ShiftAssigned", "ShiftUpdated" })
        {
            using var session = f.Store.LightweightSession(f.Tenant);
            await new PushOutbox().StageScheduleChangeAsync(session, shiftId, [cleaner.Id], DateTimeOffset.UtcNow, default, kind: kind, detail: "Lakeside Villa, 14 Nov 08:00.");
            await session.SaveChangesAsync();
        }

        using var q = f.Store.QuerySession(f.Tenant);
        var item = Assert.Single(await q.Query<StaffInboxItem>().Where(i => i.EmployeeId == cleaner.Id).ToListAsync());
        Assert.Equal("ShiftUpdated", item.Kind);
        Assert.Equal("Work order changed", item.Title);
        Assert.EndsWith("Lakeside Villa, 14 Nov 08:00.", item.Body);
        Assert.Equal("/me/shifts/", item.Link);
        Assert.Null(item.ReadUtc);
        // No device: nothing is queued for push.
        Assert.Empty(await q.Query<PushIntent>().Where(i => i.EmployeeId == cleaner.Id).ToListAsync());
    }

    [QualityCycleDatabaseFact]
    public async Task A_read_shift_change_stays_when_a_newer_change_arrives()
    {
        using var f = await Fixture.Create();
        var cleaner = new Employee { Role = Employee.RoleEmployee, KeycloakUserId = "cleaner-read" };
        var shiftId = Guid.NewGuid();
        using (var db = f.Store.LightweightSession(f.Tenant)) { db.Store(cleaner); await db.SaveChangesAsync(); }
        using (var session = f.Store.LightweightSession(f.Tenant))
        {
            await new PushOutbox().StageScheduleChangeAsync(session, shiftId, [cleaner.Id], DateTimeOffset.UtcNow, default, kind: "ShiftAssigned");
            await session.SaveChangesAsync();
        }
        using (var session = f.Store.LightweightSession(f.Tenant))
        {
            var first = Assert.Single(await session.Query<StaffInboxItem>().Where(i => i.EmployeeId == cleaner.Id).ToListAsync());
            first.ReadUtc = DateTime.UtcNow; session.Store(first);
            await session.SaveChangesAsync();
        }
        using (var session = f.Store.LightweightSession(f.Tenant))
        {
            await new PushOutbox().StageScheduleChangeAsync(session, shiftId, [cleaner.Id], DateTimeOffset.UtcNow, default, kind: "ShiftRemoved");
            await session.SaveChangesAsync();
        }

        using var q = f.Store.QuerySession(f.Tenant);
        var kinds = (await q.Query<StaffInboxItem>().Where(i => i.EmployeeId == cleaner.Id).ToListAsync()).Select(i => i.Kind).OrderBy(k => k);
        Assert.Equal(new[] { "ShiftAssigned", "ShiftRemoved" }, kinds);
    }

    [QualityCycleDatabaseFact]
    public async Task An_event_switched_off_is_not_kept_and_reminders_are_never_kept()
    {
        using var f = await Fixture.Create();
        var cleaner = new Employee { Role = Employee.RoleEmployee, KeycloakUserId = "cleaner-off" };
        using (var db = f.Store.LightweightSession(f.Tenant))
        {
            db.Store(cleaner);
            db.Store(new NotificationPreference { Id = NotificationPreference.IdFor(cleaner.Id), EmployeeId = cleaner.Id, AppOff = ["ShiftRemoved"] });
            await db.SaveChangesAsync();
        }
        using (var session = f.Store.LightweightSession(f.Tenant))
        {
            var now = DateTime.UtcNow;
            await new PushOutbox().StageScheduleChangeAsync(session, Guid.NewGuid(), [cleaner.Id], DateTimeOffset.UtcNow, default, kind: "ShiftRemoved");
            await new PushOutbox().StageAsync(session, new PushIntent { EmployeeId = cleaner.Id, ShiftId = Guid.NewGuid(), Kind = "Upcoming", EventKey = "upcoming-1", OccurredUtc = now, DueUtc = now, ExpiresUtc = now.AddHours(1) });
            await new PushOutbox().StageAsync(session, new PushIntent { EmployeeId = cleaner.Id, ShiftId = Guid.NewGuid(), Kind = "VisitOffer", EventKey = "visit-offer-1", OccurredUtc = now, DueUtc = now, ExpiresUtc = now.AddHours(24) });
            await session.SaveChangesAsync();
        }

        using var q = f.Store.QuerySession(f.Tenant);
        var item = Assert.Single(await q.Query<StaffInboxItem>().Where(i => i.EmployeeId == cleaner.Id).ToListAsync());
        Assert.Equal("VisitOffer", item.Kind);
        Assert.Equal("/account/", item.Link);
    }

    [QualityCycleDatabaseFact]
    public async Task A_new_partner_request_is_kept_for_admins_and_managers_with_their_own_link()
    {
        using var f = await Fixture.Create();
        var admin = new Employee { Role = Employee.RoleAdmin, KeycloakUserId = "admin-inbox" };
        var manager = new Employee { Role = Employee.RoleManager, KeycloakUserId = "manager-inbox" };
        using (var db = f.Store.LightweightSession(f.Tenant)) { db.Store(admin, manager); await db.SaveChangesAsync(); }
        using (var session = f.Store.LightweightSession(f.Tenant))
        {
            await new PushOutbox().StagePartnerRequestAsync(session, Guid.NewGuid(), 1, DateTimeOffset.UtcNow);
            await session.SaveChangesAsync();
        }

        using var q = f.Store.QuerySession(f.Tenant);
        var items = await q.Query<StaffInboxItem>().Where(i => i.Kind == "PartnerRequest").ToListAsync();
        Assert.Equal("/admin/partner-requests/", Assert.Single(items, i => i.EmployeeId == admin.Id).Link);
        Assert.Equal("/manager/partner-requests/", Assert.Single(items, i => i.EmployeeId == manager.Id).Link);
    }
}
