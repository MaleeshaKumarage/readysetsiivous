using CleaningSuite.Api.Activity;
using CleaningSuite.Api.Auth;
using CleaningSuite.Application.Inventory;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;

namespace CleaningSuite.Api.Controllers;

/// <summary>Apartment keys for administrators: register them, and record who has each one.</summary>
[ApiController]
[Route("api/v1/admin/keys")]
[Authorize(Policy = RealmRoleAuthorization.PolicyPrefix + "admin")]
public sealed class KeysAdminController(ApartmentKeyService keys) : ControllerBase
{
    [HttpGet]
    public async Task<IActionResult> List([FromQuery] Guid? companyId, CancellationToken ct) => Ok(await keys.ListAsync(companyId, ct));

    [HttpGet("apartments")]
    public async Task<IActionResult> Apartments(CancellationToken ct) => Ok(await keys.ApartmentsAsync(ct));

    [Activity("Key", "Registered keys")]
    [HttpPost]
    public async Task<IActionResult> Add([FromBody] AddKeysInput body, CancellationToken ct) => Ok(await keys.AddAsync(body, ct));

    [Activity("Key", "Edited key")]
    [HttpPut("{id:guid}")]
    public async Task<IActionResult> Edit(Guid id, [FromBody] EditKeyInput body, CancellationToken ct) => Ok(await keys.EditAsync(id, body, ct));

    [Activity("Key", "Moved key")]
    [HttpPost("{id:guid}/move")]
    public async Task<IActionResult> Move(Guid id, [FromBody] MoveKeyInput body, CancellationToken ct) => Ok(await keys.MoveAsync(id, body, ct));
}
