using CleaningSuite.Api.Auth;
using CleaningSuite.Application.WorkQueue;
using MediatR;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;

namespace CleaningSuite.Api.Controllers;

/// <summary>Typed work queue over public bookings, partner requests and company shifts, for administrators.</summary>
[ApiController]
[Route("api/v1/admin/work-queue")]
[Authorize(Policy = RealmRoleAuthorization.PolicyPrefix + "admin")]
[ResponseCache(NoStore = true, Location = ResponseCacheLocation.None)]
public class WorkQueueAdminController(IMediator mediator) : ControllerBase
{
    [HttpGet]
    public Task<IActionResult> List(
        [FromQuery] string view = WorkQueueViews.NeedsAction,
        [FromQuery] string source = "all",
        [FromQuery] string? q = null,
        [FromQuery] int skip = 0,
        [FromQuery] int take = 25,
        [FromQuery] string? from = null,
        [FromQuery] string? to = null,
        [FromQuery] string? assignee = null,
        [FromQuery] bool unassigned = false,
        CancellationToken ct = default) =>
        WorkQueueRequest.Read(this, mediator, includeBookings: true, view, source, q, skip, take, from, to, assignee, unassigned, ct);
}

/// <summary>
/// The work queue for managers: partner requests and company-shift visits. Public bookings are an administrator's
/// work, so they are never read here, and asking for them is refused.
/// </summary>
[ApiController]
[Route("api/v1/manager/work-queue")]
[Authorize(Policy = RealmRoleAuthorization.PolicyPrefix + "operations")]
[ResponseCache(NoStore = true, Location = ResponseCacheLocation.None)]
public class WorkQueueManagerController(IMediator mediator) : ControllerBase
{
    [HttpGet]
    public Task<IActionResult> List(
        [FromQuery] string view = WorkQueueViews.NeedsAction,
        [FromQuery] string source = "all",
        [FromQuery] string? q = null,
        [FromQuery] int skip = 0,
        [FromQuery] int take = 25,
        [FromQuery] string? from = null,
        [FromQuery] string? to = null,
        [FromQuery] string? assignee = null,
        [FromQuery] bool unassigned = false,
        CancellationToken ct = default) =>
        source == "booking"
            ? Task.FromResult<IActionResult>(BadRequest("Bookings are handled by administrators. Choose all, partner or shift."))
            : WorkQueueRequest.Read(this, mediator, includeBookings: false, view, source, q, skip, take, from, to, assignee, unassigned, ct);
}

internal static class WorkQueueRequest
{
    public static async Task<IActionResult> Read(ControllerBase controller, IMediator mediator, bool includeBookings, string view, string source,
        string? q, int skip, int take, string? from, string? to, string? assignee, bool unassigned, CancellationToken ct)
    {
        if (!WorkQueueViews.IsKnown(view)) return controller.BadRequest("View must be needs-action, scheduled, in-progress, completed or cancelled.");
        if (source is not ("all" or "booking" or "partner" or "shift")) return controller.BadRequest("Source must be all, booking, partner or shift.");
        if (from is not null && !DateOnly.TryParseExact(from, "yyyy-MM-dd", out _)) return controller.BadRequest("From must be a yyyy-MM-dd date.");
        if (to is not null && !DateOnly.TryParseExact(to, "yyyy-MM-dd", out _)) return controller.BadRequest("To must be a yyyy-MM-dd date.");
        if (from is not null && to is not null && string.CompareOrdinal(from, to) > 0) return controller.BadRequest("From must not be after To.");
        if (assignee is not null && string.IsNullOrWhiteSpace(assignee)) return controller.BadRequest("Assignee must not be blank.");
        if (unassigned && assignee is not null) return controller.BadRequest("Choose either an assignee or unassigned work, not both.");
        // Each source reads skip+take rows before merging, so bound skip to keep that window small and non-negative.
        skip = Math.Clamp(skip, 0, WorkQueueLimits.MaxSkip);
        take = Math.Clamp(take, 1, 100);
        return controller.Ok(await mediator.Send(new WorkQueueQuery(view, source, q, skip, take, from, to, assignee?.Trim(), unassigned, includeBookings), ct));
    }
}
