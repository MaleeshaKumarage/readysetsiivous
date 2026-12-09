using CleaningSuite.Application.Notifications;
using CleaningSuite.Domain.Notifications;
using CleaningSuite.Domain.QualityCycle;
using CleaningSuite.Domain.Shifts;
using CleaningSuite.Infrastructure.Notifications;
using CleaningSuite.Infrastructure.Persistence;
using CleaningSuite.Tests.QualityCycle;
using Marten;

using BranchFixture = CleaningSuite.Tests.Partners.BranchMainShiftDatabaseTests.Fixture;

namespace CleaningSuite.Tests.Notifications;

// The office hears about visits that slip: not started an hour after their start, or still running an hour after their end.
public class VisitTimingAlertsTests
{
    private static readonly DateTime Start = new(2026, 12, 9, 6, 0, 0, DateTimeKind.Utc);
    private static readonly Guid Aino = Guid.NewGuid(), Mika = Guid.NewGuid();
    private static VisitTimingAlerts.VisitWork Visit(bool cancelled = false, params Guid[] cleaners) =>
        new(Start, Start.AddHours(2), cleaners.Length == 0 ? [Aino] : cleaners, cancelled);
    private static string? At(VisitTimingAlerts.VisitWork visit, double hoursAfterStart, params VisitTimingAlerts.FormState[] forms) =>
        VisitTimingAlerts.Due(visit, forms, Start.AddHours(hoursAfterStart));

    [Fact]
    public void An_assigned_visit_nobody_started_is_reported_from_an_hour_after_its_start_for_three_hours()
    {
        Assert.Null(At(Visit(), 0.99));
        Assert.Equal(VisitTimingAlerts.NotStarted, At(Visit(), 1));
        Assert.Equal(VisitTimingAlerts.NotStarted, At(Visit(), 3.9));
        Assert.Null(At(Visit(), 4));
    }

    [Fact]
    public void A_started_visit_is_reported_only_when_it_is_still_running_an_hour_after_its_end()
    {
        var started = new VisitTimingAlerts.FormState(Aino, true, false);
        Assert.Null(At(Visit(), 1.5, started));
        Assert.Null(At(Visit(), 2.99, started));
        Assert.Equal(VisitTimingAlerts.RunningLate, At(Visit(), 3, started));
        Assert.Null(At(Visit(), 6, started));
    }

    [Fact]
    public void Finished_cancelled_and_unassigned_visits_are_not_reported()
    {
        Assert.Null(At(Visit(), 3, new VisitTimingAlerts.FormState(Aino, true, true)));
        Assert.Null(At(Visit(), 1.5, new VisitTimingAlerts.FormState(Aino, false, true)));
        Assert.Null(At(Visit(cancelled: true), 1.5));
        Assert.Null(VisitTimingAlerts.Due(new(Start, Start.AddHours(2), [], false), [], Start.AddHours(1.5)));
        // A team visit is still running until every cleaner has finished.
        Assert.Equal(VisitTimingAlerts.RunningLate, At(Visit(false, Aino, Mika), 3, new(Aino, true, true), new(Mika, true, false)));
    }

    [Fact]
    public void The_text_names_the_cleaners_and_the_visit()
    {
        Assert.Equal("Cleaner: Aino Korhonen. Visit: Apartment, 9 Dec 08:00.", VisitTimingAlerts.Text(["Aino Korhonen"], "Visit: Apartment, 9 Dec 08:00."));
        Assert.Equal("Cleaners: Aino Korhonen, Mika Laine. Visit: Apartment, 9 Dec 08:00.", VisitTimingAlerts.Text(["Aino Korhonen", "Mika Laine"], "Visit: Apartment, 9 Dec 08:00."));
        Assert.Equal("Visit: Apartment, 9 Dec 08:00.", VisitTimingAlerts.Text([], "Visit: Apartment, 9 Dec 08:00."));
        Assert.True(StaffAlertCopy.Knows(VisitTimingAlerts.NotStarted)); Assert.True(StaffAlertCopy.Knows(VisitTimingAlerts.RunningLate));
        Assert.False(NotificationEvents.IsAdminOnly(VisitTimingAlerts.NotStarted));
    }
}

[Collection("Database integration")]
public class VisitTimingRunnerDatabaseTests
{
    private sealed class Clock(DateTimeOffset now) : TimeProvider { public DateTimeOffset Now = now; public override DateTimeOffset GetUtcNow() => Now; }

    [QualityCycleDatabaseFact]
    public async Task A_late_visit_is_reported_once_as_not_started_and_later_once_as_still_running()
    {
        using var f = await BranchFixture.Create();
        // 08:00–10:00 in Helsinki on the fixture day (UTC+2 in November), assigned to the cleaner.
        var shift = Shift.Create(f.Company.Id, f.Branch.Id, "Daily", new ShiftSchedule { Type = ShiftScheduleType.DailySameTime, DailyStart = TimeSpan.FromHours(8), DailyEnd = TimeSpan.FromHours(10) },
            null, BranchFixture.Day.ToDateTime(TimeOnly.MinValue), null);
        var assignment = ShiftAssignment.Create(shift.Id, f.Cleaner.Id, null); assignment.AssignedAtUtc = BranchFixture.DayStart.AddDays(-1);
        using (var writer = f.Store.LightweightSession(f.Tenant)) { writer.Store(shift); writer.Store(assignment); await writer.SaveChangesAsync(); }
        var start = BranchFixture.DayStart.AddHours(8);
        var clock = new Clock(new DateTimeOffset(start.AddMinutes(50), TimeSpan.Zero));

        async Task Run() { using var session = f.Session(); await new VisitTimingRunner(session, new ShiftRepository(session), new QualityCycleRepository(session, f.Store),
            new PushOutbox(), f.Profiles.Object, BranchFixture.Context(f.Tenant), clock).RunAsync(); }
        async Task<List<StaffInboxItem>> Inbox(string kind) { using var q = f.Store.QuerySession(f.Tenant); return (await q.Query<StaffInboxItem>().Where(i => i.Kind == kind).ToListAsync()).ToList(); }

        await Run();
        Assert.Empty(await Inbox(VisitTimingAlerts.NotStarted));

        clock.Now = new DateTimeOffset(start.AddMinutes(65), TimeSpan.Zero);
        await Run(); await Run();
        var notStarted = Assert.Single(await Inbox(VisitTimingAlerts.NotStarted));
        Assert.Equal(f.Admin.Id, notStarted.EmployeeId);
        Assert.Equal("A visit has not started an hour after its start time. Cleaner: First Employee. Visit: Apartment, 10 Nov 08:00.", notStarted.Body);

        var form = QualityCycleForm.Create(shift.Id, shift.Name, f.Cleaner.Id, "First Employee", Guid.Empty, "Shift activities", start, [], start.AddHours(2));
        form.CompanyId = f.Company.Id; form.BranchId = f.Branch.Id; form.Start(start.AddMinutes(70));
        using (var writer = f.Store.LightweightSession(f.Tenant)) { writer.Store(form); await writer.SaveChangesAsync(); }
        clock.Now = new DateTimeOffset(start.AddHours(2).AddMinutes(30), TimeSpan.Zero);
        await Run();
        Assert.Empty(await Inbox(VisitTimingAlerts.RunningLate));

        clock.Now = new DateTimeOffset(start.AddHours(3).AddMinutes(5), TimeSpan.Zero);
        await Run(); await Run();
        Assert.Equal("A visit is still running an hour after its scheduled end. Cleaner: First Employee. Visit: Apartment, 10 Nov 08:00.", Assert.Single(await Inbox(VisitTimingAlerts.RunningLate)).Body);
        Assert.Single(await Inbox(VisitTimingAlerts.NotStarted));
    }
}
