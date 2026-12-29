using System.Security.Claims;
using System.Text.Json;
using CleaningSuite.Application.Activity;
using CleaningSuite.Domain.Activity;
using CleaningSuite.Domain.Employees;

namespace CleaningSuite.Api.Auth;

/// <summary>Names the person behind each request for the activity log. Runs after the employee is resolved.</summary>
public sealed class ActivityActorMiddleware(RequestDelegate next)
{
    public async Task InvokeAsync(HttpContext context)
    {
        using (ActivityScope.BeginActor(ActorFor(context))) await next(context);
    }

    public static ActivityActorSnapshot ActorFor(HttpContext context)
    {
        var actor = PersonFor(context);
        actor.SessionId = CleaningSuite.Api.Activity.ActivitySessionMiddleware.SessionIdFor(context.User);
        return actor;
    }

    private static ActivityActorSnapshot PersonFor(HttpContext context)
    {
        if (context.Items["Employee"] is Employee employee)
        {
            var name = $"{employee.FirstName} {employee.LastName}".Trim();
            return new ActivityActorSnapshot { EmployeeId = employee.Id, Name = name.Length > 0 ? name : employee.Email, Role = employee.Role };
        }
        if (context.User.Identity?.IsAuthenticated != true)
            return new ActivityActorSnapshot { Name = "Website visitor", Role = ActivityActorSnapshot.KindPublic };
        // A tenant owner provisioned before employee records existed has a login but no employee record.
        var user = context.User;
        var display = user.FindFirstValue("name") ?? user.FindFirstValue("preferred_username") ?? user.FindFirstValue(ClaimTypes.Email) ?? "Signed-in user";
        return new ActivityActorSnapshot { Name = display, Role = RealmRoles(user).Contains(Employee.RoleAdmin) ? Employee.RoleAdmin : "unknown" };
    }

    private static HashSet<string> RealmRoles(ClaimsPrincipal user)
    {
        try
        {
            using var document = JsonDocument.Parse(user.FindFirstValue("realm_access") ?? "{}");
            return document.RootElement.ValueKind == JsonValueKind.Object && document.RootElement.TryGetProperty("roles", out var roles) && roles.ValueKind == JsonValueKind.Array
                ? roles.EnumerateArray().Where(x => x.ValueKind == JsonValueKind.String).Select(x => x.GetString()!).ToHashSet(StringComparer.Ordinal) : new();
        }
        catch (JsonException) { return new(); }
    }
}
