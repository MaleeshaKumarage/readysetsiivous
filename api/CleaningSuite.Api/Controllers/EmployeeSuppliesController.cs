using CleaningSuite.Api.Activity;
using CleaningSuite.Api.Auth;
using CleaningSuite.Application.Inventory;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;

namespace CleaningSuite.Api.Controllers;

/// <summary>Supplies each employee has, for the office: who is tracked, what they use, and who is running out.</summary>
[ApiController]
[Route("api/v1/admin/employee-supplies")]
[Authorize(Policy = RealmRoleAuthorization.PolicyPrefix + "operations")]
public class EmployeeSuppliesAdminController(EmployeeSupplyService supplies) : ControllerBase
{
    [HttpGet]
    public async Task<IActionResult> List(CancellationToken ct) => Ok(await supplies.ListAsync(ct));

    [Activity("SupplyRequest", "Changed which supplies are tracked")]
    [HttpPut("{employeeId:guid}")]
    public async Task<IActionResult> Set(Guid employeeId, [FromBody] SetEmployeeSuppliesInput body, CancellationToken ct) => Ok(await supplies.SetAsync(employeeId, body, ct));
}

/// <summary>The employee's own supplies and their weekly check.</summary>
[ApiController]
[Route("api/v1/me/supplies")]
[Authorize(Policy = RealmRoleAuthorization.PolicyPrefix + "staff")]
public class MeSuppliesController(EmployeeSupplyService supplies) : ControllerBase
{
    [HttpGet]
    public async Task<IActionResult> Mine(CancellationToken ct) => Ok(await supplies.MineAsync(Actor(), ct));

    [Activity("SupplyRequest", "Checked own supplies")]
    [HttpPost("check")]
    public async Task<IActionResult> Check([FromBody] CheckSuppliesInput body, CancellationToken ct) => Ok(await supplies.CheckAsync(Actor(), body, ct));

    private InventoryActor Actor()
    {
        var employee = StaffActor.RequireActive(HttpContext);
        return new InventoryActor(employee.Id, $"{employee.FirstName} {employee.LastName}".Trim());
    }
}
