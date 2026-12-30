using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using CleaningSuite.Api;
using CleaningSuite.Application.Activity;
using CleaningSuite.Domain.Activity;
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

public class ActivityFeedAuthorizationTests
{
    [Theory]
    [InlineData("", 401)] [InlineData("employee", 403)] [InlineData("manager", 403)] [InlineData("partner", 403)] [InlineData("admin", 200)]
    public async Task Only_administrators_can_read_the_activity_log(string role, int expected)
    {
        var feed = new Mock<IActivityFeed>();
        var person = Guid.NewGuid();
        feed.Setup(x => x.ListAsync(It.IsAny<ActivityFeedQuery>(), It.IsAny<CancellationToken>())).ReturnsAsync(new ActivityFeedPage(
            [new ActivityFeedItem(Guid.NewGuid(), DateTime.UtcNow, "Anna Admin", "admin", person, null, "Invoice", Guid.NewGuid(), "Invoice.Void", "Voided invoice", null, null, null, [])],
            "123:1", new Dictionary<Guid, ActivitySessionDto>()));
        using var factory = Factory(feed.Object);
        using var client = factory.CreateClient();
        if (role.Length > 0) client.DefaultRequestHeaders.Add("X-Test-Role", role);

        var response = await client.GetAsync($"/api/v1/admin/activity?employeeId={person}&role=admin&area=Invoice&fromUtc=2027-01-14T00:00:00Z&toUtc=2027-01-15T00:00:00Z&q=void&cursor=5:0&limit=20");

        Assert.Equal((HttpStatusCode)expected, response.StatusCode);
        if (role != "admin") { Assert.Empty(feed.Invocations); return; }
        feed.Verify(x => x.ListAsync(new ActivityFeedQuery(person, "admin", "Invoice", null, new DateTime(2027, 1, 14, 0, 0, 0, DateTimeKind.Utc),
            new DateTime(2027, 1, 15, 0, 0, 0, DateTimeKind.Utc), "void", "5:0", 20), It.IsAny<CancellationToken>()));
        var body = await response.Content.ReadFromJsonAsync<JsonElement>();
        Assert.Equal("Voided invoice", body.GetProperty("items")[0].GetProperty("summary").GetString());
        Assert.Equal("123:1", body.GetProperty("next").GetString());
    }

    [Fact]
    public async Task A_broken_page_cursor_is_a_bad_request()
    {
        var feed = new Mock<IActivityFeed>();
        feed.Setup(x => x.ListAsync(It.IsAny<ActivityFeedQuery>(), It.IsAny<CancellationToken>())).ThrowsAsync(new ArgumentException("The page cursor is not valid.", "cursor"));
        using var factory = Factory(feed.Object);
        using var client = factory.CreateClient();
        client.DefaultRequestHeaders.Add("X-Test-Role", "admin");
        Assert.Equal(HttpStatusCode.BadRequest, (await client.GetAsync("/api/v1/admin/activity?cursor=nope")).StatusCode);
    }

    private static WebApplicationFactory<Program> Factory(IActivityFeed feed)
    {
        var registry = new Mock<CleaningSuite.Application.Tenants.ITenantRegistry>();
        registry.Setup(x => x.GetBySlugAsync("tenant-a", It.IsAny<CancellationToken>())).ReturnsAsync(new CleaningSuite.Domain.Tenants.TenantRegistration { Slug = "tenant-a", Status = CleaningSuite.Domain.Tenants.TenantRegistration.StatusActive });
        return new WebApplicationFactory<Program>().WithWebHostBuilder(builder =>
        {
            builder.ConfigureAppConfiguration((_, config) => config.AddInMemoryCollection(new Dictionary<string, string?> { ["Auth:Keycloak:ServerUrl"] = "https://auth.test" }));
            builder.ConfigureTestServices(services =>
            {
                foreach (var descriptor in services.Where(x => x.ImplementationType == typeof(MartenSchemaInitializer) || x.ImplementationType == typeof(QualityCycleWorker)).ToList()) services.Remove(descriptor);
                services.RemoveAll<CleaningSuite.Application.Employees.IEmployeeRepository>(); services.AddSingleton(new Mock<CleaningSuite.Application.Employees.IEmployeeRepository>().Object);
                services.RemoveAll<CleaningSuite.Application.Tenants.ITenantRegistry>(); services.AddSingleton(registry.Object);
                services.RemoveAll<IActivityFeed>(); services.AddSingleton(feed);
                services.AddAuthentication(options => { options.DefaultAuthenticateScheme = "qc-test"; options.DefaultChallengeScheme = "qc-test"; options.DefaultForbidScheme = "qc-test"; })
                    .AddScheme<AuthenticationSchemeOptions, QualityCycleAuthorizationTests.TestAuthentication>("qc-test", _ => { });
            });
        });
    }
}

[Collection("Database integration")]
public class ActivityFeedDatabaseTests
{
    private static readonly DateTime T0 = new(2027, 1, 14, 8, 0, 0, DateTimeKind.Utc);
    private static readonly Guid Anna = Guid.NewGuid(), Ben = Guid.NewGuid(), AnnaSession = Guid.NewGuid();

    [QualityCycleDatabaseFact]
    public async Task Everything_is_listed_newest_first_with_the_sign_ins_it_belongs_to()
    {
        await using var f = await Fixture.Seeded();
        var page = await f.Feed.ListAsync(new ActivityFeedQuery(Limit: 100), CancellationToken.None);

        Assert.Equal(["Voided invoice", "Edited employee", "Started visit", "Signed in", "Signed in"], page.Items.Select(x => x.Summary));
        Assert.True(page.Items.Zip(page.Items.Skip(1)).All(p => p.First.OccurredUtc >= p.Second.OccurredUtc));
        Assert.Null(page.Next);
        var session = Assert.Single(page.Sessions);
        Assert.Equal(AnnaSession, session.Key);
        Assert.Equal("Chrome on Windows", session.Value.Device);
        Assert.Equal(T0.AddHours(2), session.Value.LastActiveUtc);
        var edited = page.Items.Single(x => x.Summary == "Edited employee");
        Assert.Equal("Anna Admin", edited.ActorName);
        Assert.Equal(Anna, edited.ActorEmployeeId);
        Assert.Equal(AnnaSession, edited.SessionId);
        Assert.Equal("Employee", edited.Area);
        Assert.Equal(DateTimeKind.Utc, edited.OccurredUtc.Kind);
    }

    [QualityCycleDatabaseFact]
    public async Task Each_filter_narrows_the_list()
    {
        await using var f = await Fixture.Seeded();
        async Task<string[]> Summaries(ActivityFeedQuery q) => (await f.Feed.ListAsync(q, CancellationToken.None)).Items.Select(x => x.Summary).ToArray();

        Assert.Equal(["Voided invoice", "Edited employee", "Signed in"], await Summaries(new(EmployeeId: Anna)));
        Assert.Equal(["Started visit", "Signed in"], await Summaries(new(EmployeeId: Ben)));
        Assert.Equal(["Started visit", "Signed in"], await Summaries(new(Role: "employee")));
        Assert.Equal(["Signed in", "Signed in"], await Summaries(new(Area: ActivityEntry.SubjectSession)));
        Assert.Equal(["Voided invoice", "Edited employee", "Signed in"], await Summaries(new(SessionId: AnnaSession)));
        Assert.Equal(["Edited employee", "Started visit"], await Summaries(new(FromUtc: T0.AddMinutes(10), ToUtc: T0.AddMinutes(90))));
        Assert.Equal(["Voided invoice"], await Summaries(new(Search: "VOID")));
        Assert.Equal(["Started visit", "Signed in"], await Summaries(new(Search: "ben")));
    }

    [QualityCycleDatabaseFact]
    public async Task Paging_through_entries_saved_at_the_same_moment_shows_each_once()
    {
        await using var f = await Fixture.Create();
        var same = T0.AddMinutes(30);
        var entries = Enumerable.Range(0, 7).Select(i => Entry($"Change {i}", i < 5 ? same : T0.AddMinutes(i), Anna, "admin", "WorkOrder")).ToList();
        await f.Save(entries.ToArray());

        var seen = new List<Guid>();
        string? cursor = null;
        var pages = 0;
        do
        {
            var page = await f.Feed.ListAsync(new ActivityFeedQuery(Cursor: cursor, Limit: 2), CancellationToken.None);
            seen.AddRange(page.Items.Select(x => x.Id));
            cursor = page.Next;
            Assert.True(++pages < 10);
        } while (cursor is not null);

        Assert.Equal(7, seen.Count);
        Assert.Equal(entries.Select(x => x.Id).OrderBy(x => x), seen.OrderBy(x => x));
    }

    [QualityCycleDatabaseFact]
    public async Task Another_workspace_sees_none_of_it()
    {
        await using var f = await Fixture.Seeded();
        await using var other = f.Store.LightweightSession("other-" + Guid.NewGuid().ToString("N"));
        var tenant = new Mock<ITenantSession>();
        tenant.SetupGet(x => x.Session).Returns(other);
        Assert.Empty((await new ActivityFeed(tenant.Object).ListAsync(new ActivityFeedQuery(), CancellationToken.None)).Items);
    }

    [Theory]
    [InlineData("x")] [InlineData("1:2:3")] [InlineData("-1:0")] [InlineData("10:-1")] [InlineData("10:99999")]
    public async Task A_broken_cursor_is_refused(string cursor)
    {
        var tenant = new Mock<ITenantSession>(MockBehavior.Strict);
        var ex = await Assert.ThrowsAsync<ArgumentException>(() => new ActivityFeed(tenant.Object).ListAsync(new ActivityFeedQuery(Cursor: cursor), CancellationToken.None));
        Assert.Equal("cursor", ex.ParamName);
    }

    private static ActivityEntry Entry(string summary, DateTime at, Guid person, string role, string area, Guid? session = null, string name = "Anna Admin") => new()
    {
        SubjectType = area, SubjectId = Guid.NewGuid(), OccurredUtc = at, Summary = summary, Action = area + ".X",
        Actor = new ActivityActorSnapshot { EmployeeId = person, Name = name, Role = role, SessionId = session },
    };

    private sealed class Fixture : IAsyncDisposable
    {
        public required ServiceProvider Provider;
        public required IDocumentStore Store;
        public required IDocumentSession Session;
        public required ActivityFeed Feed;
        public string Tenant = "activity-" + Guid.NewGuid().ToString("N");

        public static async Task<Fixture> Create()
        {
            var services = new ServiceCollection();
            services.AddLogging();
            services.AddTestMarten(Environment.GetEnvironmentVariable("QC_TEST_CONNECTION_STRING")!, databaseSchemaName: "activity_" + Guid.NewGuid().ToString("N"));
            var provider = services.BuildServiceProvider();
            var store = provider.GetRequiredService<IDocumentStore>();
            await store.Storage.ApplyAllConfiguredChangesToDatabaseAsync();
            var tenantId = "activity-" + Guid.NewGuid().ToString("N");
            var session = store.LightweightSession(tenantId);
            var tenant = new Mock<ITenantSession>();
            tenant.SetupGet(x => x.Session).Returns(session);
            return new Fixture { Provider = provider, Store = store, Session = session, Feed = new ActivityFeed(tenant.Object), Tenant = tenantId };
        }

        public static async Task<Fixture> Seeded()
        {
            var f = await Create();
            await f.Save(
                Entry("Signed in", T0, Anna, "admin", ActivityEntry.SubjectSession, AnnaSession),
                Entry("Signed in", T0.AddMinutes(5), Ben, "employee", ActivityEntry.SubjectSession, name: "Ben Worker"),
                Entry("Started visit", T0.AddMinutes(20), Ben, "employee", "WorkOrder", name: "Ben Worker"),
                Entry("Edited employee", T0.AddMinutes(60), Anna, "admin", "Employee", AnnaSession),
                Entry("Voided invoice", T0.AddMinutes(120), Anna, "admin", "Invoice", AnnaSession));
            await using var write = f.Store.LightweightSession(f.Tenant);
            write.Insert(new ActivitySession { Id = AnnaSession, SignedInUtc = T0, LastActiveUtc = T0.AddHours(2), Device = "Chrome on Windows" });
            await write.SaveChangesAsync();
            return f;
        }

        public async Task Save(params ActivityEntry[] entries)
        {
            await using var write = Store.LightweightSession(Tenant);
            write.Insert(entries);
            await write.SaveChangesAsync();
        }

        public async ValueTask DisposeAsync() { await Session.DisposeAsync(); await Provider.DisposeAsync(); }
    }
}
