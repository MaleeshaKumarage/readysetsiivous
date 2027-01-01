using CleaningSuite.Api.Auth;
using CleaningSuite.Application.Inventory;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;

namespace CleaningSuite.Api.Controllers;

/// <summary>Key and supply warnings on the Work queue. Administrators only, as apartment keys are.</summary>
[ApiController]
[Route("api/v1/admin/office-warnings")]
[Authorize(Policy = RealmRoleAuthorization.PolicyPrefix + "admin")]
[ResponseCache(NoStore = true, Location = ResponseCacheLocation.None)]
public sealed class OfficeWarningsController(OfficeWarningService warnings) : ControllerBase
{
    [HttpGet]
    public async Task<IActionResult> List(CancellationToken ct) => Ok(await warnings.ListAsync(ct));
}
