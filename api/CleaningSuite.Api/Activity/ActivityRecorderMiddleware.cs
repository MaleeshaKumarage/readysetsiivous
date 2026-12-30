using CleaningSuite.Application.Activity;
using CleaningSuite.Domain.Activity;
using CleaningSuite.Infrastructure.Persistence;
using Microsoft.AspNetCore.Mvc.Controllers;

namespace CleaningSuite.Api.Activity;

/// <summary>
/// Logs each successful change a person makes through the API, so the activity log covers every area and not only
/// work orders. A call that already logged work order changes (with their before and after values) is not logged twice.
/// </summary>
public sealed class ActivityRecorderMiddleware(RequestDelegate next, ILogger<ActivityRecorderMiddleware> logger)
{
    private static readonly string[] SubjectKeys = ["id", "shiftId", "branchId", "companyId", "employeeId", "formId"];

    public async Task InvokeAsync(HttpContext context, IActivityRecorder recorder)
    {
        if (HttpMethods.IsGet(context.Request.Method) || HttpMethods.IsHead(context.Request.Method) || HttpMethods.IsOptions(context.Request.Method))
        {
            await next(context);
            return;
        }
        var trail = ActivityScope.BeginTrail();
        await next(context);

        // A call that logged work order entries is told by them, unless it also changed other records.
        var changes = trail.Changes;
        if (context.Response.StatusCode is < 200 or >= 300 || (trail.Logged > 0 && changes.Count == 0)) return;
        if (context.GetEndpoint()?.Metadata.GetMetadata<ActivityAttribute>() is not { } activity) return;
        if (context.Items["TenantId"] is not string tenantId || tenantId.Length == 0 || tenantId == TenantIds.Registry) return;

        var entry = EntryFor(context, activity, ActivityScope.Current.Actor, DateTime.UtcNow);
        entry.Changes = changes.ToList();
        try { await recorder.RecordAsync(tenantId, entry, CancellationToken.None); }
        catch (Exception ex)
        {
            // The change itself is saved and answered; a missing log line must not turn it into an error.
            logger.LogError(ex, "Could not log activity {Action} for tenant {Tenant}", entry.Action, tenantId);
        }
    }

    public static ActivityEntry EntryFor(HttpContext context, ActivityAttribute activity, ActivityActorSnapshot actor, DateTime now)
    {
        var method = context.GetEndpoint()?.Metadata.GetMetadata<ControllerActionDescriptor>()?.ActionName ?? context.Request.Method;
        return new ActivityEntry
        {
            SubjectType = activity.Area,
            SubjectId = SubjectOf(context),
            OccurredUtc = now,
            Actor = actor.Copy(),
            Action = $"{activity.Area}.{method}",
            Summary = activity.Summary,
            Request = $"{context.Request.Method} {context.Request.Path}",
            CreatedUtc = now, UpdatedUtc = now,
        };
    }

    private static Guid SubjectOf(HttpContext context)
    {
        var values = context.Request.RouteValues;
        foreach (var key in SubjectKeys)
            if (values.TryGetValue(key, out var value) && Guid.TryParse(value?.ToString(), out var id)) return id;
        foreach (var value in values.Values)
            if (Guid.TryParse(value?.ToString(), out var id)) return id;
        return Guid.Empty;
    }
}
