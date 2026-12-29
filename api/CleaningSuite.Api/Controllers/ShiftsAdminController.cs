using CleaningSuite.Api.Activity;
using CleaningSuite.Domain.Shifts;
using CleaningSuite.Api.Auth;
using CleaningSuite.Application.Shifts;
using CleaningSuite.Application.QualityCycle;
using CleaningSuite.Application.Invoicing;
using CleaningSuite.Domain.Invoicing;
using MediatR;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.OutputCaching;

namespace CleaningSuite.Api.Controllers;

[ApiController]
[Route("api/v1/admin/shifts")]
[Authorize(Policy = RealmRoleAuthorization.PolicyPrefix + "admin")]
public class ShiftsAdminController : ControllerBase
{
    private readonly IMediator _mediator;

    public ShiftsAdminController(IMediator mediator)
    {
        _mediator = mediator;
    }

    /// <summary>A shift's pricing. With a visit start, also the price that visit is billed at today.</summary>
    [HttpGet("{id:guid}/pricing")]
    public async Task<IActionResult> Pricing(Guid id, [FromQuery] DateTimeOffset? occurrenceStartUtc, [FromServices] ShiftBillingSettingsService billing, CancellationToken ct)
        => Ok(await billing.GetAsync(id, ct, occurrenceStartUtc?.UtcDateTime));

    [Activity("WorkOrder", "Changed pricing")]
    [HttpPut("{id:guid}/pricing")]
    public async Task<IActionResult> SavePricing(Guid id, [FromBody] ShiftPricingPlan plan,
        [FromServices] ShiftBillingSettingsService billing, CancellationToken ct) => Ok(await billing.SaveAsync(id, plan, ct));

    /// <summary>Bills this shift at one of its branch's price versions (the version's effective date).</summary>
    [Activity("WorkOrder", "Chose branch price")]
    [HttpPut("{id:guid}/branch-price")]
    public async Task<IActionResult> SelectBranchPrice(Guid id, [FromBody] SelectBranchPriceRequest body,
        [FromServices] ShiftBillingSettingsService billing, CancellationToken ct) => Ok(await billing.SelectBranchPriceAsync(id, body.EffectiveFrom, ct));

    [Activity("WorkOrder", "Changed visit price")]
    [HttpPut("{id:guid}/occurrence-price")]
    public async Task<IActionResult> SaveVisitPrice(Guid id, [FromBody] ShiftOccurrencePrice price,
        [FromServices] ShiftBillingSettingsService billing, CancellationToken ct)
    { await billing.SaveOccurrenceAsync(id, price, ct); return NoContent(); }

    [HttpGet]
    [OutputCache(Duration = 30, Tags = new[] { "shifts" })]
    public async Task<IActionResult> List(
        [FromQuery] Guid? companyId,
        [FromQuery] Guid? branchId,
        CancellationToken ct, [FromQuery] bool includeInactive = false)
    {
        var result = await _mediator.Send(new ListShiftsQuery(companyId, branchId, includeInactive), ct);
        return Ok(result);
    }

    // One page of one tab, with counts for all tabs. Never cached: a save must show in the counts straight away.
    [HttpGet("page")]
    [OutputCache(NoStore = true)]
    public async Task<IActionResult> Page(
        [FromQuery] string tab = "active",
        [FromQuery] Guid? companyId = null,
        [FromQuery] Guid? branchId = null,
        [FromQuery] string? q = null,
        [FromQuery] int skip = 0,
        [FromQuery] int take = 25,
        [FromQuery] ShiftScheduleType? scheduleType = null,
        CancellationToken ct = default)
    {
        if (!ShiftHandlers.ListShiftPageQueryHandler.Tabs.Contains(tab)) return BadRequest("Tab must be active, completed or inactive.");
        skip = Math.Max(0, skip);
        take = Math.Clamp(take, 1, 100);
        return Ok(await _mediator.Send(new ListShiftPageQuery(tab, companyId, branchId, q, skip, take, scheduleType), ct));
    }

    [HttpGet("{id:guid}")]
    public async Task<IActionResult> Get(Guid id, CancellationToken ct)
    {
        var result = await _mediator.Send(new GetShiftQuery(id), ct);
        return Ok(result);
    }

    [Activity("WorkOrder", "Created work order")]
    [HttpPost]
    public async Task<IActionResult> Create([FromBody] CreateShiftCommand command, CancellationToken ct)
    {
        var result = await _mediator.Send(command, ct);
        return Ok(result);
    }

    [Activity("WorkOrder", "Edited work order")]
    [HttpPut("{id:guid}")]
    public async Task<IActionResult> Update(Guid id, [FromBody] UpdateShiftCommand command, CancellationToken ct)
    {
        command = command with { Id = id };
        var result = await _mediator.Send(command, ct);
        return Ok(result);
    }

    [Activity("WorkOrder", "Changed checklist")]
    [HttpPut("{id:guid}/quality-cycle-template")]
    public async Task<IActionResult> SetTemplate(Guid id, [FromBody] SetTemplateBody body, CancellationToken ct) =>
        Ok(await _mediator.Send(new SetShiftQualityCycleTemplateCommand(id, body.TemplateId), ct));

    [Activity("WorkOrder", "Deactivated work order")]
    [HttpPost("{id:guid}/deactivate")]
    public async Task<IActionResult> Deactivate(Guid id, CancellationToken ct)
    {
        await _mediator.Send(new DeactivateShiftCommand(id), ct);
        return NoContent();
    }

    [Activity("WorkOrder", "Reactivated work order")]
    [HttpPost("{id:guid}/reactivate")]
    public async Task<IActionResult> Reactivate(Guid id, CancellationToken ct) => Ok(await _mediator.Send(new ReactivateShiftCommand(id), ct));

    [Activity("WorkOrder", "Deleted work order")]
    [HttpDelete("{id:guid}")]
    public async Task<IActionResult> Delete(Guid id, CancellationToken ct)
    { await _mediator.Send(new DeleteShiftCommand(id), ct); return NoContent(); }

    // Not output-cached: counts must reflect assignment changes made moments earlier.
    // Names of the active assignees for up to 100 shifts (comma-separated ids), for the Employees column.
    [HttpGet("assignee-names")]
    public async Task<IActionResult> AssigneeNames([FromQuery] string shiftIds, CancellationToken ct)
    {
        var ids = (shiftIds ?? "").Split(',', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries)
            .Select(value => Guid.TryParse(value, out var id) ? id : Guid.Empty).Where(id => id != Guid.Empty).Distinct().Take(100).ToArray();
        return Ok(await _mediator.Send(new ListShiftAssigneeNamesQuery(ids), ct));
    }

    [HttpGet("assignment-counts")]
    public async Task<IActionResult> AssignmentCounts(CancellationToken ct) =>
        Ok(await _mediator.Send(new ListShiftAssignmentCountsQuery(), ct));

    [HttpGet("{id:guid}/assignments")]
    public async Task<IActionResult> GetAssignments(Guid id, CancellationToken ct)
    {
        var result = await _mediator.Send(new ListShiftAssignmentsQuery(id), ct);
        return Ok(result);
    }

    [HttpGet("employee-schedule")]
    public async Task<IActionResult> EmployeeSchedule([FromQuery] DateTime from, [FromQuery] DateTime to, CancellationToken ct) =>
        Ok(await _mediator.Send(new EmployeeScheduleQuery(from, to), ct));

    [HttpGet("overlap-audit")]
    public async Task<IActionResult> OverlapAuditReport([FromQuery] DateTime from, [FromQuery] DateTime to, CancellationToken ct) =>
        Ok(await _mediator.Send(new ShiftOverlapAuditQuery(from, to), ct));

    /// <summary>
    /// The work order's history, newest first: who changed what, when, and the values before and after. Administrators
    /// only. A deleted work order keeps its history, so a missing work order is an empty list, not a 404.
    /// </summary>
    [HttpGet("{id:guid}/activity")]
    [OutputCache(NoStore = true)]
    public async Task<IActionResult> Activity(Guid id, [FromServices] CleaningSuite.Application.Activity.IActivityLog log,
        [FromQuery] DateTimeOffset? visitStartUtc, [FromQuery] DateTimeOffset? beforeUtc, CancellationToken ct, [FromQuery] int limit = 50)
        => Ok(await log.ListForWorkOrderAsync(id, visitStartUtc?.UtcDateTime, beforeUtc?.UtcDateTime, limit, ct));

    [HttpGet("{id:guid}/occurrences")]
    public async Task<IActionResult> Occurrences(
        Guid id,
        [FromQuery] DateTime from,
        [FromQuery] DateTime to,
        CancellationToken ct)
    {
        var result = await _mediator.Send(new GetShiftOccurrencesQuery(id, from, to), ct);
        return Ok(result);
    }

    [Activity("WorkOrder", "Changed visit employees")]
    [HttpPut("{id:guid}/visit-assignees")]
    public async Task<IActionResult> SetVisitAssignees(Guid id, [FromBody] SetVisitAssigneesCommand command, CancellationToken ct) =>
        Ok(await _mediator.Send(command with { ShiftId = id }, ct));

    /// <summary>Moves several of one employee's visits to new times in one step, checked against each other's new times.</summary>
    [Activity("WorkOrder", "Changed visit order")]
    [HttpPost("visit-order")]
    public async Task<IActionResult> ReorderVisits([FromBody] ReorderVisitsCommand command, CancellationToken ct) =>
        Ok(await _mediator.Send(command, ct));

    [Activity("WorkOrder", "Changed visit")]
    [HttpPut("{id:guid}/occurrence-exceptions")]
    public async Task<IActionResult> SaveOccurrenceException(Guid id,
        [FromBody] SaveShiftOccurrenceExceptionCommand command, CancellationToken ct) =>
        Ok(await _mediator.Send(command with { ShiftId = id }, ct));

    /// <summary>Cancels a manually created visit. It can be restored later.</summary>
    [Activity("WorkOrder", "Cancelled visit")]
    [HttpPost("{id:guid}/visits/{visitId:guid}/cancel")]
    public async Task<IActionResult> CancelVisit(Guid id, Guid visitId, [FromBody] CancelVisitBody body, CancellationToken ct) =>
        Ok(await _mediator.Send(new CancelManualVisitCommand(id, visitId, body.Status, body.Reason), ct));

    /// <summary>Restores a cancelled manual visit with its original number and details.</summary>
    [Activity("WorkOrder", "Restored visit")]
    [HttpPost("{id:guid}/visits/{visitId:guid}/restore")]
    public async Task<IActionResult> RestoreVisit(Guid id, Guid visitId, CancellationToken ct) =>
        Ok(await _mediator.Send(new RestoreManualVisitCommand(id, visitId), ct));

    [Activity("WorkOrder", "Removed visit change")]
    [HttpDelete("{id:guid}/occurrence-exceptions/{exceptionId:guid}")]
    public async Task<IActionResult> DeleteOccurrenceException(Guid id, Guid exceptionId, CancellationToken ct)
    {
        await _mediator.Send(new DeleteShiftOccurrenceExceptionCommand(id, exceptionId), ct);
        return NoContent();
    }

    [Activity("WorkOrder", "Assigned employee")]
    [HttpPost("{id:guid}/assignments")]
    public async Task<IActionResult> AssignEmployee(
        Guid id,
        [FromBody] AssignEmployeeToShiftCommand command,
        CancellationToken ct)
    {
        // The client posts only { employeeId, note }, so ShiftId is not present in
        // the body (defaults to Guid.Empty). Take the shift id from the route instead
        // of rejecting every request on a mismatch.
        var result = await _mediator.Send(command with { ShiftId = id }, ct);
        return Ok(result);
    }

    [Activity("WorkOrder", "Removed employee")]
    [HttpDelete("{id:guid}/assignments/{employeeId:guid}")]
    public async Task<IActionResult> RemoveEmployee(
        Guid id,
        Guid employeeId,
        CancellationToken ct)
    {
        await _mediator.Send(new RemoveEmployeeFromShiftCommand(id, employeeId), ct);
        return NoContent();
    }
}

public record SetTemplateBody(Guid? TemplateId);
public record CancelVisitBody(CleaningSuite.Domain.Shifts.ShiftOccurrenceExceptionStatus Status, string Reason);
