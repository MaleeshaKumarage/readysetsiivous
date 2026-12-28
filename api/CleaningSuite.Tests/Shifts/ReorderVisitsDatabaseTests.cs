using CleaningSuite.Application;
using CleaningSuite.Application.Activity;
using CleaningSuite.Application.Employees;
using CleaningSuite.Application.QualityCycle;
using CleaningSuite.Application.Shifts;
using CleaningSuite.Application.Tenants;
using CleaningSuite.Domain.Shifts;
using CleaningSuite.Infrastructure.Persistence;
using CleaningSuite.Tests.QualityCycle;
using Marten;
using MediatR;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Moq;
using Xunit;

namespace CleaningSuite.Tests.Shifts;

/// <summary>
/// Better visit order's one-step apply against a real PostgreSQL database: one employee's visits move to new times
/// together, checked against each other's new times, and are saved whole or not at all.
/// </summary>
[Collection("Database integration")]
public class ReorderVisitsDatabaseTests
{
    private static readonly DateTime Day = new(2030, 3, 4, 0, 0, 0, DateTimeKind.Utc);

    private sealed record Fixture(ServiceProvider Provider, string Tenant, Guid Cleaner) : IAsyncDisposable
    {
        /// <summary>Sends one request in its own scope, as the API does, and closes the scope's sessions after.</summary>
        public async Task<T> Send<T>(IRequest<T> request)
        {
            await using var scope = Provider.CreateAsyncScope();
            return await scope.ServiceProvider.GetRequiredService<IMediator>().Send(request);
        }
        public ValueTask DisposeAsync() => Provider.DisposeAsync();
    }

    private static async Task<Fixture> BuildAsync()
    {
        var tenant = "reorder-" + Guid.NewGuid().ToString("N");
        var connection = Environment.GetEnvironmentVariable("QC_TEST_CONNECTION_STRING")!;
        var services = new ServiceCollection(); services.AddLogging();
        services.AddTestMarten(connection, databaseSchemaName: "reorder_" + Guid.NewGuid().ToString("N"));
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
        services.AddMediatR(cfg =>
        {
            cfg.RegisterServicesFromAssembly(typeof(AssemblyMarker).Assembly);
            cfg.AddOpenBehavior(typeof(SchedulingWriteBehavior<,>));
        });
        var provider = services.BuildServiceProvider();
        await provider.GetRequiredService<IDocumentStore>().Storage.ApplyAllConfiguredChangesToDatabaseAsync();
        return new Fixture(provider, tenant, Guid.NewGuid());
    }

    /// <summary>A one-time work order on the test day, worked by the given employees.</summary>
    private static async Task<Shift> Visit(Fixture f, string name, string start, string end, params Guid[] cleaners)
    {
        var shift = Shift.Create(Guid.NewGuid(), Guid.NewGuid(), name, new ShiftSchedule { Type = ShiftScheduleType.OneTime, OneTimeDate = Day,
            OneTimeStart = TimeSpan.Parse(start), OneTimeEnd = TimeSpan.Parse(end) }, null, Day, Day, null);
        using var writer = f.Provider.GetRequiredService<IDocumentStore>().LightweightSession(f.Tenant);
        writer.Store(shift);
        foreach (var cleaner in cleaners) writer.Store(ShiftAssignment.Create(shift.Id, cleaner, "Assigned"));
        await writer.SaveChangesAsync();
        return shift;
    }

    private static async Task<ShiftOccurrenceDto> Occurrence(Fixture f, Shift shift) =>
        Assert.Single(await f.Send(new GetShiftOccurrencesQuery(shift.Id, Day, Day)));

    /// <summary>The visit moved so it starts the given number of hours from its current start.</summary>
    private static async Task<VisitMove> Move(Fixture f, Shift shift, double hours)
    {
        var visit = await Occurrence(f, shift);
        return new VisitMove(shift.Id, null, visit.OriginalStartUtc ?? visit.StartUtc, visit.StartUtc.AddHours(hours), visit.EndUtc.AddHours(hours),
            ShiftOccurrenceExceptionStatus.Moved);
    }

    [QualityCycleDatabaseFact]
    public async Task Two_back_to_back_visits_swap_in_one_step_though_neither_move_fits_alone()
    {
        await using var f = await BuildAsync();
        var first = await Visit(f, "Vantaa", "08:00", "09:00", f.Cleaner);
        var second = await Visit(f, "Espoo", "09:00", "10:00", f.Cleaner);
        var later = await Move(f, first, 1); var earlier = await Move(f, second, -1);

        // One at a time, the second visit lands on the first, which has not moved yet.
        await Assert.ThrowsAsync<ShiftConflictException>(() => f.Send(new SaveShiftOccurrenceExceptionCommand(
            earlier.ShiftId, null, earlier.OriginalStartUtc, earlier.StartUtc, earlier.EndUtc, ShiftOccurrenceExceptionStatus.Moved, "Shorter drive")));

        var saved = await f.Send(new ReorderVisitsCommand(f.Cleaner, [later, earlier], "Shorter drive"));

        Assert.Equal(2, saved.Count);
        Assert.Equal(later.StartUtc, (await Occurrence(f, first)).StartUtc);
        Assert.Equal(earlier.StartUtc, (await Occurrence(f, second)).StartUtc);
        Assert.Equal("Shorter drive", (await Occurrence(f, second)).Reason);
    }

    [QualityCycleDatabaseFact]
    public async Task A_new_order_that_lands_on_a_visit_left_in_place_saves_nothing()
    {
        await using var f = await BuildAsync();
        var first = await Visit(f, "Vantaa", "08:00", "09:00", f.Cleaner);
        var second = await Visit(f, "Espoo", "09:00", "10:00", f.Cleaner);
        await Visit(f, "Helsinki", "11:00", "12:00", f.Cleaner);
        var before = (await Occurrence(f, first)).StartUtc;

        VisitMove[] moves = [await Move(f, first, 3), await Move(f, second, -1)];
        var error = await Assert.ThrowsAsync<ShiftConflictException>(() => f.Send(new ReorderVisitsCommand(f.Cleaner, moves, "Shorter drive")));

        Assert.Contains("Helsinki", error.Message);
        Assert.Equal(before, (await Occurrence(f, first)).StartUtc);
        Assert.Null((await Occurrence(f, second)).ExceptionId);
    }

    [QualityCycleDatabaseFact]
    public async Task Only_visits_the_employee_works_alone_can_be_reordered()
    {
        await using var f = await BuildAsync();
        var other = Guid.NewGuid();
        var own = await Visit(f, "Vantaa", "08:00", "09:00", f.Cleaner);
        var someoneElses = await Visit(f, "Espoo", "10:00", "11:00", other);
        var shared = await Visit(f, "Tapiola", "12:00", "13:00", f.Cleaner, other);

        VisitMove[] withOthers = [await Move(f, own, 2.5), await Move(f, someoneElses, -2)];
        VisitMove[] withShared = [await Move(f, own, 2.5), await Move(f, shared, -4)];
        await Assert.ThrowsAsync<ShiftConflictException>(() => f.Send(new ReorderVisitsCommand(f.Cleaner, withOthers, "Shorter drive")));
        await Assert.ThrowsAsync<ShiftConflictException>(() => f.Send(new ReorderVisitsCommand(f.Cleaner, withShared, "Shorter drive")));
        Assert.Null((await Occurrence(f, own)).ExceptionId);
    }

    [Fact]
    public void A_reorder_is_named_in_the_work_order_history_with_its_reason()
    {
        var name = ActivityNames.For(new ReorderVisitsCommand(Guid.NewGuid(), [], "Shorter drive"))!;
        Assert.Equal("Visit.Reordered", name.Action);
        Assert.Equal("Shorter drive", name.Reason);
    }

    [Fact]
    public async Task A_request_that_names_no_visit_or_the_same_visit_twice_is_refused_before_anything_is_read()
    {
        var handler = new ShiftHandlers.ReorderVisitsCommandHandler(new Mock<IShiftRepository>(MockBehavior.Strict).Object, new Mock<IEmployeeRepository>().Object);
        var start = Day.AddHours(6);
        var move = new VisitMove(Guid.NewGuid(), null, start, start.AddHours(1), start.AddHours(2), ShiftOccurrenceExceptionStatus.Moved);
        await Assert.ThrowsAsync<ShiftConflictException>(() => handler.Handle(new(Guid.NewGuid(), [], "Shorter drive"), default));
        await Assert.ThrowsAsync<ShiftConflictException>(() => handler.Handle(new(Guid.NewGuid(), [move, move], "Shorter drive"), default));
        await Assert.ThrowsAsync<ShiftConflictException>(() => handler.Handle(new(Guid.NewGuid(), [move with { Status = ShiftOccurrenceExceptionStatus.CompanyCancelled }], "Shorter drive"), default));
        await Assert.ThrowsAsync<ShiftConflictException>(() => handler.Handle(new(Guid.NewGuid(), [move], " "), default));
    }
}
