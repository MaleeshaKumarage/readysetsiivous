using CleaningSuite.Api.Activity;
using CleaningSuite.Api.Auth;
using CleaningSuite.Application.QualityCycle;
using MediatR;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;

namespace CleaningSuite.Api.Controllers;

[ApiController]
[Route("api/v1/admin/quality-cycle")]
[Authorize(Policy = RealmRoleAuthorization.PolicyPrefix + "admin")]
public class QualityCycleAdminController : ControllerBase
{
    private readonly IMediator _mediator;

    public QualityCycleAdminController(IMediator mediator)
    {
        _mediator = mediator;
    }

    [HttpGet("templates")]
    public async Task<IActionResult> ListTemplates(
        [FromQuery] Guid? companyId,
        [FromQuery] Guid? branchId,
        CancellationToken ct)
    {
        var result = await _mediator.Send(new ListQualityCycleTemplatesQuery(companyId, branchId), ct);
        return Ok(result);
    }

    [NoActivity]
    [HttpPost("reports/preview")]
    public async Task<IActionResult> PreviewReport([FromBody] QualityCycleReportSelection selection, CancellationToken ct) =>
        Ok(await _mediator.Send(new GetSelectedQualityCycleReportQuery(selection), ct));

    [Activity("QualityReport", "Sent quality report")]
    [HttpPost("reports/send")]
    public async Task<IActionResult> SendReport([FromBody] SendQualityCycleReportCommand command, CancellationToken ct) =>
        Ok(await _mediator.Send(command, ct));

    [Activity("QualityReport", "Resent quality report email")]
    [HttpPost("report-shares/{id:guid}/retry-email")]
    public async Task<IActionResult> RetryReportEmail(Guid id, CancellationToken ct) =>
        Ok(await _mediator.Send(new RetryQualityCycleReportEmailCommand(id), ct));

    [NoActivity]
    [HttpPost("reports/pdf")]
    public async Task<IActionResult> ReportPdf([FromBody] QualityCycleReportSelection selection, CancellationToken ct) =>
        File(await _mediator.Send(new GetSelectedQualityCycleReportPdfQuery(selection), ct), "application/pdf", "Cleaning_Quality_Report.pdf");

    [NoActivity]
    [HttpPost("reports/recipients")]
    public async Task<IActionResult> ReportRecipients([FromBody] GetQualityCycleRecipientOptionsQuery query, CancellationToken ct) =>
        Ok(await _mediator.Send(query, ct));

    [HttpGet("templates/{id:guid}")]
    public async Task<IActionResult> GetTemplate(Guid id, CancellationToken ct)
    {
        var result = await _mediator.Send(new GetQualityCycleTemplateQuery(id), ct);
        return Ok(result);
    }

    [Activity("Checklist", "Created checklist template")]
    [HttpPost("templates")]
    public async Task<IActionResult> CreateTemplate([FromBody] CreateQualityCycleTemplateCommand command, CancellationToken ct)
    {
        var result = await _mediator.Send(command, ct);
        return Ok(result);
    }

    [Activity("Checklist", "Edited checklist template")]
    [HttpPut("templates/{id:guid}")]
    public async Task<IActionResult> UpdateTemplate(Guid id, [FromBody] UpdateQualityCycleTemplateCommand command, CancellationToken ct)
    {
        command = command with { Id = id };
        var result = await _mediator.Send(command, ct);
        return Ok(result);
    }

    [Activity("Checklist", "Reactivated checklist template")]
    [HttpPost("templates/{id:guid}/reactivate")]
    public async Task<IActionResult> ReactivateTemplate(Guid id, CancellationToken ct)
    {
        await _mediator.Send(new SetQualityCycleTemplateActiveCommand(id, true), ct);
        return NoContent();
    }

    [Activity("Checklist", "Deactivated checklist template")]
    [HttpPost("templates/{id:guid}/deactivate")]
    public async Task<IActionResult> DeactivateTemplate(Guid id, CancellationToken ct)
    {
        await _mediator.Send(new SetQualityCycleTemplateActiveCommand(id, false), ct);
        return NoContent();
    }

    [Activity("Checklist", "Deleted checklist template")]
    [HttpDelete("templates/{id:guid}")]
    public async Task<IActionResult> DeleteTemplate(Guid id, CancellationToken ct)
    {
        await _mediator.Send(new DeleteQualityCycleTemplateCommand(id), ct);
        return NoContent();
    }

    [HttpGet("forms")]
    public async Task<IActionResult> ListForms(
        [FromQuery] Guid? shiftId,
        [FromQuery] DateTime? from,
        [FromQuery] DateTime? to,
        CancellationToken ct)
    {
        var result = await _mediator.Send(new ListQualityCycleFormsQuery(shiftId, from, to), ct);
        return Ok(result);
    }

    [HttpGet("summary-pdf")]
    public async Task<IActionResult> DownloadSummaryPdf(
        [FromQuery] Guid shiftId,
        [FromQuery] int year,
        [FromQuery] int month,
        CancellationToken ct)
    {
        var pdfBytes = await _mediator.Send(new GetQualityCycleSummaryPdfQuery(shiftId, year, month), ct);
        var fileName = $"QualityCycle_Summary_{shiftId}_{year}_{month:D2}.pdf";
        return File(pdfBytes, "application/pdf", fileName);
    }

    [HttpGet("monthly-summary")]
    public async Task<IActionResult> MonthlySummary([FromQuery] int year, [FromQuery] int month,
        [FromQuery] Guid? companyId, [FromQuery] Guid? branchId, [FromQuery] Guid? shiftId, CancellationToken ct) =>
        Ok(await _mediator.Send(new GetQualityCycleMonthlyReportQuery(year, month, companyId, branchId, shiftId), ct));

    [HttpGet("branch-summary-pdf")]
    public async Task<IActionResult> BranchSummaryPdf([FromQuery] Guid branchId, [FromQuery] int year,
        [FromQuery] int month, CancellationToken ct) =>
        File(await _mediator.Send(new GetQualityCycleBranchPdfQuery(year, month, branchId), ct),
            "application/pdf", $"QualityCycle_Branch_{branchId}_{year}_{month:D2}.pdf");
    [Activity("QualityReport", "Shared quality report")]
    [HttpPost("report-shares")]
    public async Task<IActionResult> ShareReport([FromBody] CreateQualityCycleReportShareCommand command, CancellationToken ct) =>
        Ok(await _mediator.Send(command, ct));
    [HttpGet("report-shares")]
    public async Task<IActionResult> ListReportShares(CancellationToken ct) => Ok(await _mediator.Send(new ListQualityCycleReportSharesQuery(), ct));
    [Activity("QualityReport", "Stopped sharing quality report")]
    [HttpDelete("report-shares/{id:guid}")]
    public async Task<IActionResult> RevokeReportShare(Guid id, CancellationToken ct) {
        await _mediator.Send(new RevokeQualityCycleReportShareCommand(id), ct); return NoContent();
    }
}
