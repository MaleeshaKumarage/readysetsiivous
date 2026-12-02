using CleaningSuite.Application.Employees;
using CleaningSuite.Application.Partners;
using CleaningSuite.Application.QualityCycle;
using CleaningSuite.Application.Shifts;
using CleaningSuite.Application.Tenants;
using CleaningSuite.Domain.Companies;
using CleaningSuite.Domain.Employees;
using CleaningSuite.Infrastructure.Persistence;
using CleaningSuite.Tests.QualityCycle;
using Marten;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Moq;
using Xunit;

namespace CleaningSuite.Tests.Shifts;

/// <summary>
/// An employee given a visit with the scheduler's + Visit (a property main-shift visit) sees it in the
/// employee portal: Today for a visit today, Upcoming for a visit tomorrow. Runs the real services
/// against PostgreSQL, the same way production creates and reads the visit.
/// </summary>
[Collection("Database integration")]
public class EmployeePortalMainVisitDatabaseTests
{
    [QualityCycleDatabaseFact]
    public async Task A_visit_added_with_the_scheduler_shows_in_the_employees_today_and_upcoming_lists()
    {
        var tenant = "portal-" + Guid.NewGuid().ToString("N");
        var connection = Environment.GetEnvironmentVariable("QC_TEST_CONNECTION_STRING")!;
        var services = new ServiceCollection(); services.AddLogging();
        services.AddTestMarten(connection, databaseSchemaName: "portal_" + Guid.NewGuid().ToString("N"));
        var context = new Mock<ITenantContext>(); context.SetupGet(t => t.TenantId).Returns(tenant);
        services.AddSingleton(context.Object);
        services.AddSingleton<IConfiguration>(new ConfigurationBuilder()
            .AddInMemoryCollection(new Dictionary<string, string?> { ["ConnectionStrings:DefaultConnection"] = connection }).Build());
        services.AddScoped<ITenantSession, TenantSessionFactory>();
        services.AddScoped<ITenantProfileRepository, TenantProfileRepository>();
        services.AddScoped<IShiftRepository, ShiftRepository>();
        services.AddScoped<IQualityCycleRepository, QualityCycleRepository>();
        services.AddScoped<IEmployeeRepository, EmployeeRepository>();
        services.AddScoped<IShiftWorkReservation, ShiftWorkReservation>();
        services.AddScoped<IPartnerStore, PartnerStore>();
        services.AddScoped<BranchVisitService>();
        await using var provider = services.BuildServiceProvider();
        var store = provider.GetRequiredService<IDocumentStore>();
        await store.Storage.ApplyAllConfiguredChangesToDatabaseAsync();

        // Production-shaped data: an active company and property with a price, and an employee who accepts work automatically.
        var company = new Company { Name = "House & Marine Finland Oy", IsActive = true };
        var branch = new Branch { CompanyId = company.Id, Name = "Niemenkatu 7 A 28", Street = "Niemenkatu 7 A 28", PostalCode = "15500", City = "Lahti",
            IsActive = true, SizeM2 = 61, RoomCount = 3, BedCount = 5,
            PriceVersions = [new BranchPriceVersion(new DateOnly(2026, 1, 1), "PerVisit", 100m, 25.5m, 180)] };
        var employee = new Employee { FirstName = "Niroshan", LastName = "Don", Email = "nirosh@example.invalid", Role = Employee.RoleEmployee,
            IsActive = true, AutoAcceptWork = true, KeycloakUserId = "kc-" + Guid.NewGuid().ToString("N") };
        using (var db = store.LightweightSession(tenant))
        {
            db.Store(company); db.Store(branch); db.Store(employee);
            await db.SaveChangesAsync();
        }

        var zone = TimeZoneInfo.FindSystemTimeZoneById("Europe/Helsinki");
        var today = DateOnly.FromDateTime(TimeZoneInfo.ConvertTimeFromUtc(DateTime.UtcNow, zone));
        // Added exactly as the scheduler does: + Visit on the property, with the employee chosen.
        await using (var add = provider.CreateAsyncScope())
        {
            var visits = add.ServiceProvider.GetRequiredService<BranchVisitService>();
            var first = await visits.Add(new AddBranchVisit(branch.Id, today, today, "10:00", "13:00", EmployeeId: employee.Id), default);
            Assert.Equal(employee.Id, first.EmployeeId);
        }
        await using (var add = provider.CreateAsyncScope())
        {
            var visits = add.ServiceProvider.GetRequiredService<BranchVisitService>();
            var second = await visits.Add(new AddBranchVisit(branch.Id, today.AddDays(1), today.AddDays(1), "10:00", "13:00", EmployeeId: employee.Id), default);
            Assert.Equal(employee.Id, second.EmployeeId);
        }

        // Read as the employee portal does: GET /api/v1/me/shifts/calendar?view=today, then view=future.
        async Task<IReadOnlyList<MyShiftOccurrenceDto>> Portal(string view)
        {
            await using var scope = provider.CreateAsyncScope();
            var window = ShiftCalendarWindow.Create(view, null, DateTime.UtcNow, zone);
            var handler = ActivatorUtilities.CreateInstance<QualityCycleHandlers.GetMyShiftsQueryHandler>(scope.ServiceProvider);
            return await handler.Handle(new GetMyShiftsQuery(employee.Id, window.FromUtc, window.ToUtc), default);
        }
        var todayList = await Portal("today");
        var upcoming = await Portal("future");
        Assert.Single(todayList);
        Assert.Single(upcoming);
    }
}
