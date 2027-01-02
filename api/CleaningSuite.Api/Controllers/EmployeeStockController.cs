using CleaningSuite.Api.Activity;
using CleaningSuite.Api.Auth;
using CleaningSuite.Application.Inventory;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;

namespace CleaningSuite.Api.Controllers;

/// <summary>Counted items each employee has now, for the office: who has what, corrections, and handovers between employees.</summary>
[ApiController]
[Route("api/v1/admin/employee-stock")]
[Authorize(Policy = RealmRoleAuthorization.PolicyPrefix + "operations")]
public class EmployeeStockAdminController(EmployeeStockService stock) : ControllerBase
{
    [HttpGet]
    public async Task<IActionResult> Overview(CancellationToken ct) => Ok(await stock.OverviewAsync(ct));

    [HttpGet("{employeeId:guid}/history")]
    public async Task<IActionResult> History(Guid employeeId, [FromQuery] int take = 50, CancellationToken ct = default) => Ok(await stock.HistoryAsync(employeeId, take, ct));

    [Activity("Inventory", "Corrected what an employee has")]
    [HttpPut("{employeeId:guid}")]
    public async Task<IActionResult> Set(Guid employeeId, [FromBody] SetStockInput body, CancellationToken ct) => Ok(await stock.SetAsync(OfficeName(), employeeId, body, ct));

    [Activity("Inventory", "Settled a handover between employees")]
    [HttpPost("handovers/{id:guid}/answer")]
    public async Task<IActionResult> Settle(Guid id, [FromBody] AnswerHandoverInput body, CancellationToken ct) => Ok(await stock.SettleForAsync(OfficeName(), id, body, ct));

    private string OfficeName() => User.Identity?.Name is { Length: > 0 } name ? name : "Office";
}

/// <summary>The employee's own counted items: what they have, used, returned and handed to a colleague.</summary>
[ApiController]
[Route("api/v1/me/stock")]
[Authorize(Policy = RealmRoleAuthorization.PolicyPrefix + "staff")]
public class MeStockController(EmployeeStockService stock) : ControllerBase
{
    [HttpGet]
    public async Task<IActionResult> Mine(CancellationToken ct) => Ok(await stock.MineAsync(Actor(), ct));

    [HttpGet("colleagues")]
    public async Task<IActionResult> Colleagues(CancellationToken ct) => Ok(await stock.ColleaguesAsync(Actor(), ct));

    [Activity("Inventory", "Used own stock")]
    [HttpPost("use")]
    public async Task<IActionResult> Use([FromBody] UseStockInput body, CancellationToken ct) => Ok(await stock.UseAsync(Actor(), body, ct));

    [Activity("Inventory", "Returned own stock")]
    [HttpPost("return")]
    public async Task<IActionResult> Return([FromBody] ReturnStockInput body, CancellationToken ct) => Ok(await stock.ReturnAsync(Actor(), body, ct));

    [Activity("Inventory", "Handed items to a colleague")]
    [HttpPost("handovers")]
    public async Task<IActionResult> HandOver([FromBody] HandOverInput body, CancellationToken ct) => Ok(await stock.HandOverAsync(Actor(), body, ct));

    [Activity("Inventory", "Answered a handover")]
    [HttpPost("handovers/{id:guid}/answer")]
    public async Task<IActionResult> Answer(Guid id, [FromBody] AnswerHandoverInput body, CancellationToken ct) => Ok(await stock.AnswerAsync(Actor(), id, body, ct));

    [Activity("Inventory", "Cancelled a handover")]
    [HttpPost("handovers/{id:guid}/cancel")]
    public async Task<IActionResult> Cancel(Guid id, [FromBody] CancelHandover body, CancellationToken ct) => Ok(await stock.CancelAsync(Actor(), id, body.Version, ct));

    private InventoryActor Actor()
    {
        var employee = StaffActor.RequireActive(HttpContext);
        return new InventoryActor(employee.Id, $"{employee.FirstName} {employee.LastName}".Trim());
    }

    public sealed record CancelHandover(Guid Version);
}
