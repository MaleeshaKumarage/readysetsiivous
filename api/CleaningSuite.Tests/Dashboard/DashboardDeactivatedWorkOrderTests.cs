using CleaningSuite.Application.Companies;
using CleaningSuite.Application.Dashboard;
using CleaningSuite.Application.Employees;
using CleaningSuite.Application.Shifts;
using CleaningSuite.Application.Tenants;
using CleaningSuite.Domain.Companies;
using CleaningSuite.Domain.Employees;
using CleaningSuite.Domain.Shifts;
using CleaningSuite.Domain.Tenants;
using Moq;

namespace CleaningSuite.Tests.Dashboard;

// A deactivated work order keeps its past visits on the dashboard, but its visits from now on are cancelled, as in the
// Work queue and the Scheduler. Before, they still counted, so an employee showed hours the Scheduler never shows.
public class DashboardDeactivatedWorkOrderTests
{
    private sealed class Clock(DateTime now) : TimeProvider { public override DateTimeOffset GetUtcNow() => new(now); }
    // Wednesday 9 Dec 2026, 10:00 in Helsinki.
    private static readonly DateTime Now = new(2026, 12, 9, 8, 0, 0, DateTimeKind.Utc);

    private static Shift Daily(Guid companyId, string name, bool active)
    {
        var shift = Shift.Create(companyId, Guid.NewGuid(), name, new ShiftSchedule { Type = ShiftScheduleType.DailySameTime, DailyStart = TimeSpan.FromHours(8), DailyEnd = TimeSpan.FromHours(12) },
            null, new DateTime(2026, 11, 1), null, null);
        if (!active) shift.Deactivate();
        return shift;
    }

    [Fact]
    public async Task A_deactivated_work_order_counts_its_past_visits_this_week_but_not_its_future_ones()
    {
        var maleesha = new Employee { FirstName = "Maleesha", LastName = "Kumarage", Role = Employee.RoleAdmin, IsActive = true };
        var company = Company.Create("1234567-8", "Metehelmi");
        var active = Daily(company.Id, "Active daily", true);
        var removed = Daily(Guid.NewGuid(), "Removed customer daily", false);
        var history = new Dictionary<Guid, IReadOnlyList<ShiftAssignment>>();
        foreach (var shift in new[] { active, removed })
        {
            var assignment = ShiftAssignment.Create(shift.Id, maleesha.Id, null); assignment.AssignedAtUtc = new DateTime(2026, 11, 1);
            history[shift.Id] = [assignment];
        }
        var shifts = new Mock<IShiftRepository>();
        shifts.Setup(x => x.ListAllAsync(It.IsAny<CancellationToken>())).ReturnsAsync([active, removed]);
        shifts.Setup(x => x.ListRosterInputsAsync(It.IsAny<IReadOnlyCollection<Guid>>(), It.IsAny<DateTime>(), It.IsAny<DateTime>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync(new ShiftRosterInputs(new Dictionary<Guid, IReadOnlyList<ShiftOccurrenceException>>(), history, new Dictionary<Guid, IReadOnlyList<ShiftOccurrenceAssignment>>()));
        var employees = new Mock<IEmployeeRepository>();
        employees.Setup(x => x.ListAsync(false, It.IsAny<CancellationToken>())).ReturnsAsync([maleesha]);
        var companies = new Mock<ICompanyRepository>();
        companies.Setup(x => x.GetAsync(company.Id, It.IsAny<CancellationToken>())).ReturnsAsync(company);
        var profiles = new Mock<ITenantProfileRepository>();
        profiles.Setup(x => x.GetAsync("t", It.IsAny<CancellationToken>())).ReturnsAsync(new TenantProfile { TimeZoneId = "Europe/Helsinki" });
        var tenant = new Mock<ITenantContext>(); tenant.SetupGet(x => x.TenantId).Returns("t");

        var week = await new GetAdminDashboardEmployeeHoursHandler(shifts.Object, employees.Object, companies.Object, profiles.Object, tenant.Object, new Clock(Now))
            .Handle(new(null), default);

        var row = Assert.Single(week.Employees);
        // Active: seven 4-hour visits. Deactivated: Monday to Wednesday only; Wednesday's began at 08:00, before 10:00 now.
        Assert.Equal(28m, row.Companies.Single(c => c.CustomerName == "Metehelmi").ScheduledHours);
        Assert.Equal(12m, row.Companies.Single(c => c.CustomerName == "Customer").ScheduledHours);
        Assert.Equal(40m, row.ScheduledHours);
    }
}
