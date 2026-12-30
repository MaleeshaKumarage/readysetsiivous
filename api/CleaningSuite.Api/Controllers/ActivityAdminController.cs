using CleaningSuite.Api.Auth;
using CleaningSuite.Application.Activity;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.OutputCaching;

namespace CleaningSuite.Api.Controllers;

/// <summary>The whole app's activity log: every sign-in and change, by anyone. Administrators only.</summary>
[ApiController]
[Route("api/v1/admin/activity")]
[Authorize(Policy = RealmRoleAuthorization.PolicyPrefix + "admin")]
public class ActivityAdminController(IActivityFeed feed) : ControllerBase
{
    [HttpGet]
    [OutputCache(NoStore = true)]
    public async Task<IActionResult> List([FromQuery] Guid? employeeId, [FromQuery] string? role, [FromQuery] string? area, [FromQuery] Guid? sessionId,
        [FromQuery] DateTimeOffset? fromUtc, [FromQuery] DateTimeOffset? toUtc, [FromQuery] string? q, [FromQuery] string? cursor,
        CancellationToken ct, [FromQuery] int limit = 50)
    {
        try
        {
            return Ok(await feed.ListAsync(new ActivityFeedQuery(employeeId, role, area, sessionId, fromUtc?.UtcDateTime, toUtc?.UtcDateTime, q, cursor, limit), ct));
        }
        catch (ArgumentException ex) when (ex.ParamName == "cursor")
        {
            return Problem(title: "Invalid page", detail: ex.Message, statusCode: StatusCodes.Status400BadRequest);
        }
    }
}
