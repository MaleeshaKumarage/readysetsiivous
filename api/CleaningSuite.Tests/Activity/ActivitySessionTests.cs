using System.Security.Claims;
using System.Text.Encodings.Web;
using CleaningSuite.Api;
using CleaningSuite.Api.Activity;
using CleaningSuite.Api.Auth;
using CleaningSuite.Application.Activity;
using CleaningSuite.Domain.Activity;
using CleaningSuite.Domain.Shifts;
using CleaningSuite.Infrastructure.Activity;
using CleaningSuite.Infrastructure.Persistence;
using CleaningSuite.Tests.QualityCycle;
using Marten;
using Microsoft.AspNetCore.Authentication;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.AspNetCore.TestHost;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.DependencyInjection.Extensions;
using Microsoft.Extensions.Logging;
using Microsoft.Extensions.Logging.Abstractions;
using Microsoft.Extensions.Options;
using Moq;

namespace CleaningSuite.Tests.Activity;

public class DeviceLabelTests
{
    [Theory]
    [InlineData("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36", "Chrome on Windows")]
    [InlineData("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 Edg/131.0.0.0", "Edge on Windows")]
    [InlineData("Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1", "Safari on iPhone")]
    [InlineData("Mozilla/5.0 (Linux; Android 14; SM-S928B) AppleWebKit/537.36 (KHTML, like Gecko) SamsungBrowser/26.0 Chrome/122.0.0.0 Mobile Safari/537.36", "Samsung Internet on Android")]
    [InlineData("Mozilla/5.0 (Macintosh; Intel Mac OS X 14.7; rv:133.0) Gecko/20100101 Firefox/133.0", "Firefox on Mac")]
    [InlineData("curl/8.5.0", "Unknown device")]
    [InlineData("", "Unknown device")]
    [InlineData(null, "Unknown device")]
    public void A_user_agent_becomes_a_short_label(string? userAgent, string expected) => Assert.Equal(expected, DeviceLabel.From(userAgent));
}

public class ActivitySessionIdTests
{
    [Fact]
    public void The_same_sign_in_gets_the_same_id_and_another_sign_in_another_id()
    {
        var first = ActivitySessionMiddleware.SessionIdFor(User(sid: "s-1"));
        Assert.NotNull(first);
        Assert.Equal(first, ActivitySessionMiddleware.SessionIdFor(User(sid: "s-1", authTime: "1798500000")));
        Assert.NotEqual(first, ActivitySessionMiddleware.SessionIdFor(User(sid: "s-2")));
        Assert.NotEqual(first, ActivitySessionMiddleware.SessionIdFor(User(sid: "s-1", sub: "someone-else")));
    }

    [Fact]
    public void Without_a_session_id_the_sign_in_time_identifies_the_sign_in()
    {
        var id = ActivitySessionMiddleware.SessionIdFor(User(authTime: "1798500000"));
        Assert.NotNull(id);
        Assert.Equal(id, ActivitySessionMiddleware.SessionIdFor(User(authTime: "1798500000")));
        Assert.NotEqual(id, ActivitySessionMiddleware.SessionIdFor(User(authTime: "1798500999")));
    }

    [Fact]
    public void A_token_with_neither_or_no_sign_in_at_all_has_no_session()
    {
        Assert.Null(ActivitySessionMiddleware.SessionIdFor(User()));
        Assert.Null(ActivitySessionMiddleware.SessionIdFor(new ClaimsPrincipal(new ClaimsIdentity())));
    }

    [Fact]
    public void The_person_behind_a_request_carries_their_session()
    {
        var context = new DefaultHttpContext { User = User(sid: "s-1") };
        Assert.Equal(ActivitySessionMiddleware.SessionIdFor(context.User), ActivityActorMiddleware.ActorFor(context).SessionId);
        Assert.Null(ActivityActorMiddleware.ActorFor(new DefaultHttpContext()).SessionId);
    }

    internal static ClaimsPrincipal User(string? sid = null, string? authTime = null, string sub = "user-1")
    {
        var claims = new List<Claim> { new("sub", sub), new("iss", "https://auth.test/realms/tenant-a") };
        if (sid is not null) claims.Add(new("sid", sid));
        if (authTime is not null) claims.Add(new("auth_time", authTime));
        return new ClaimsPrincipal(new ClaimsIdentity(claims, "test"));
    }
}

public class ActivitySessionMiddlewareTests
{
    private static readonly DateTime Now = new(2027, 1, 14, 8, 0, 0, DateTimeKind.Utc);

    [Fact]
    public async Task A_session_is_noted_with_its_person_device_and_sign_in_time_then_not_again_for_a_while()
    {
        var sessions = new Mock<IActivitySessions>();
        var middleware = Middleware();
        var sessionId = Guid.NewGuid();

        await Call(middleware, sessions.Object, sessionId);
        await Call(middleware, sessions.Object, sessionId);

        sessions.Verify(x => x.TouchAsync("tenant-a", It.Is<ActivitySessionTouch>(t => t.SessionId == sessionId && t.Actor.Name == "Anna Admin"
            && t.Device == "Chrome on Windows" && t.SignedInUtc == new DateTime(2027, 1, 14, 7, 30, 0, DateTimeKind.Utc) && t.NowUtc == Now), It.IsAny<CancellationToken>()), Times.Once);
    }

    [Fact]
    public async Task Each_session_is_noted_on_its_own()
    {
        var sessions = new Mock<IActivitySessions>();
        var middleware = Middleware();
        await Call(middleware, sessions.Object, Guid.NewGuid());
        await Call(middleware, sessions.Object, Guid.NewGuid());
        sessions.Verify(x => x.TouchAsync("tenant-a", It.IsAny<ActivitySessionTouch>(), It.IsAny<CancellationToken>()), Times.Exactly(2));
    }

    [Theory]
    [InlineData(true, "tenant-a")] [InlineData(false, "")] [InlineData(false, TenantIds.Registry)]
    public async Task Requests_without_a_session_or_outside_a_tenant_note_nothing(bool withoutSession, string tenant)
    {
        var sessions = new Mock<IActivitySessions>();
        var nextRan = false;
        var middleware = new ActivitySessionMiddleware(_ => { nextRan = true; return Task.CompletedTask; }, NullLogger<ActivitySessionMiddleware>.Instance);
        await Call(middleware, sessions.Object, withoutSession ? null : Guid.NewGuid(), tenant);
        Assert.True(nextRan);
        Assert.Empty(sessions.Invocations);
    }

    [Fact]
    public async Task A_failed_note_does_not_stop_the_request_and_is_tried_again_next_time()
    {
        var sessions = new Mock<IActivitySessions>();
        sessions.SetupSequence(x => x.TouchAsync(It.IsAny<string>(), It.IsAny<ActivitySessionTouch>(), It.IsAny<CancellationToken>()))
            .ThrowsAsync(new InvalidOperationException("db down")).Returns(Task.CompletedTask);
        var ran = 0;
        var middleware = new ActivitySessionMiddleware(_ => { ran++; return Task.CompletedTask; }, NullLogger<ActivitySessionMiddleware>.Instance);
        var sessionId = Guid.NewGuid();
        await Call(middleware, sessions.Object, sessionId);
        await Call(middleware, sessions.Object, sessionId);
        Assert.Equal(2, ran);
        sessions.Verify(x => x.TouchAsync("tenant-a", It.IsAny<ActivitySessionTouch>(), It.IsAny<CancellationToken>()), Times.Exactly(2));
    }

    private static ActivitySessionMiddleware Middleware() => new(_ => Task.CompletedTask, NullLogger<ActivitySessionMiddleware>.Instance);

    private static async Task Call(ActivitySessionMiddleware middleware, IActivitySessions sessions, Guid? sessionId, string tenant = "tenant-a")
    {
        var context = new DefaultHttpContext();
        context.Items["TenantId"] = tenant;
        context.Request.Headers.UserAgent = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";
        context.User = ActivitySessionIdTests.User(sid: "s", authTime: new DateTimeOffset(2027, 1, 14, 7, 30, 0, TimeSpan.Zero).ToUnixTimeSeconds().ToString());
        using (ActivityScope.BeginActor(new ActivityActorSnapshot { Name = "Anna Admin", Role = "admin", SessionId = sessionId }))
            await middleware.InvokeAsync(context, sessions, new FixedClock(Now));
    }

    private sealed class FixedClock(DateTime now) : TimeProvider
    {
        public override DateTimeOffset GetUtcNow() => new(now);
    }
}

public class ActivitySessionPipelineTests
{
    [Fact]
    public async Task A_signed_in_request_notes_its_session_and_its_change_carries_that_session()
    {
        var sessions = new Mock<IActivitySessions>();
        var recorder = new Mock<IActivityRecorder>();
        using var factory = Factory(sessions.Object, recorder.Object);
        using var client = factory.CreateClient();
        client.DefaultRequestHeaders.Add("X-Test-Sid", "kc-session-1");

        var response = await client.PostAsync($"/api/v1/admin/services/{Guid.NewGuid()}/deactivate", null);

        Assert.Equal(System.Net.HttpStatusCode.NoContent, response.StatusCode);
        var expected = ActivitySessionMiddleware.SessionIdFor(SidAuthentication.Principal("kc-session-1"));
        sessions.Verify(x => x.TouchAsync("tenant-a", It.Is<ActivitySessionTouch>(t => t.SessionId == expected && t.Actor.Role == "admin"), It.IsAny<CancellationToken>()), Times.Once);
        recorder.Verify(x => x.RecordAsync("tenant-a", It.Is<ActivityEntry>(e => e.Actor.SessionId == expected), It.IsAny<CancellationToken>()), Times.Once);
    }

    private static WebApplicationFactory<Program> Factory(IActivitySessions sessions, IActivityRecorder recorder)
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
                services.RemoveAll<IActivitySessions>(); services.AddSingleton(sessions);
                services.RemoveAll<IActivityRecorder>(); services.AddSingleton(recorder);
                services.RemoveAll<MediatR.IMediator>(); services.AddSingleton(new Mock<MediatR.IMediator>().Object);
                services.AddAuthentication(options => { options.DefaultAuthenticateScheme = "sid-test"; options.DefaultChallengeScheme = "sid-test"; options.DefaultForbidScheme = "sid-test"; })
                    .AddScheme<AuthenticationSchemeOptions, SidAuthentication>("sid-test", _ => { });
            });
        });
    }

    public sealed class SidAuthentication(IOptionsMonitor<AuthenticationSchemeOptions> options, ILoggerFactory logger, UrlEncoder encoder)
        : AuthenticationHandler<AuthenticationSchemeOptions>(options, logger, encoder)
    {
        protected override Task<AuthenticateResult> HandleAuthenticateAsync()
        {
            var sid = Request.Headers["X-Test-Sid"].ToString();
            return Task.FromResult(sid.Length == 0 ? AuthenticateResult.NoResult() : AuthenticateResult.Success(new AuthenticationTicket(Principal(sid), "sid-test")));
        }

        public static ClaimsPrincipal Principal(string sid) => new(new ClaimsIdentity(new[]
        {
            new Claim("sub", "test-sub"), new Claim("iss", "https://auth.test/realms/tenant-a"), new Claim("sid", sid),
            new Claim("realm_access", System.Text.Json.JsonSerializer.Serialize(new { roles = new[] { "admin" } })),
        }, "sid-test"));
    }
}

[Collection("Database integration")]
public class ActivitySessionDatabaseTests
{
    private static readonly DateTime Now = new(2027, 1, 14, 8, 0, 0, DateTimeKind.Utc);
    private static readonly ActivityActorSnapshot Anna = new() { EmployeeId = Guid.NewGuid(), Name = "Anna Admin", Role = "admin" };

    [QualityCycleDatabaseFact]
    public async Task The_first_request_of_a_sign_in_logs_it_at_its_sign_in_time_and_later_ones_only_move_last_active()
    {
        await using var f = await Fixture.Create();
        var id = Guid.NewGuid();
        var sessions = new ActivitySessions(f.Store);
        await sessions.TouchAsync(f.Tenant, new ActivitySessionTouch(id, Anna, "Chrome on Windows", Now.AddMinutes(-2), Now), CancellationToken.None);
        await sessions.TouchAsync(f.Tenant, new ActivitySessionTouch(id, Anna, "Chrome on Windows", Now.AddMinutes(-2), Now.AddMinutes(40)), CancellationToken.None);

        await using var query = f.Store.QuerySession(f.Tenant);
        var session = Assert.Single(await query.Query<ActivitySession>().ToListAsync());
        Assert.Equal(id, session.Id);
        Assert.Equal(Now.AddMinutes(-2), session.SignedInUtc);
        Assert.Equal(Now.AddMinutes(40), session.LastActiveUtc);
        Assert.Equal("Chrome on Windows", session.Device);
        Assert.Equal(id, session.Actor.SessionId);
        var entry = Assert.Single(await query.Query<ActivityEntry>().ToListAsync());
        Assert.Equal(ActivityEntry.SubjectSession, entry.SubjectType);
        Assert.Equal(id, entry.SubjectId);
        Assert.Equal("Session.SignedIn", entry.Action);
        Assert.Equal("Signed in", entry.Summary);
        Assert.Equal("Chrome on Windows", entry.Device);
        Assert.Equal(Now.AddMinutes(-2), entry.OccurredUtc);
        Assert.Equal("Anna Admin", entry.Actor.Name);
        Assert.Equal(Anna.EmployeeId, entry.Actor.EmployeeId);
        Assert.Equal(id, entry.Actor.SessionId);
    }

    [QualityCycleDatabaseFact]
    public Task A_sign_in_time_too_long_ago_is_replaced_by_now() => SignInTimeIsReplaced(-40 * 24 * 60);

    [QualityCycleDatabaseFact]
    public Task A_sign_in_time_in_the_future_is_replaced_by_now() => SignInTimeIsReplaced(10);

    private static async Task SignInTimeIsReplaced(int minutes)
    {
        await using var f = await Fixture.Create();
        var id = Guid.NewGuid();
        await new ActivitySessions(f.Store).TouchAsync(f.Tenant, new ActivitySessionTouch(id, Anna, "Safari on iPhone", Now.AddMinutes(minutes), Now), CancellationToken.None);
        await using var query = f.Store.QuerySession(f.Tenant);
        Assert.Equal(Now, Assert.Single(await query.Query<ActivityEntry>().ToListAsync()).OccurredUtc);
    }

    [QualityCycleDatabaseFact]
    public async Task Two_first_requests_at_once_log_one_sign_in()
    {
        await using var f = await Fixture.Create();
        var id = Guid.NewGuid();
        var sessions = new ActivitySessions(f.Store);
        await Task.WhenAll(Enumerable.Range(0, 4).Select(_ => sessions.TouchAsync(f.Tenant, new ActivitySessionTouch(id, Anna, "Chrome on Windows", null, Now), CancellationToken.None)));
        await using var query = f.Store.QuerySession(f.Tenant);
        Assert.Single(await query.Query<ActivitySession>().ToListAsync());
        Assert.Single(await query.Query<ActivityEntry>().ToListAsync());
    }

    [QualityCycleDatabaseFact]
    public async Task Work_order_changes_carry_the_session_they_were_made_in()
    {
        await using var f = await Fixture.Create();
        var session = Guid.NewGuid();
        var actor = Anna.Copy();
        actor.SessionId = session;
        await using (var write = f.Store.LightweightSession(f.Tenant))
        using (ActivityScope.BeginActor(actor))
        {
            write.Store(new Shift { Name = "Office weekly", IsActive = true });
            await write.SaveChangesAsync();
        }
        await using var query = f.Store.QuerySession(f.Tenant);
        Assert.Equal(session, Assert.Single(await query.Query<ActivityEntry>().ToListAsync()).Actor.SessionId);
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
