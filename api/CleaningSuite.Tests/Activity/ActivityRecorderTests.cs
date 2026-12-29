using System.Reflection;
using CleaningSuite.Api;
using CleaningSuite.Api.Activity;
using CleaningSuite.Application.Activity;
using CleaningSuite.Domain.Activity;
using CleaningSuite.Domain.Shifts;
using CleaningSuite.Infrastructure.Activity;
using CleaningSuite.Infrastructure.Persistence;
using CleaningSuite.Tests.QualityCycle;
using Marten;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.Mvc.Controllers;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging.Abstractions;
using Moq;

namespace CleaningSuite.Tests.Activity;

public class ActivityRecorderMiddlewareTests
{
    private static readonly ActivityActorSnapshot Anna = new() { EmployeeId = Guid.NewGuid(), Name = "Anna Admin", Role = "admin" };

    [Fact]
    public async Task A_successful_change_is_logged_with_who_what_and_the_record_it_touched()
    {
        var recorder = new Recorder();
        var invoice = Guid.NewGuid();
        var context = Call("POST", $"/api/v1/admin/invoices/{invoice}/void", new ActivityAttribute("Invoice", "Voided invoice"), "Void", ("id", invoice));

        using (ActivityScope.BeginActor(Anna)) await Run(recorder, context, 200);

        var (tenant, entry) = Assert.Single(recorder.Saved);
        Assert.Equal("tenant-a", tenant);
        Assert.Equal("Invoice", entry.SubjectType);
        Assert.Equal(invoice, entry.SubjectId);
        Assert.Equal("Invoice.Void", entry.Action);
        Assert.Equal("Voided invoice", entry.Summary);
        Assert.Equal($"POST /api/v1/admin/invoices/{invoice}/void", entry.Request);
        Assert.Equal("Anna Admin", entry.Actor.Name);
        Assert.Equal(Anna.EmployeeId, entry.Actor.EmployeeId);
        Assert.Equal("admin", entry.Actor.Role);
        Assert.True(entry.OccurredUtc > DateTime.UtcNow.AddMinutes(-1));
        Assert.Empty(entry.Changes);
    }

    [Fact]
    public async Task The_record_is_found_from_named_route_ids_before_any_other_id()
    {
        var recorder = new Recorder();
        var branch = Guid.NewGuid();
        var context = Call("PUT", $"/api/v1/admin/companies/branches/{branch}", new ActivityAttribute("Branch", "Edited branch"), "UpdateBranch", ("slug", "x"), ("branchId", branch));
        await Run(recorder, context, 204);
        Assert.Equal(branch, Assert.Single(recorder.Saved).Entry.SubjectId);
    }

    [Theory]
    [InlineData(400)] [InlineData(401)] [InlineData(403)] [InlineData(404)] [InlineData(409)] [InlineData(500)]
    public async Task A_refused_or_failed_change_is_not_logged(int status)
    {
        var recorder = new Recorder();
        await Run(recorder, Call("POST", "/api/v1/admin/services", new ActivityAttribute("Service", "Added service"), "Create"), status);
        Assert.Empty(recorder.Saved);
    }

    [Fact]
    public async Task A_change_that_throws_is_not_logged()
    {
        var recorder = new Recorder();
        var middleware = new ActivityRecorderMiddleware(_ => throw new InvalidOperationException("boom"), NullLogger<ActivityRecorderMiddleware>.Instance);
        await Assert.ThrowsAsync<InvalidOperationException>(() => middleware.InvokeAsync(Call("POST", "/x", new ActivityAttribute("Service", "Added service"), "Create"), recorder));
        Assert.Empty(recorder.Saved);
    }

    [Fact]
    public async Task Reads_previews_and_unnamed_calls_are_not_logged()
    {
        var recorder = new Recorder();
        await Run(recorder, Call("GET", "/api/v1/admin/services", new ActivityAttribute("Service", "x"), "List"), 200);
        await Run(recorder, Call("POST", "/api/v1/admin/invoices/manual-preview", new NoActivityAttribute(), "PreviewManual"), 200);
        await Run(recorder, Call("POST", "/api/v1/admin/x", null, "X"), 200);
        Assert.Empty(recorder.Saved);
    }

    [Theory]
    [InlineData(null)] [InlineData("")] [InlineData(TenantIds.Registry)]
    public async Task Calls_outside_a_tenant_are_not_logged(string? tenant)
    {
        var recorder = new Recorder();
        var context = Call("POST", "/api/v1/admin/services", new ActivityAttribute("Service", "Added service"), "Create");
        context.Items["TenantId"] = tenant;
        await Run(recorder, context, 200);
        Assert.Empty(recorder.Saved);
    }

    [Fact]
    public async Task A_call_that_already_logged_work_order_changes_is_not_logged_twice()
    {
        var recorder = new Recorder();
        var context = Call("PUT", "/api/v1/admin/shifts/x", new ActivityAttribute("WorkOrder", "Edited work order"), "Update");
        var middleware = new ActivityRecorderMiddleware(async c => { await Task.Yield(); ActivityScope.NoteLogged(); c.Response.StatusCode = 200; }, NullLogger<ActivityRecorderMiddleware>.Instance);
        await middleware.InvokeAsync(context, recorder);
        Assert.Empty(recorder.Saved);
    }

    [Fact]
    public async Task A_log_that_cannot_be_saved_does_not_fail_the_change()
    {
        var recorder = new Mock<IActivityRecorder>();
        recorder.Setup(x => x.RecordAsync(It.IsAny<string>(), It.IsAny<ActivityEntry>(), It.IsAny<CancellationToken>())).ThrowsAsync(new InvalidOperationException("db down"));
        var context = Call("POST", "/api/v1/admin/services", new ActivityAttribute("Service", "Added service"), "Create");
        var middleware = new ActivityRecorderMiddleware(c => { c.Response.StatusCode = 201; return Task.CompletedTask; }, NullLogger<ActivityRecorderMiddleware>.Instance);
        await middleware.InvokeAsync(context, recorder.Object);
        Assert.Equal(201, context.Response.StatusCode);
        recorder.Verify(x => x.RecordAsync("tenant-a", It.IsAny<ActivityEntry>(), It.IsAny<CancellationToken>()), Times.Once);
    }

    private static Task Run(IActivityRecorder recorder, HttpContext context, int status) =>
        new ActivityRecorderMiddleware(c => { c.Response.StatusCode = status; return Task.CompletedTask; }, NullLogger<ActivityRecorderMiddleware>.Instance).InvokeAsync(context, recorder);

    private static DefaultHttpContext Call(string method, string path, Attribute? activity, string action, params (string Key, object Value)[] route)
    {
        var context = new DefaultHttpContext();
        context.Request.Method = method;
        context.Request.Path = path;
        context.Items["TenantId"] = "tenant-a";
        foreach (var (key, value) in route) context.Request.RouteValues[key] = value.ToString();
        var metadata = new List<object> { new ControllerActionDescriptor { ActionName = action } };
        if (activity is not null) metadata.Add(activity);
        context.SetEndpoint(new Endpoint(null, new EndpointMetadataCollection(metadata), action));
        return context;
    }

    private sealed class Recorder : IActivityRecorder
    {
        public List<(string Tenant, ActivityEntry Entry)> Saved { get; } = new();
        public Task RecordAsync(string tenantId, ActivityEntry entry, CancellationToken ct) { Saved.Add((tenantId, entry)); return Task.CompletedTask; }
    }
}

public class ActivityRecorderPipelineTests
{
    [Theory]
    [InlineData("admin", 204, true)] [InlineData("employee", 403, false)] [InlineData("", 401, false)]
    public async Task A_real_change_call_is_logged_only_when_it_succeeds(string role, int expected, bool logged)
    {
        var recorder = new Mock<IActivityRecorder>();
        var mediator = new Mock<MediatR.IMediator>();
        using var factory = Factory(recorder.Object, mediator.Object);
        using var client = factory.CreateClient();
        if (role.Length > 0) client.DefaultRequestHeaders.Add("X-Test-Role", role);
        var service = Guid.NewGuid();

        var response = await client.PostAsync($"/api/v1/admin/services/{service}/deactivate", null);

        Assert.Equal((System.Net.HttpStatusCode)expected, response.StatusCode);
        if (!logged) { Assert.Empty(recorder.Invocations); return; }
        recorder.Verify(x => x.RecordAsync("tenant-a", It.Is<ActivityEntry>(e =>
            e.SubjectType == "Service" && e.SubjectId == service && e.Action == "Service.Deactivate" && e.Summary == "Deactivated service"
            && e.Actor.Role == "admin" && e.Request == $"POST /api/v1/admin/services/{service}/deactivate"), It.IsAny<CancellationToken>()), Times.Once);
    }

    private static Microsoft.AspNetCore.Mvc.Testing.WebApplicationFactory<Program> Factory(IActivityRecorder recorder, MediatR.IMediator mediator)
    {
        var registry = new Mock<CleaningSuite.Application.Tenants.ITenantRegistry>();
        registry.Setup(x => x.GetBySlugAsync("tenant-a", It.IsAny<CancellationToken>())).ReturnsAsync(new CleaningSuite.Domain.Tenants.TenantRegistration { Slug = "tenant-a", Status = CleaningSuite.Domain.Tenants.TenantRegistration.StatusActive });
        return new Microsoft.AspNetCore.Mvc.Testing.WebApplicationFactory<Program>().WithWebHostBuilder(builder =>
        {
            builder.ConfigureAppConfiguration((_, config) => Microsoft.Extensions.Configuration.MemoryConfigurationBuilderExtensions.AddInMemoryCollection(config, new Dictionary<string, string?> { ["Auth:Keycloak:ServerUrl"] = "https://auth.test" }));
            Microsoft.AspNetCore.TestHost.WebHostBuilderExtensions.ConfigureTestServices(builder, services =>
            {
                foreach (var descriptor in services.Where(x => x.ImplementationType == typeof(MartenSchemaInitializer) || x.ImplementationType == typeof(QualityCycleWorker)).ToList()) services.Remove(descriptor);
                Microsoft.Extensions.DependencyInjection.Extensions.ServiceCollectionDescriptorExtensions.RemoveAll<CleaningSuite.Application.Employees.IEmployeeRepository>(services);
                services.AddSingleton(new Mock<CleaningSuite.Application.Employees.IEmployeeRepository>().Object);
                Microsoft.Extensions.DependencyInjection.Extensions.ServiceCollectionDescriptorExtensions.RemoveAll<CleaningSuite.Application.Tenants.ITenantRegistry>(services);
                services.AddSingleton(registry.Object);
                Microsoft.Extensions.DependencyInjection.Extensions.ServiceCollectionDescriptorExtensions.RemoveAll<IActivityRecorder>(services);
                services.AddSingleton(recorder);
                Microsoft.Extensions.DependencyInjection.Extensions.ServiceCollectionDescriptorExtensions.RemoveAll<MediatR.IMediator>(services);
                services.AddSingleton(mediator);
                services.AddAuthentication(options => { options.DefaultAuthenticateScheme = "qc-test"; options.DefaultChallengeScheme = "qc-test"; options.DefaultForbidScheme = "qc-test"; })
                    .AddScheme<Microsoft.AspNetCore.Authentication.AuthenticationSchemeOptions, QualityCycleAuthorizationTests.TestAuthentication>("qc-test", _ => { });
            });
        });
    }
}

public class ActivityEndpointCoverageTests
{
    /// <summary>A new change endpoint must say what it does for the activity log, or say that it changes nothing.</summary>
    [Fact]
    public void Every_change_endpoint_is_named_for_the_activity_log()
    {
        var missing = new List<string>();
        var count = 0;
        foreach (var controller in typeof(CleaningSuite.Api.Auth.ActivityActorMiddleware).Assembly.GetTypes().Where(t => typeof(ControllerBase).IsAssignableFrom(t) && !t.IsAbstract))
        foreach (var method in controller.GetMethods(BindingFlags.Public | BindingFlags.Instance | BindingFlags.DeclaredOnly))
        {
            if (!method.GetCustomAttributes().Any(a => a is HttpPostAttribute or HttpPutAttribute or HttpPatchAttribute or HttpDeleteAttribute)) continue;
            count++;
            var named = method.GetCustomAttribute<ActivityAttribute>() is { } a && a.Area.Length > 0 && a.Summary.Length > 0;
            var skipped = method.GetCustomAttribute<NoActivityAttribute>() is not null;
            if (named == skipped) missing.Add($"{controller.Name}.{method.Name}");
        }
        Assert.True(count > 150, $"Found only {count} change endpoints");
        Assert.True(missing.Count == 0, "Add [Activity(area, summary)] or [NoActivity] to: " + string.Join(", ", missing));
    }

    [Theory]
    [InlineData("InvoicesAdminController", "PreviewManual")] [InlineData("InvoicesAdminController", "PreviewShifts")]
    [InlineData("QualityCycleAdminController", "ReportPdf")] [InlineData("PublicBookingsController", "Lookup")]
    public void Previews_and_lookups_are_not_logged_as_changes(string controller, string method)
    {
        var type = typeof(CleaningSuite.Api.Auth.ActivityActorMiddleware).Assembly.GetTypes().Single(t => t.Name == controller);
        Assert.NotNull(type.GetMethods().Single(m => m.Name == method).GetCustomAttribute<NoActivityAttribute>());
    }
}

[Collection("Database integration")]
public class ActivityRecorderDatabaseTests
{
    [QualityCycleDatabaseFact]
    public async Task A_recorded_entry_is_saved_in_its_own_tenant_only()
    {
        await using var f = await Fixture.Create();
        var entry = new ActivityEntry { SubjectType = "Invoice", SubjectId = Guid.NewGuid(), OccurredUtc = DateTime.UtcNow, Action = "Invoice.Void", Summary = "Voided invoice", Request = "POST /x" };
        await new ActivityRecorder(f.Store).RecordAsync(f.Tenant, entry, CancellationToken.None);

        await using (var mine = f.Store.QuerySession(f.Tenant))
            Assert.Equal("Voided invoice", Assert.Single(await mine.Query<ActivityEntry>().ToListAsync()).Summary);
        await using (var other = f.Store.QuerySession("other-" + Guid.NewGuid().ToString("N")))
            Assert.Empty(await other.Query<ActivityEntry>().ToListAsync());
    }

    [QualityCycleDatabaseFact]
    public async Task Saving_work_order_changes_marks_the_call_as_logged()
    {
        await using var f = await Fixture.Create();
        var trail = ActivityScope.BeginTrail();
        await using (var session = f.Store.LightweightSession(f.Tenant))
        {
            session.Store(new Shift { Name = "Office weekly", IsActive = true });
            await session.SaveChangesAsync();
        }
        Assert.Equal(1, trail.Logged);
    }

    [QualityCycleDatabaseFact]
    public async Task A_work_order_call_that_changed_nothing_stays_out_of_the_work_order_history()
    {
        await using var f = await Fixture.Create();
        var shift = Guid.NewGuid();
        await new ActivityRecorder(f.Store).RecordAsync(f.Tenant, new ActivityEntry { SubjectType = ActivityEntry.SubjectWorkOrder, SubjectId = shift, OccurredUtc = DateTime.UtcNow, Action = "WorkOrder.Update", Summary = "Edited work order", Request = "PUT /x" }, CancellationToken.None);
        var tenant = new Mock<ITenantSession>();
        await using var session = f.Store.LightweightSession(f.Tenant);
        tenant.SetupGet(x => x.Session).Returns(session);
        var page = await new ActivityLog(tenant.Object).ListForWorkOrderAsync(shift, null, null, 20, CancellationToken.None);
        Assert.Empty(page.Items);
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

        public async ValueTask DisposeAsync() => await Provider.DisposeAsync();
    }
}
