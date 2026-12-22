using CleaningSuite.Application;
using CleaningSuite.Application.Activity;
using CleaningSuite.Application.Common;
using CleaningSuite.Application.Employees;
using CleaningSuite.Application.Invoicing;
using CleaningSuite.Application.QualityCycle;
using CleaningSuite.Application.Shifts;
using CleaningSuite.Application.Tenants;
using CleaningSuite.Domain.Activity;
using CleaningSuite.Domain.Invoicing;
using CleaningSuite.Domain.Shifts;
using CleaningSuite.Domain.Tenants;
using CleaningSuite.Infrastructure.Persistence;
using CleaningSuite.Tests.QualityCycle;
using Marten;
using MediatR;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Moq;

namespace CleaningSuite.Tests.Activity;

public class ActivityNamingTests
{
    [Theory]
    [InlineData(typeof(UpdateShiftCommand), "WorkOrder.Edited", "Edited work order")]
    [InlineData(typeof(DeactivateShiftCommand), "WorkOrder.Deactivated", "Deactivated work order")]
    [InlineData(typeof(ReactivateShiftCommand), "WorkOrder.Reactivated", "Reactivated work order")]
    [InlineData(typeof(DeleteShiftCommand), "WorkOrder.Deleted", "Deleted work order")]
    public void Work_order_commands_have_readable_names(Type command, string action, string summary)
    {
        object request = command.Name switch
        {
            nameof(UpdateShiftCommand) => new UpdateShiftCommand(Guid.NewGuid(), Guid.NewGuid(), Guid.NewGuid(), "W", new ShiftSchedule()),
            nameof(DeactivateShiftCommand) => new DeactivateShiftCommand(Guid.NewGuid()),
            nameof(ReactivateShiftCommand) => new ReactivateShiftCommand(Guid.NewGuid()),
            _ => new DeleteShiftCommand(Guid.NewGuid()),
        };
        var name = ActivityNames.For(request);
        Assert.Equal(action, name!.Action);
        Assert.Equal(summary, name.Summary);
    }

    [Fact]
    public void Creating_and_checklist_changes_are_named_and_other_requests_are_not()
    {
        Assert.Equal("WorkOrder.Created", ActivityNames.For(new CreateShiftCommand(Guid.NewGuid(), Guid.NewGuid(), "W", new ShiftSchedule()))!.Action);
        Assert.Equal("WorkOrder.ChecklistChanged", ActivityNames.For(new SetShiftQualityCycleTemplateCommand(Guid.NewGuid(), Guid.NewGuid()))!.Action);
        Assert.Equal("WorkOrder.ChecklistRemoved", ActivityNames.For(new SetShiftQualityCycleTemplateCommand(Guid.NewGuid(), null))!.Action);
        Assert.Null(ActivityNames.For(new GetShiftQuery(Guid.NewGuid())));
    }

    [Fact]
    public async Task The_behaviour_names_the_action_only_while_the_command_runs()
    {
        string? seen = null;
        await new ActivityNamingBehavior<DeactivateShiftCommand, Unit>().Handle(new DeactivateShiftCommand(Guid.NewGuid()),
            _ => { seen = ActivityScope.Current.Action; return Task.FromResult(Unit.Value); }, default);
        Assert.Equal("WorkOrder.Deactivated", seen);
        Assert.Null(ActivityScope.Current.Action);
    }

    [Fact]
    public async Task An_outer_action_keeps_its_name_inside_a_work_order_command()
    {
        string? seen = null;
        using (ActivityScope.Describe("Partner.RequestAccepted", "Accepted partner request"))
            await new ActivityNamingBehavior<DeactivateShiftCommand, Unit>().Handle(new DeactivateShiftCommand(Guid.NewGuid()),
                _ => { seen = ActivityScope.Current.Action; return Task.FromResult(Unit.Value); }, default);
        Assert.Equal("Partner.RequestAccepted", seen);
    }

    [Fact]
    public async Task Price_changes_are_named_while_the_price_is_saved()
    {
        var shiftId = Guid.NewGuid();
        var shifts = new Mock<IShiftRepository>();
        shifts.Setup(s => s.GetAsync(shiftId, It.IsAny<CancellationToken>())).ReturnsAsync(new Shift
        {
            Id = shiftId, Name = "Visit", IsActive = true,
            Schedule = new ShiftSchedule { Type = ShiftScheduleType.OneTime, OneTimeDate = new DateTime(2026, 10, 1), OneTimeStart = new TimeSpan(9, 0, 0), OneTimeEnd = new TimeSpan(11, 0, 0) },
        });
        var invoices = new Mock<IInvoiceRepository>();
        invoices.Setup(i => i.ListAsync(null, null, It.IsAny<CancellationToken>())).ReturnsAsync(Array.Empty<Invoice>());
        var reservation = new Mock<IShiftWorkReservation>();
        reservation.Setup(r => r.AcquireAsync(It.IsAny<CancellationToken>())).ReturnsAsync(new Lease());
        var tenant = new Mock<ITenantContext>(); tenant.SetupGet(t => t.TenantId).Returns("readysetsiivous");
        var profiles = new Mock<ITenantProfileRepository>();
        profiles.Setup(p => p.GetAsync("readysetsiivous", It.IsAny<CancellationToken>())).ReturnsAsync(new TenantProfile { TimeZoneId = "Europe/Helsinki" });
        var billing = new Mock<IShiftBillingRepository>();
        var seen = new List<(string? Action, string? Reason)>();
        billing.Setup(b => b.SaveAsync(It.IsAny<ShiftBillingProfile>(), It.IsAny<CancellationToken>()))
            .Callback(() => seen.Add((ActivityScope.Current.Action, ActivityScope.Current.Reason))).Returns(Task.CompletedTask);
        var service = new ShiftBillingSettingsService(shifts.Object, billing.Object, invoices.Object, profiles.Object, tenant.Object, reservation.Object);

        await service.SaveAsync(shiftId, new ShiftPricingPlan("PerOccurrence", 40m, 25.5m, new DateOnly(2026, 10, 1)), default);
        Assert.Equal(("Pricing.Changed", (string?)null), Assert.Single(seen));
        Assert.Null(ActivityScope.Current.Action);

        // A visit price is named, with its reason, from the moment the work order is read for the change.
        shifts.Setup(s => s.GetAsync(shiftId, It.IsAny<CancellationToken>()))
            .Callback(() => seen.Add((ActivityScope.Current.Action, ActivityScope.Current.Reason))).ReturnsAsync(new Shift { Id = shiftId, PricingMode = ShiftPricingMode.Monthly });
        await Assert.ThrowsAnyAsync<Exception>(() => service.SaveOccurrenceAsync(shiftId,
            new ShiftOccurrencePrice(new DateTime(2026, 10, 1, 6, 0, 0, DateTimeKind.Utc), 55m, "Extra rooms"), default));
        Assert.Equal(("Pricing.VisitPriceChanged", "Extra rooms"), seen[^1]);
        Assert.Null(ActivityScope.Current.Action);
    }

    private sealed class Lease : IAsyncDisposable { public ValueTask DisposeAsync() => ValueTask.CompletedTask; }
}

[Collection("Database integration")]
public class ActivityNamingDatabaseTests
{
    [QualityCycleDatabaseFact]
    public async Task Work_order_commands_sent_through_the_pipeline_are_logged_by_name_and_person()
    {
        var tenant = "naming-" + Guid.NewGuid().ToString("N");
        var connection = Environment.GetEnvironmentVariable("QC_TEST_CONNECTION_STRING")!;
        var services = new ServiceCollection(); services.AddLogging();
        services.AddTestMarten(connection, databaseSchemaName: "naming_" + Guid.NewGuid().ToString("N"));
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
            cfg.AddOpenBehavior(typeof(ActivityNamingBehavior<,>));
            cfg.AddOpenBehavior(typeof(SchedulingWriteBehavior<,>));
        });
        await using var provider = services.BuildServiceProvider();
        var store = provider.GetRequiredService<IDocumentStore>();
        await store.Storage.ApplyAllConfiguredChangesToDatabaseAsync();
        var shift = Shift.Create(Guid.NewGuid(), Guid.NewGuid(), "Window clean", new ShiftSchedule { Type = ShiftScheduleType.OnCallFlexible }, null, null, null);
        using (var db = store.LightweightSession(tenant)) { db.Store(shift); await db.SaveChangesAsync(); }

        using (ActivityScope.BeginActor(new ActivityActorSnapshot { Name = "Anna Admin", Role = "admin" }))
        {
            await using (var scope = provider.CreateAsyncScope())
                await scope.ServiceProvider.GetRequiredService<IMediator>().Send(new DeactivateShiftCommand(shift.Id));
            await using (var scope = provider.CreateAsyncScope())
                await scope.ServiceProvider.GetRequiredService<IMediator>().Send(new DeleteShiftCommand(shift.Id));
        }

        await using var query = store.QuerySession(tenant);
        var entries = (await query.Query<ActivityEntry>().Where(e => e.SubjectId == shift.Id).OrderBy(e => e.OccurredUtc).ToListAsync()).ToList();
        Assert.Equal(["WorkOrder.Created", "WorkOrder.Deactivated", "WorkOrder.Deleted"], entries.Select(e => e.Action));
        Assert.All(entries.Skip(1), e => Assert.Equal("Anna Admin", e.Actor.Name));
        Assert.Contains(entries[1].Changes, c => c.Field == nameof(Shift.IsActive) && c.Before == "true" && c.After == "false");
    }
}
