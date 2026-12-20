using CleaningSuite.Application.Notifications;
using CleaningSuite.Application.Tenants;
using CleaningSuite.Application.WorkQueue;
using CleaningSuite.Domain.Employees;
using CleaningSuite.Domain.Notifications;
using CleaningSuite.Domain.Tenants;
using CleaningSuite.Infrastructure.Notifications;
using CleaningSuite.Infrastructure.Persistence;
using CleaningSuite.Tests.QualityCycle;
using Marten;
using Moq;

using Fixture = CleaningSuite.Tests.PushReminderDatabaseTests.Fixture;

namespace CleaningSuite.Tests.Notifications;

// The office's morning summary: what it says, when it is sent, and that each admin and manager gets it once a day.
public class DailySummaryTests
{
    [Theory]
    [InlineData(2, 2, 3, 1, 0, "2 visits today, 2 without an employee. Needs action: 3 visits, 1 partner request.")]
    [InlineData(1, 0, 0, 0, 2, "1 visit today, all with an employee. Needs action: 2 bookings.")]
    [InlineData(0, 0, 0, 0, 0, "No visits today. Nothing needs action.")]
    [InlineData(5, 1, 1, 2, 1, "5 visits today, 1 without an employee. Needs action: 1 visit, 2 partner requests, 1 booking.")]
    public void Summary_text_names_todays_visits_the_unassigned_ones_and_what_needs_action(int today, int without, int visits, int partner, int bookings, string expected) =>
        Assert.Equal(expected, DailySummary.Text(new(today, without, visits, partner, bookings)));

    [Theory]
    [InlineData(6, 59, false)] [InlineData(7, 0, true)] [InlineData(11, 59, true)] [InlineData(12, 0, false)] [InlineData(23, 30, false)]
    public void It_is_sent_from_seven_until_noon_tenant_time(int hour, int minute, bool due) =>
        Assert.Equal(due, DailySummary.IsDue(new DateTime(2026, 12, 8, hour, minute, 0)));

    [Fact]
    public async Task Counts_come_from_the_work_queue_for_today_and_for_all_open_work()
    {
        var queue = new Mock<IWorkQueueReader>();
        var asked = new List<WorkQueueQuery>();
        Dictionary<string, int> Counts(int needs, int scheduled = 0, int progress = 0, int done = 0, int cancelled = 0) => new()
        { [WorkQueueViews.NeedsAction] = needs, [WorkQueueViews.Scheduled] = scheduled, [WorkQueueViews.InProgress] = progress, [WorkQueueViews.Completed] = done, [WorkQueueViews.Cancelled] = cancelled };
        queue.Setup(x => x.ReadAsync(It.IsAny<WorkQueueQuery>(), It.IsAny<CancellationToken>())).ReturnsAsync((WorkQueueQuery q, CancellationToken _) =>
        {
            asked.Add(q);
            var counts = q switch
            {
                { DateFrom: not null, UnassignedOnly: true } => Counts(2),
                { DateFrom: not null } => Counts(2, scheduled: 1, progress: 1, done: 1, cancelled: 4),
                { Source: "shift" } => Counts(3),
                { Source: "partner" } => Counts(1),
                _ => Counts(0),
            };
            return new WorkQueuePage(q.View, q.Source, [], counts[q.View], counts);
        });

        var result = await DailySummary.CountAsync(queue.Object, new DateOnly(2026, 12, 8), default);

        Assert.Equal(new DailySummary.Counts(5, 2, 3, 1, 0), result);
        Assert.All(asked.Where(q => q.DateFrom is not null), q => Assert.Equal(("shift", "2026-12-08", "2026-12-08"), (q.Source, q.DateFrom, q.DateTo)));
        Assert.Equal(["shift", "partner", "booking"], asked.Where(q => q.DateFrom is null).Select(q => q.Source).ToArray());
    }

    [Fact]
    public void The_summary_opens_the_work_queue_and_can_be_switched_off_by_office_staff()
    {
        Assert.Equal(("Morning summary", "/admin/work-queue/"), (StaffAlertCopy.For(DailySummary.Kind).Title, StaffAlertCopy.For(DailySummary.Kind).Link));
        Assert.Equal("/manager/work-queue/", StaffAlertCopy.PathFor("/admin/work-queue/", manager: true));
        Assert.Contains(DailySummary.Kind, NotificationEvents.For(cleaner: false, staff: true).Select(e => e.Key));
        Assert.DoesNotContain(DailySummary.Kind, NotificationEvents.For(cleaner: true, staff: false).Select(e => e.Key));
    }
}

[Collection("Database integration")]
public class DailySummaryRunnerDatabaseTests
{
    private sealed class Clock(DateTimeOffset now) : TimeProvider { public DateTimeOffset Now = now; public override DateTimeOffset GetUtcNow() => Now; }
    private sealed class TestSession(IDocumentStore store, string tenant) : ITenantSession
    {
        private IDocumentSession? session;
        public IDocumentSession Session => session ??= store.DirtyTrackedSession(tenant);
        public string TenantId => tenant;
        public void Reset() { session?.Dispose(); session = null; }
        public Task BeginReservationAsync(CancellationToken ct = default) => Task.CompletedTask;
    }

    private static (DailySummaryRunner Runner, Mock<IWorkQueueReader> Queue) Runner(Fixture f, Clock clock)
    {
        var queue = new Mock<IWorkQueueReader>();
        queue.Setup(x => x.ReadAsync(It.IsAny<WorkQueueQuery>(), It.IsAny<CancellationToken>())).ReturnsAsync((WorkQueueQuery q, CancellationToken _) =>
        {
            var counts = WorkQueueViews.All.ToDictionary(v => v, v => v == WorkQueueViews.NeedsAction ? (q.Source == "shift" ? 2 : 0) : 0);
            return new WorkQueuePage(q.View, q.Source, [], counts[q.View], counts);
        });
        var profiles = new Mock<ITenantProfileRepository>();
        profiles.Setup(x => x.GetAsync(f.Tenant, It.IsAny<CancellationToken>())).ReturnsAsync(new TenantProfile { TimeZoneId = "Europe/Helsinki" });
        return (new DailySummaryRunner(new TestSession(f.Store, f.Tenant), queue.Object, new PushOutbox(), profiles.Object, f.Context, clock), queue);
    }

    [QualityCycleDatabaseFact]
    public async Task Each_admin_and_manager_gets_one_summary_a_day_in_the_bell_and_not_before_seven()
    {
        using var f = await Fixture.Create();
        var admin = new Employee { Role = Employee.RoleAdmin, IsActive = true, KeycloakUserId = "admin-s" };
        var manager = new Employee { Role = Employee.RoleManager, IsActive = true, KeycloakUserId = "manager-s" };
        var quiet = new Employee { Role = Employee.RoleAdmin, IsActive = true, KeycloakUserId = "quiet-s" };
        var cleaner = new Employee { Role = Employee.RoleEmployee, IsActive = true, KeycloakUserId = "cleaner-s" };
        using (var db = f.Store.LightweightSession(f.Tenant))
        {
            db.Store(admin, manager, quiet, cleaner);
            db.Store(new NotificationPreference { Id = NotificationPreference.IdFor(quiet.Id), EmployeeId = quiet.Id, AppOff = [DailySummary.Kind] });
            await db.SaveChangesAsync();
        }
        // 06:50 in Helsinki (UTC+2): too early.
        var clock = new Clock(new DateTimeOffset(2026, 12, 8, 4, 50, 0, TimeSpan.Zero));
        var (runner, queue) = Runner(f, clock);
        await runner.RunAsync();
        queue.Verify(x => x.ReadAsync(It.IsAny<WorkQueueQuery>(), It.IsAny<CancellationToken>()), Times.Never);

        clock.Now = clock.Now.AddMinutes(15); // 07:05
        await Runner(f, clock).Runner.RunAsync();
        var (again, againQueue) = Runner(f, clock.Now.AddMinutes(1) is var later ? new Clock(later) : clock);
        await again.RunAsync();
        againQueue.Verify(x => x.ReadAsync(It.IsAny<WorkQueueQuery>(), It.IsAny<CancellationToken>()), Times.Never);

        using var q = f.Store.QuerySession(f.Tenant);
        var items = await q.Query<StaffInboxItem>().Where(i => i.Kind == DailySummary.Kind).ToListAsync();
        Assert.Equal(new[] { admin.Id, manager.Id }.OrderBy(x => x), items.Select(i => i.EmployeeId).OrderBy(x => x));
        Assert.All(items, i => Assert.Equal("Good morning. 2 visits today, 2 without an employee. Needs action: 2 visits.", i.Body));
        Assert.Equal("/admin/work-queue/", items.Single(i => i.EmployeeId == admin.Id).Link);
        Assert.Equal("/manager/work-queue/", items.Single(i => i.EmployeeId == manager.Id).Link);

        // The next day brings a new summary.
        await Runner(f, new Clock(new DateTimeOffset(2026, 12, 9, 5, 1, 0, TimeSpan.Zero))).Runner.RunAsync();
        Assert.Equal(4, await q.Query<StaffInboxItem>().CountAsync(i => i.Kind == DailySummary.Kind));
    }
}
