using CleaningSuite.Api.Activity;
using CleaningSuite.Api.Auth;
using CleaningSuite.Application.Finance;
using CleaningSuite.Application.Tenants;
using CleaningSuite.Infrastructure.Finance;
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
        if (!TryMonth(month, out var year, out var number)) return MonthProblem();
        return Ok(await ledger.MonthAsync(year, number, ct));
    }

    /// <summary>
    /// The ledger as a PDF statement: the whole month, one company (companyId), one of its locations (companyId and branchId)
    /// or one person (personId). 404 when the month has no such company, location or person.
    /// </summary>
    [HttpGet("ledger/pdf")]
    public async Task<IActionResult> Statement([FromQuery] string? month, [FromQuery] Guid? companyId, [FromQuery] Guid? branchId, [FromQuery] Guid? personId,
        [FromServices] FinanceLedgerService ledger, [FromServices] ITenantProfileRepository profiles, [FromServices] ITenantContext tenant, CancellationToken ct)
    {
        if (!TryMonth(month, out var year, out var number)) return MonthProblem();
        if (personId is not null && (companyId is not null || branchId is not null) || branchId is not null && companyId is null)
            return ValidationProblem(new ValidationProblemDetails(new Dictionary<string, string[]> { ["scope"] = ["Choose the whole month, a company, a company and one of its locations, or a person."] }));
        var data = await ledger.MonthAsync(year, number, ct);
        var scope = new FinanceStatementScope(companyId, branchId, personId);
        var zone = (await profiles.GetAsync(tenant.TenantId, ct))?.TimeZoneId ?? "Europe/Helsinki";
        var bytes = FinanceStatementPdfRenderer.Render(data, scope, zone, DateTime.UtcNow);
        if (bytes is null) return NotFound();
        Response.Headers.CacheControl = "no-store";
        return File(bytes, "application/pdf", FinanceStatementPdfRenderer.FileName(data, scope));
    }

    /// <summary>
    /// The employee's own copy of their month as a PDF: address, date, scheduled time, paid hours and pay with VAT, without customer names.
    /// 404 when the month has no work by this person.
    /// </summary>
    [HttpGet("people/{personId:guid}/work-summary/pdf")]
    public async Task<IActionResult> WorkSummary(Guid personId, [FromQuery] string? month, [FromServices] EmployeeWorkSummaryService summaries, CancellationToken ct)
    {
        if (!TryMonth(month, out var year, out var number)) return MonthProblem();
        if (await summaries.RenderAsync(year, number, personId, ct) is not { } file) return NotFound();
        Response.Headers.CacheControl = "no-store";
        return File(file.Content, "application/pdf", file.FileName);
    }

    /// <summary>Emails the employee's work summary PDF to the email on their profile. 404 when the month has no work by this person.</summary>
    [HttpPost("people/{personId:guid}/work-summary/send")]
    [Activity("Employee", "Emailed work summary to employee")]
    public async Task<IActionResult> SendWorkSummary(Guid personId, [FromQuery] string? month, [FromServices] EmployeeWorkSummaryService summaries, CancellationToken ct)
    {
        if (!TryMonth(month, out var year, out var number)) return MonthProblem();
        try
        {
            return await summaries.SendAsync(year, number, personId, ct) is { } sent ? Ok(sent) : NotFound();
        }
        catch (EmployeeWorkSummaryEmailException e)
        {
            return Problem(title: e.Message, statusCode: StatusCodes.Status409Conflict);
        }
    }

    private static bool TryMonth(string? month, out int year, out int number)
    {
        year = number = 0;
        return month is { Length: 7 } && month[4] == '-' && int.TryParse(month[..4], out year) && int.TryParse(month[5..], out number);
    }

    private IActionResult MonthProblem() =>
        ValidationProblem(new ValidationProblemDetails(new Dictionary<string, string[]> { ["month"] = ["Choose a month as YYYY-MM, for example 2026-11."] }));
}
