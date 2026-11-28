using CleaningSuite.Api.Auth;
using CleaningSuite.Application.Finance;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;

namespace CleaningSuite.Api.Controllers;

/// <summary>Finance ledger for the tenant admin: income per location and pay per cleaner. Pay rates never leave this route.</summary>
[ApiController]
[Route("api/v1/admin/finance")]
[Authorize(Policy = RealmRoleAuthorization.PolicyPrefix + "admin")]
public class FinanceAdminController : ControllerBase
{
    /// <summary>The ledger for one calendar month, given as YYYY-MM.</summary>
    [HttpGet("ledger")]
    public async Task<IActionResult> Ledger([FromQuery] string? month, [FromServices] FinanceLedgerService ledger, CancellationToken ct)
    {
        if (month is null || month.Length != 7 || month[4] != '-' || !int.TryParse(month[..4], out var year) || !int.TryParse(month[5..], out var number))
            return ValidationProblem(new ValidationProblemDetails(new Dictionary<string, string[]> { ["month"] = ["Choose a month as YYYY-MM, for example 2026-11."] }));
        return Ok(await ledger.MonthAsync(year, number, ct));
    }
}
