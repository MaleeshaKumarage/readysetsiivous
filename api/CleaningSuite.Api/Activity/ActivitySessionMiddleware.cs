using System.Security.Claims;
using System.Security.Cryptography;
using System.Text;
using CleaningSuite.Application.Activity;
using CleaningSuite.Infrastructure.Persistence;
using Microsoft.Extensions.Caching.Memory;

namespace CleaningSuite.Api.Activity;

/// <summary>
/// Notes each sign-in for the activity log, and how long it stayed active. A request from a session that has not been
/// seen before logs "Signed in"; later requests move the session's last active time, at most once every few minutes.
/// </summary>
public sealed class ActivitySessionMiddleware(RequestDelegate next, ILogger<ActivitySessionMiddleware> logger)
{
    private readonly MemoryCache cache = new(new MemoryCacheOptions { SizeLimit = 50_000 });
    public static readonly TimeSpan TouchEvery = TimeSpan.FromMinutes(5);

    public async Task InvokeAsync(HttpContext context, IActivitySessions sessions, TimeProvider clock)
    {
        var actor = ActivityScope.Current.Actor;
        if (actor.SessionId is { } sessionId && context.Items["TenantId"] is string tenantId && tenantId.Length > 0 && tenantId != TenantIds.Registry)
        {
            var key = $"activity-session:{tenantId}:{sessionId:N}";
            if (!cache.TryGetValue(key, out _))
            {
                cache.Set(key, true, new MemoryCacheEntryOptions { AbsoluteExpirationRelativeToNow = TouchEvery, Size = 1 });
                var touch = new ActivitySessionTouch(sessionId, actor, DeviceLabel.From(context.Request.Headers.UserAgent.ToString()), SignedInAt(context.User), clock.GetUtcNow().UtcDateTime);
                try { await sessions.TouchAsync(tenantId, touch, context.RequestAborted); }
                catch (Exception ex) when (ex is not OperationCanceledException)
                {
                    cache.Remove(key);
                    logger.LogError(ex, "Could not note sign-in activity for tenant {Tenant}", tenantId);
                }
            }
        }
        await next(context);
    }

    /// <summary>
    /// The sign-in a token belongs to: its Keycloak session ("sid"), or failing that its sign-in time ("auth_time"). A
    /// refreshed token keeps both, so the same sign-in gets the same id. Null when the token carries neither.
    /// </summary>
    public static Guid? SessionIdFor(ClaimsPrincipal user)
    {
        if (user.Identity?.IsAuthenticated != true) return null;
        var subject = user.FindFirstValue("sub") ?? user.FindFirstValue(ClaimTypes.NameIdentifier);
        if (string.IsNullOrEmpty(subject)) return null;
        var sid = user.FindFirstValue("sid");
        var sessionPart = !string.IsNullOrEmpty(sid) ? "sid:" + sid : user.FindFirstValue("auth_time") is { Length: > 0 } authTime ? "auth:" + authTime : null;
        if (sessionPart is null) return null;
        var hash = SHA256.HashData(Encoding.UTF8.GetBytes($"{user.FindFirstValue("iss")}|{subject}|{sessionPart}"));
        return new Guid(hash.AsSpan(0, 16));
    }

    private static DateTime? SignedInAt(ClaimsPrincipal user) =>
        long.TryParse(user.FindFirstValue("auth_time"), out var seconds) && seconds > 0 ? DateTimeOffset.FromUnixTimeSeconds(seconds).UtcDateTime : null;
}
