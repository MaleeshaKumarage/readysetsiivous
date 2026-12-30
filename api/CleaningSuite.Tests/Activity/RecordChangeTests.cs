using CleaningSuite.Api.Activity;
using CleaningSuite.Application.Activity;
using CleaningSuite.Domain.Activity;
using CleaningSuite.Domain.Companies;
using CleaningSuite.Domain.Employees;
using CleaningSuite.Domain.Invoicing;
using CleaningSuite.Domain.Shifts;
using CleaningSuite.Tests.QualityCycle;
using Marten;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc.Controllers;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging.Abstractions;
using Moq;

namespace CleaningSuite.Tests.Activity;

public class RecordChangeMiddlewareTests
{
    private static readonly ActivityChange Renamed = new() { Record = "Employee", RecordId = Guid.NewGuid(), Kind = ActivityChange.KindChanged, Field = "FirstName", Before = "Ana", After = "Anna" };

    [Fact]
    public async Task The_fields_a_call_changed_go_into_its_entry()
    {
        var saved = await Run(logWorkOrder: false, Renamed);
        var change = Assert.Single(Assert.Single(saved).Changes);
        Assert.Equal(("FirstName", "Ana", "Anna"), (change.Field, change.Before, change.After));
    }

    [Fact]
    public async Task A_call_that_logged_work_order_changes_and_changed_other_records_keeps_its_own_entry_for_those()
    {
        var saved = await Run(logWorkOrder: true, Renamed);
        Assert.Single(Assert.Single(saved).Changes);
    }

    private static async Task<List<ActivityEntry>> Run(bool logWorkOrder, params ActivityChange[] changes)
    {
        var saved = new List<ActivityEntry>();
        var recorder = new Mock<IActivityRecorder>();
        recorder.Setup(x => x.RecordAsync(It.IsAny<string>(), It.IsAny<ActivityEntry>(), It.IsAny<CancellationToken>()))
            .Callback<string, ActivityEntry, CancellationToken>((_, e, _) => saved.Add(e)).Returns(Task.CompletedTask);
        var context = new DefaultHttpContext();
        context.Request.Method = "PUT";
        context.Request.Path = "/api/v1/admin/employees/x";
        context.Items["TenantId"] = "tenant-a";
        context.SetEndpoint(new Endpoint(null, new EndpointMetadataCollection(new ControllerActionDescriptor { ActionName = "Update" }, new ActivityAttribute("Employee", "Edited employee")), "x"));
        var middleware = new ActivityRecorderMiddleware(async c =>
        {
            await Task.Yield();
            if (logWorkOrder) ActivityScope.NoteLogged();
            ActivityScope.NoteChanges(changes);
            c.Response.StatusCode = 200;
        }, NullLogger<ActivityRecorderMiddleware>.Instance);
        await middleware.InvokeAsync(context, recorder.Object);
        return saved;
    }
}

[Collection("Database integration")]
public class RecordChangeDatabaseTests
{
    [QualityCycleDatabaseFact]
    public async Task Editing_an_employee_notes_only_the_fields_that_changed_with_before_and_after()
    {
        await using var f = await Fixture.Create();
        var employee = new Employee { FirstName = "Ana", LastName = "Virtanen", Email = "ana@example.fi", Role = Employee.RoleEmployee, IsActive = true, PayRate = 15m };
        await f.Save(s => s.Store(employee));

        var trail = ActivityScope.BeginTrail();
        await f.Save(async s =>
        {
            var loaded = (await s.LoadAsync<Employee>(employee.Id))!;
            loaded.FirstName = "Anna";
            loaded.PayRate = 16.5m;
            loaded.UpdatedUtc = DateTime.UtcNow.AddMinutes(1);
            s.Store(loaded);
        });

        Assert.Equal(["FirstName: Ana → Anna", "PayRate: 15.0 → 16.5"], trail.Changes.Select(c => $"{c.Field}: {c.Before} → {c.After}").Order().ToArray());
        Assert.All(trail.Changes, c => { Assert.Equal("Employee", c.Record); Assert.Equal(employee.Id, c.RecordId); Assert.Equal(ActivityChange.KindChanged, c.Kind); });
        Assert.Equal(0, trail.Logged);
        await using var query = f.Store.QuerySession(f.Tenant);
        Assert.Empty(await query.Query<ActivityEntry>().ToListAsync());
    }

    [QualityCycleDatabaseFact]
    public async Task Adding_a_customer_and_removing_a_branch_note_their_values()
    {
        await using var f = await Fixture.Create();
        var branch = new Branch { Name = "Old office" };
        await f.Save(s => s.Store(branch));

        var trail = ActivityScope.BeginTrail();
        await f.Save(s => { s.Store(new Company { Name = "Kauppa Oy", IsActive = true }); s.Delete(branch); });

        Assert.Contains(trail.Changes, c => c.Record == "Customer" && c.Kind == ActivityChange.KindAdded && c.Field == "Name" && c.After == "Kauppa Oy");
        Assert.Contains(trail.Changes, c => c.Record == "Branch" && c.Kind == ActivityChange.KindRemoved && c.Field == "Name" && c.Before == "Old office");
    }

    [QualityCycleDatabaseFact]
    public async Task Marking_an_invoice_paid_notes_its_status()
    {
        await using var f = await Fixture.Create();
        var invoice = new Invoice { InvoiceNumber = "2027-0001", Status = Invoice.StatusIssued };
        await f.Save(s => s.Store(invoice));
        var trail = ActivityScope.BeginTrail();
        await f.Save(async s =>
        {
            var loaded = (await s.LoadAsync<Invoice>(invoice.Id))!;
            loaded.Status = Invoice.StatusPaid;
            s.Store(loaded);
        });
        var status = Assert.Single(trail.Changes, c => c.Field == "Status");
        Assert.Equal("Invoice", status.Record);
        Assert.Equal(("Issued", "Paid"), (status.Before, status.After));
    }

    [QualityCycleDatabaseFact]
    public async Task Saves_outside_an_API_call_and_work_orders_are_not_noted_here()
    {
        await using var f = await Fixture.Create();
        await f.Save(s => s.Store(new Employee { FirstName = "Ana", Email = "ana@example.fi", Role = Employee.RoleEmployee }));
        var trail = ActivityScope.BeginTrail();
        await f.Save(s => s.Store(new Shift { Name = "Office weekly", IsActive = true }));
        Assert.Empty(trail.Changes);
        Assert.Equal(1, trail.Logged);
    }

    private sealed class Fixture : IAsyncDisposable
    {
        public required ServiceProvider Provider;
        public required IDocumentStore Store;
        public string Tenant = "activity-" + Guid.NewGuid().ToString("N");

        public static async Task<Fixture> Create()
        {
            var services = new ServiceCollection();
            services.AddLogging();
            services.AddTestMarten(Environment.GetEnvironmentVariable("QC_TEST_CONNECTION_STRING")!, databaseSchemaName: "activity_" + Guid.NewGuid().ToString("N"));
            var provider = services.BuildServiceProvider();
            var store = provider.GetRequiredService<IDocumentStore>();
            await store.Storage.ApplyAllConfiguredChangesToDatabaseAsync();
            return new Fixture { Provider = provider, Store = store };
        }

        public Task Save(Action<IDocumentSession> change) => Save(s => { change(s); return Task.CompletedTask; });

        public async Task Save(Func<IDocumentSession, Task> change)
        {
            await using var session = Store.LightweightSession(Tenant);
            await change(session);
            await session.SaveChangesAsync();
        }

        public async ValueTask DisposeAsync() => await Provider.DisposeAsync();
    }
}
