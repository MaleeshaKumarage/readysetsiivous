using CleaningSuite.Application.Common;
using CleaningSuite.Application.Employees;
using CleaningSuite.Application.Notifications;
using CleaningSuite.Application.Partners;
using CleaningSuite.Application.QualityCycle;
using CleaningSuite.Application.Shifts;
using CleaningSuite.Application.Tenants;
using CleaningSuite.Domain.Companies;
using CleaningSuite.Domain.Employees;
using CleaningSuite.Domain.QualityCycle;
using CleaningSuite.Domain.Shifts;
using CleaningSuite.Domain.Tenants;
using CleaningSuite.Tests.QualityCycle;
using Marten;
using Moq;

namespace CleaningSuite.Tests.Notifications;

// Admins and managers hear when a cleaner starts or finishes a visit: once per visit, saved with the work, never for
// the person who did it, and never for a refused or repeated request.
public class VisitWorkAlertsTests
{
    private static readonly DateTime Start = new(2026, 12, 8, 14, 0, 0, DateTimeKind.Utc); // 16:00 in Helsinki
    private sealed class Clock(DateTime now) : TimeProvider { public override DateTimeOffset GetUtcNow() => new(now); }

    private sealed class Setup
    {
        public readonly Employee Employee = new() { IsActive = true, FirstName = "Aino", LastName = "Korhonen" };
        public readonly Branch Branch = new() { Name = "Niemenkatu 7 A 28" };
        public readonly Shift Shift;
        public readonly QualityCycleForm Form;
        public readonly Mock<IEmployeeRepository> Employees = new();
        public readonly Mock<IShiftRepository> Shifts = new();
        public readonly Mock<IQualityCycleRepository> Forms = new();
        public readonly Mock<ITenantContext> Tenant = new();
        public readonly Mock<ITenantProfileRepository> Profiles = new();
        public readonly Mock<IPushOutbox> Push = new();
        public readonly Mock<IPartnerStore> Store = new();
        public readonly Mock<IDocumentSession> Session = new();
        public readonly List<(string Kind, string Key, DateTimeOffset At, string? Detail, Guid? Except)> Alerts = [];

        public Setup(bool started = false)
        {
            Shift = Shift.Create(Guid.NewGuid(), Branch.Id, "Cleaning - Niemenkatu 7 A 28", new ShiftSchedule
                { Type = ShiftScheduleType.DailySameTime, DailyStart = TimeSpan.FromHours(16), DailyEnd = TimeSpan.FromHours(18) }, null, Start.Date.AddDays(-7), null, null);
            Form = QualityCycleForm.Create(Shift.Id, Shift.Name, Employee.Id, "Aino Korhonen", Guid.NewGuid(), "Checklist", Start, ["Kitchen"], Start.AddHours(2));
            Form.BranchId = Branch.Id;
            if (started) Form.Start(Start.AddMinutes(5));
            Tenant.SetupGet(x => x.TenantId).Returns("t");
            Profiles.Setup(x => x.GetAsync("t", It.IsAny<CancellationToken>())).ReturnsAsync(new TenantProfile { TimeZoneId = "Europe/Helsinki" });
            var assignment = ShiftAssignment.Create(Shift.Id, Employee.Id, null); assignment.AssignedAtUtc = Start.AddDays(-8);
            Employees.Setup(x => x.GetByIdAsync(Employee.Id, It.IsAny<CancellationToken>())).ReturnsAsync(Employee);
            Shifts.Setup(x => x.GetAsync(Shift.Id, It.IsAny<CancellationToken>())).ReturnsAsync(Shift);
            Shifts.Setup(x => x.GetAssignmentAsync(Shift.Id, Employee.Id, It.IsAny<CancellationToken>())).ReturnsAsync(assignment);
            Shifts.Setup(x => x.ListAssignmentHistoryAsync(Shift.Id, It.IsAny<CancellationToken>())).ReturnsAsync([assignment]);
            Forms.Setup(x => x.GetFormAsync(Form.Id, It.IsAny<CancellationToken>())).ReturnsAsync(Form);
            Forms.Setup(x => x.GetFormByTokenAsync(Form.Token, It.IsAny<CancellationToken>())).ReturnsAsync(Form);
            Forms.Setup(x => x.GetFormByShiftOccurrenceAsync(Shift.Id, Employee.Id, Start, It.IsAny<CancellationToken>())).ReturnsAsync(Form);
            Session.Setup(x => x.LoadAsync<Branch>(Branch.Id, It.IsAny<CancellationToken>())).ReturnsAsync(Branch);
            Store.SetupGet(x => x.Session).Returns(Session.Object);
            Push.Setup(x => x.StageStaffAlertAsync(It.IsAny<IDocumentSession>(), It.IsAny<string>(), It.IsAny<string>(), It.IsAny<DateTimeOffset>(), It.IsAny<CancellationToken>(), It.IsAny<string?>(), It.IsAny<Guid?>()))
                .Callback((IDocumentSession _, string kind, string key, DateTimeOffset at, CancellationToken _, string? detail, Guid? except) => Alerts.Add((kind, key, at, detail, except)))
                .Returns(Task.CompletedTask);
        }

        public Task<QualityCycleFormDto> StartWork(DateTime now) => new QualityCycleHandlers.StartQualityCycleFormCommandHandler(Shifts.Object, Employees.Object, Forms.Object,
            WorkAccessFixtures.Reservation, new Clock(now), Profiles.Object, Tenant.Object, Push.Object, Store.Object).Handle(new(Shift.Id, Employee.Id, Start, Start.AddHours(2)), default);
        public Task<QualityCycleFormDto> End(DateTime now, Guid? employee = null) => new QualityCycleHandlers.EndQualityCycleFormCommandHandler(Forms.Object, NoopUploadContentValidator.Instance,
            Shifts.Object, Employees.Object, WorkAccessFixtures.Reservation, new Clock(now), Profiles.Object, Tenant.Object, Push.Object, Store.Object)
            .Handle(new(Form.Id, employee ?? Employee.Id, [new("Kitchen", true)]), default);
        public Task<QualityCycleFormDto> SubmitByLink(DateTime now) => new QualityCycleHandlers.SubmitQualityCycleFormCommandHandler(Forms.Object, NoopUploadContentValidator.Instance,
            Shifts.Object, Employees.Object, WorkAccessFixtures.Reservation, new Clock(now), Profiles.Object, Tenant.Object, Push.Object, Store.Object)
            .Handle(new(Form.Token, [new("Kitchen", true)]), default);
    }

    [Fact]
    public async Task Starting_a_visit_tells_the_office_who_started_where_and_when_but_not_the_cleaner()
    {
        var s = new Setup();
        await s.StartWork(Start.AddMinutes(5));

        var alert = Assert.Single(s.Alerts);
        Assert.Equal(VisitWorkAlerts.Started, alert.Kind);
        Assert.Equal(s.Form.Id.ToString("N"), alert.Key);
        Assert.Equal("Aino Korhonen at 16:05. Visit: Niemenkatu 7 A 28, 8 Dec 16:00.", alert.Detail);
        Assert.Equal(s.Employee.Id, alert.Except);
        Assert.Equal(Start.AddMinutes(5), alert.At.UtcDateTime);
    }

    [Fact]
    public async Task Starting_work_that_is_already_started_sends_no_second_alert()
    {
        var s = new Setup(started: true);
        await s.StartWork(Start.AddMinutes(30));
        Assert.Empty(s.Alerts);
    }

    [Fact]
    public async Task Finishing_a_visit_tells_the_office_the_finish_time()
    {
        var s = new Setup(started: true);
        await s.End(Start.AddHours(2).AddMinutes(2));

        var alert = Assert.Single(s.Alerts);
        Assert.Equal(VisitWorkAlerts.Completed, alert.Kind);
        Assert.Equal("Aino Korhonen at 18:02. Visit: Niemenkatu 7 A 28, 8 Dec 16:00.", alert.Detail);
        Assert.Equal(s.Employee.Id, alert.Except);
    }

    [Fact]
    public async Task Finishing_from_the_emailed_checklist_link_also_tells_the_office()
    {
        var s = new Setup(started: true);
        await s.SubmitByLink(Start.AddHours(2));
        Assert.Equal(VisitWorkAlerts.Completed, Assert.Single(s.Alerts).Kind);
    }

    [Fact]
    public async Task A_refused_finish_sends_nothing()
    {
        var s = new Setup(started: true);
        await Assert.ThrowsAsync<UnauthorizedAccessException>(() => s.End(Start.AddHours(2), employee: Guid.NewGuid()));
        var unstarted = new Setup();
        await Assert.ThrowsAsync<QualityCycleConflictException>(() => unstarted.End(Start.AddHours(2)));
        Assert.Empty(s.Alerts); Assert.Empty(unstarted.Alerts);
    }

    [Fact]
    public async Task A_visit_without_a_property_name_falls_back_to_the_shift_name()
    {
        var s = new Setup();
        s.Session.Setup(x => x.LoadAsync<Branch>(s.Branch.Id, It.IsAny<CancellationToken>())).ReturnsAsync((Branch?)null);
        await s.StartWork(Start.AddMinutes(5));
        Assert.Equal("Aino Korhonen at 16:05. Visit: Cleaning - Niemenkatu 7 A 28, 8 Dec 16:00.", Assert.Single(s.Alerts).Detail);
    }

    [Fact]
    public async Task A_visit_still_finishes_when_the_office_alert_cannot_be_prepared()
    {
        var s = new Setup(started: true);
        s.Push.Setup(x => x.StageStaffAlertAsync(It.IsAny<IDocumentSession>(), It.IsAny<string>(), It.IsAny<string>(), It.IsAny<DateTimeOffset>(), It.IsAny<CancellationToken>(), It.IsAny<string?>(), It.IsAny<Guid?>()))
            .ThrowsAsync(new InvalidOperationException("database unavailable"));
        var finished = await s.End(Start.AddHours(2));
        Assert.True(finished.IsSubmitted);
        s.Forms.Verify(x => x.SaveFormAsync(s.Form, It.IsAny<CancellationToken>()), Times.Once);
    }

    [Theory]
    [InlineData("/admin/shifts/", false, "/admin/shifts/")]
    [InlineData("/admin/shifts/", true, "/manager/")]
    [InlineData("/admin/partner-requests/", true, "/manager/partner-requests/")]
    [InlineData("/admin/", true, "/manager/")]
    [InlineData("/me/shifts/", true, "/me/shifts/")]
    public void Alerts_open_the_manager_area_for_managers(string link, bool manager, string expected) =>
        Assert.Equal(expected, StaffAlertCopy.PathFor(link, manager));

    [Fact]
    public void Visit_started_and_finished_can_be_switched_off_by_office_staff_only()
    {
        var staff = NotificationEvents.For(cleaner: true, staff: true).Select(e => e.Key).ToList();
        Assert.Contains(VisitWorkAlerts.Started, staff); Assert.Contains(VisitWorkAlerts.Completed, staff);
        var cleaner = NotificationEvents.For(cleaner: true, staff: false).Select(e => e.Key).ToList();
        Assert.DoesNotContain(VisitWorkAlerts.Started, cleaner); Assert.DoesNotContain(VisitWorkAlerts.Completed, cleaner);
        Assert.Equal(("Visit started", "/admin/shifts/"), (StaffAlertCopy.For(VisitWorkAlerts.Started).Title, StaffAlertCopy.For(VisitWorkAlerts.Started).Link));
        Assert.Equal("Visit finished", StaffAlertCopy.For(VisitWorkAlerts.Completed).Title);
    }
}
