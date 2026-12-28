using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using CleaningSuite.Api;
using CleaningSuite.Application.Activity;
using CleaningSuite.Application.Employees;
using CleaningSuite.Application.Tenants;
using CleaningSuite.Domain.Activity;
using CleaningSuite.Domain.Tenants;
using CleaningSuite.Infrastructure.Activity;
using CleaningSuite.Infrastructure.Persistence;
using CleaningSuite.Tests.QualityCycle;
using Marten;
using Microsoft.AspNetCore.Authentication;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.AspNetCore.TestHost;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.DependencyInjection.Extensions;
using Moq;

namespace CleaningSuite.Tests.Activity;

public class ActivityLogAuthorizationTests
{
    [Theory]
    [InlineData("", 401)] [InlineData("employee", 403)] [InlineData("manager", 403)] [InlineData("partner", 403)] [InlineData("admin", 200)]
    public async Task Only_administrators_can_read_a_work_orders_history(string role, int expected)
    {
        var shiftId = Guid.NewGuid();
        var log = new Mock<IActivityLog>();
        log.Setup(x => x.ListForWorkOrderAsync(shiftId, It.IsAny<DateTime?>(), It.IsAny<DateTime?>(), It.IsAny<int>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync(new ActivityPage([new ActivityEntryDto(Guid.NewGuid(), DateTime.UtcNow, "Anna Admin", "admin", "WorkOrder.Edited", "Edited work order", null, null,
                [new ActivityChangeDto("Work order", "Changed", "Name", "Old", "New", null)])], null));
        using var factory = Factory(log.Object);
        using var client = factory.CreateClient();
        if (role.Length > 0) client.DefaultRequestHeaders.Add("X-Test-Role", role);

        var response = await client.GetAsync($"/api/v1/admin/shifts/{shiftId}/activity?visitStartUtc=2027-01-14T08:00:00Z&limit=20");

        Assert.Equal((HttpStatusCode)expected, response.StatusCode);
        if (role != "admin") { Assert.Empty(log.Invocations); return; }
        log.Verify(x => x.ListForWorkOrderAsync(shiftId, new DateTime(2027, 1, 14, 8, 0, 0, DateTimeKind.Utc), null, 20, It.IsAny<CancellationToken>()));
        var body = await response.Content.ReadFromJsonAsync<JsonElement>();
        var item = body.GetProperty("items")[0];
        Assert.Equal("Anna Admin", item.GetProperty("actorName").GetString());
        Assert.Equal("New", item.GetProperty("changes")[0].GetProperty("after").GetString());
    }

    [Fact]
    public async Task Managers_have_no_history_route()
    {
        using var factory = Factory(new Mock<IActivityLog>().Object);
        using var client = factory.CreateClient();
        client.DefaultRequestHeaders.Add("X-Test-Role", "manager");
        var response = await client.GetAsync($"/api/v1/manager/shifts/{Guid.NewGuid()}/activity");
        Assert.True(response.StatusCode is HttpStatusCode.NotFound or HttpStatusCode.MethodNotAllowed or HttpStatusCode.Forbidden,
            $"{response.StatusCode}: {await response.Content.ReadAsStringAsync()}");
    }

    private static WebApplicationFactory<Program> Factory(IActivityLog log)
    {
        var registry = new Mock<ITenantRegistry>();
        registry.Setup(x => x.GetBySlugAsync("tenant-a", It.IsAny<CancellationToken>())).ReturnsAsync(new TenantRegistration { Slug = "tenant-a", Status = TenantRegistration.StatusActive });
        return new WebApplicationFactory<Program>().WithWebHostBuilder(builder =>
        {
            builder.ConfigureAppConfiguration((_, config) => config.AddInMemoryCollection(new Dictionary<string, string?> { ["Auth:Keycloak:ServerUrl"] = "https://auth.test" }));
            builder.ConfigureTestServices(services =>
            {
                foreach (var descriptor in services.Where(x => x.ImplementationType == typeof(MartenSchemaInitializer) || x.ImplementationType == typeof(QualityCycleWorker)).ToList()) services.Remove(descriptor);
                services.RemoveAll<IEmployeeRepository>(); services.AddSingleton(new Mock<IEmployeeRepository>().Object);
                services.RemoveAll<ITenantRegistry>(); services.AddSingleton(registry.Object);
                services.RemoveAll<IActivityLog>(); services.AddSingleton(log);
                services.AddAuthentication(options => { options.DefaultAuthenticateScheme = "qc-test"; options.DefaultChallengeScheme = "qc-test"; options.DefaultForbidScheme = "qc-test"; })
                    .AddScheme<AuthenticationSchemeOptions, QualityCycleAuthorizationTests.TestAuthentication>("qc-test", _ => { });
            });
        });
    }
}

[Collection("Database integration")]
public class ActivityLogDatabaseTests
{
    [QualityCycleDatabaseFact]
    public async Task History_is_newest_first_paged_and_filtered_by_visit()
    {
        var connection = Environment.GetEnvironmentVariable("QC_TEST_CONNECTION_STRING")!;
        var services = new ServiceCollection(); services.AddLogging();
        services.AddTestMarten(connection, databaseSchemaName: "activity_read_" + Guid.NewGuid().ToString("N"));
        await using var provider = services.BuildServiceProvider();
        var store = provider.GetRequiredService<IDocumentStore>();
        await store.Storage.ApplyAllConfiguredChangesToDatabaseAsync();
        var tenant = "read-" + Guid.NewGuid().ToString("N");
        var shiftId = Guid.NewGuid();
        var visit = new DateTime(2027, 1, 14, 8, 0, 0, DateTimeKind.Utc);
        var start = new DateTime(2026, 12, 1, 9, 0, 0, DateTimeKind.Utc);
        ActivityEntry Entry(int minutes, string action, DateTime? entryVisit = null, DateTime? changeVisit = null, Guid? subject = null) => new()
        {
            SubjectId = subject ?? shiftId, OccurredUtc = start.AddMinutes(minutes), Action = action, Summary = action, VisitStartUtc = entryVisit,
            Changes = [new ActivityChange { Record = "Visit", Field = "Reason", After = action, VisitStartUtc = changeVisit }],
        };
        using (var db = store.LightweightSession(tenant))
        {
            db.Store(Entry(1, "first"), Entry(2, "second", entryVisit: visit), Entry(3, "third", changeVisit: visit), Entry(4, "fourth"),
                Entry(5, "other work order", subject: Guid.NewGuid()));
            await db.SaveChangesAsync();
        }
        using (var other = store.LightweightSession("read-other-" + Guid.NewGuid().ToString("N")))
        {
            other.Store(Entry(6, "other tenant"));
            await other.SaveChangesAsync();
        }
        var context = new Mock<ITenantContext>(); context.SetupGet(x => x.TenantId).Returns(tenant);
        using var session = new TenantSessionFactory(store, context.Object);
        var log = new ActivityLog(session);

        var first = await log.ListForWorkOrderAsync(shiftId, null, null, 2, default);
        Assert.Equal(["fourth", "third"], first.Items.Select(x => x.Action));
        Assert.Equal(start.AddMinutes(3), first.NextBeforeUtc);
        var second = await log.ListForWorkOrderAsync(shiftId, null, first.NextBeforeUtc, 2, default);
        Assert.Equal(["second", "first"], second.Items.Select(x => x.Action));
        Assert.Null(second.NextBeforeUtc);

        var forVisit = await log.ListForWorkOrderAsync(shiftId, visit, null, 50, default);
        Assert.Equal(["third", "second"], forVisit.Items.Select(x => x.Action));
        Assert.Equal(DateTimeKind.Utc, forVisit.Items[0].OccurredUtc.Kind);
        var forVisitPaged = await log.ListForWorkOrderAsync(shiftId, visit, null, 1, default);
        Assert.Equal(["third"], forVisitPaged.Items.Select(x => x.Action));
        Assert.Equal(["second"], (await log.ListForWorkOrderAsync(shiftId, visit, forVisitPaged.NextBeforeUtc, 1, default)).Items.Select(x => x.Action));
    }
}
