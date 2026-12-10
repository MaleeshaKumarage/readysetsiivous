using CleaningSuite.Application.Companies;
using CleaningSuite.Application.Dashboard;
using CleaningSuite.Application.Employees;
using CleaningSuite.Application.Partners;
using CleaningSuite.Application.Shifts;
using CleaningSuite.Application.Tenants;
using CleaningSuite.Domain.Companies;
using CleaningSuite.Domain.Employees;
using CleaningSuite.Domain.Partners;
using CleaningSuite.Domain.Shifts;
using CleaningSuite.Domain.Tenants;
using Marten;
using Moq;

namespace CleaningSuite.Tests.Dashboard;

// A partner booking without a fixed start holds its whole requested window so nothing else is booked over it. On the
// dashboard it used to count the whole window as working time: "any time Fri 11 – Sat 12 Dec" added 48 hours.
public class DashboardPartnerWindowHoursTests
{
    private sealed class Clock(DateTime now) : TimeProvider { public override DateTimeOffset GetUtcNow() => new(now); }
    // Wednesday 9 Dec 2026, 10:00 in Helsinki.
    private static readonly DateTime Now = new(2026, 12, 9, 8, 0, 0, DateTimeKind.Utc);
    // Friday 11 Dec 00:00 to Sunday 13 Dec 00:00 in Helsinki: the two-day window the partner asked for.
    private static readonly DateTime WindowStart = new(2026, 12, 10, 22, 0, 0, DateTimeKind.Utc);
    private static readonly DateTime WindowEnd = new(2026, 12, 12, 22, 0, 0, DateTimeKind.Utc);

    private static async Task<DashboardEmployeeWeek> Week(int estimatedMinutes)
    {
        var maleesha = new Employee { FirstName = "Maleesha", LastName = "Kumarage", Role = Employee.RoleAdmin, IsActive = true };
        var company = Company.Create("1234567-8", "Metehe Oy");
        var main = Shift.Create(company.Id, Guid.NewGuid(), "Cleaning — Järvenpää", new ShiftSchedule { Type = ShiftScheduleType.OnCallFlexible },
            null, new DateTime(2026, 11, 1), null, null);
        var request = new PartnerCleaningRequest { Id = Guid.NewGuid(), CompanyId = company.Id, EstimatedDurationMinutes = estimatedMinutes };
        var visit = ShiftOccurrenceException.Create(main.Id, null, WindowStart, WindowEnd, ShiftOccurrenceExceptionStatus.Extra, "Accepted partner cleaning", maleesha.Id);
        visit.PartnerRequestId = request.Id;

        var shifts = new Mock<IShiftRepository>();
        shifts.Setup(x => x.ListAllAsync(It.IsAny<CancellationToken>())).ReturnsAsync([main]);
        shifts.Setup(x => x.ListRosterInputsAsync(It.IsAny<IReadOnlyCollection<Guid>>(), It.IsAny<DateTime>(), It.IsAny<DateTime>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync(new ShiftRosterInputs(new Dictionary<Guid, IReadOnlyList<ShiftOccurrenceException>> { [main.Id] = [visit] },
                new Dictionary<Guid, IReadOnlyList<ShiftAssignment>>(), new Dictionary<Guid, IReadOnlyList<ShiftOccurrenceAssignment>>()));
        var employees = new Mock<IEmployeeRepository>();
        employees.Setup(x => x.ListAsync(false, It.IsAny<CancellationToken>())).ReturnsAsync([maleesha]);
        var companies = new Mock<ICompanyRepository>();
        companies.Setup(x => x.GetAsync(company.Id, It.IsAny<CancellationToken>())).ReturnsAsync(company);
        var profiles = new Mock<ITenantProfileRepository>();
        profiles.Setup(x => x.GetAsync("t", It.IsAny<CancellationToken>())).ReturnsAsync(new TenantProfile { TimeZoneId = "Europe/Helsinki" });
        var tenant = new Mock<ITenantContext>(); tenant.SetupGet(x => x.TenantId).Returns("t");
        var session = new Mock<IDocumentSession>();
        session.Setup(x => x.LoadManyAsync<PartnerCleaningRequest>(It.IsAny<CancellationToken>(), It.IsAny<Guid[]>())).ReturnsAsync([request]);
        var partners = new Mock<IPartnerStore>();
        partners.SetupGet(x => x.Session).Returns(session.Object);

        return await new GetAdminDashboardEmployeeHoursHandler(shifts.Object, employees.Object, companies.Object, profiles.Object, tenant.Object,
            new Clock(Now), partners.Object).Handle(new(null), default);
    }

    [Fact]
    public async Task A_partner_booking_over_a_two_day_window_counts_its_estimated_cleaning_time()
    {
        var row = Assert.Single((await Week(180)).Employees);
        Assert.Equal(3m, row.ScheduledHours);
        Assert.Equal(3m, Assert.Single(row.Companies).ScheduledHours);
    }

    [Fact]
    public async Task A_booking_without_an_estimate_keeps_its_booked_length()
    {
        var row = Assert.Single((await Week(0)).Employees);
        Assert.Equal(48m, row.ScheduledHours);
    }
}
