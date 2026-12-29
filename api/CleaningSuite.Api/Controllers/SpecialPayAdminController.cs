using CleaningSuite.Api.Activity;
using CleaningSuite.Api.Auth;
using CleaningSuite.Application.Employees;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;

namespace CleaningSuite.Api.Controllers;

/// <summary>
/// Special pay agreed with a cleaner: a higher hourly rate or an extra amount per visit, for a work order or one visit.
/// Admin only, like the finance ledger: managers never see pay.
/// </summary>
[ApiController]
[Route("api/v1/admin/employees/{employeeId:guid}/special-pay")]
[Authorize(Policy = RealmRoleAuthorization.PolicyPrefix + "admin")]
public class SpecialPayAdminController(SpecialPayService service) : ControllerBase
{
    [HttpGet]
    public async Task<IActionResult> List(Guid employeeId, CancellationToken ct) => Ok(await service.ListAsync(employeeId, ct));

    [Activity("SpecialPay", "Added special pay")]
    [HttpPost]
    public async Task<IActionResult> Create(Guid employeeId, CreateSpecialPayRequest request, CancellationToken ct) =>
        Ok(await service.CreateAsync(employeeId, request, ct));

    /// <summary>A change from a date on a work order agreement, or new terms for a one-visit agreement.</summary>
    [Activity("SpecialPay", "Changed special pay")]
    [HttpPost("{id:guid}/changes")]
    public async Task<IActionResult> Change(Guid employeeId, Guid id, ChangeSpecialPayRequest request, CancellationToken ct) =>
        Ok(await service.ChangeAsync(employeeId, id, request, ct));

    [Activity("SpecialPay", "Ended special pay")]
    [HttpPost("{id:guid}/end")]
    public async Task<IActionResult> End(Guid employeeId, Guid id, EndSpecialPayRequest request, CancellationToken ct) =>
        Ok(await service.EndAsync(employeeId, id, request, ct));
}
