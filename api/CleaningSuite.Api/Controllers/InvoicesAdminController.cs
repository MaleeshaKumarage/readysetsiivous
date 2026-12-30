using CleaningSuite.Api.Activity;
using CleaningSuite.Api.Auth;
using CleaningSuite.Application.Access;
using CleaningSuite.Application.Invoicing.Commands;
using CleaningSuite.Application.Invoicing;
using CleaningSuite.Application.Invoicing.Queries;
using CleaningSuite.Infrastructure.Invoicing;
using MediatR;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;

namespace CleaningSuite.Api.Controllers;

/// <summary>Invoicing for the tenant admin.</summary>
[ApiController]
[Route("api/v1/admin/invoices")]
[Authorize(Policy = RealmRoleAuthorization.PolicyPrefix + "admin")]
public class InvoicesAdminController : ControllerBase
{
    private readonly IMediator _mediator;

    public InvoicesAdminController(IMediator mediator) => _mediator = mediator;

    [HttpGet("issuer")]
    public async Task<IActionResult> Issuer([FromServices] ShiftBillingSettingsService billing, CancellationToken ct) =>
        Ok(await billing.GetIssuerAsync(ct));

    [Activity("Invoice", "Saved invoice issuer details")]
    [HttpPut("issuer")]
    public async Task<IActionResult> SaveIssuer([FromBody] InvoiceIssuerSettings settings,
        [FromServices] ShiftBillingSettingsService billing, CancellationToken ct) => Ok(await billing.SaveIssuerAsync(settings, ct));

    [NoActivity]
    [HttpPost("shift-preview")]
    public async Task<IActionResult> PreviewShifts([FromBody] ShiftInvoiceRequest request,
        [FromServices] ShiftInvoiceService service, CancellationToken ct)
    {
        var preview = await service.PreviewAsync(request, ct);
        return Ok(AdminResponses.Invoice(preview.Invoice) with { PreviewToken = preview.PreviewToken,
            UnstartedVisits = preview.UnstartedVisits?.Select(u => new UnstartedVisitResponse(u.ShiftId, u.ShiftName, u.StartUtc, u.EndUtc, u.Included)).ToArray(),
            DroppedDiscountKeys = preview.DroppedDiscountKeys });
    }

    [Activity("Invoice", "Issued work order invoice")]
    [HttpPost("shifts")]
    public async Task<IActionResult> IssueShifts([FromBody] ShiftInvoiceRequest request,
        [FromServices] ShiftInvoiceService service, CancellationToken ct) =>
        StatusCode(StatusCodes.Status201Created, AdminResponses.Invoice(await service.IssueAsync(request, ct)));

    [HttpGet]
    public async Task<IActionResult> List(
        [FromQuery] string? status, [FromQuery] DateTime? fromUtc, [FromQuery] Guid? companyId, CancellationToken ct)
    {
        var invoices = await _mediator.Send(new ListInvoicesQuery(status, fromUtc, companyId), ct);
        return Ok(invoices.Select(AdminResponses.Invoice).ToArray());
    }

    [NoActivity]
    [HttpPost("manual-preview")]
    public async Task<IActionResult> PreviewManual([FromBody] ManualInvoiceRequest request,
        [FromServices] ManualInvoiceService service, CancellationToken ct)
    {
        var preview = await service.PreviewAsync(request, ct);
        return Ok(AdminResponses.Invoice(preview.Invoice) with { PreviewToken = preview.PreviewToken });
    }

    [Activity("Invoice", "Issued manual invoice")]
    [HttpPost("manual")]
    public async Task<IActionResult> IssueManual([FromBody] ManualInvoiceRequest request,
        [FromServices] ManualInvoiceService service, CancellationToken ct) =>
        StatusCode(StatusCodes.Status201Created, AdminResponses.Invoice(await service.IssueAsync(request, ct)));

    [Authorize(Policy = RealmRoleAuthorization.PolicyPrefix + "admin")]
    [Activity("Invoice", "Created invoice")]
    [HttpPost]
    public async Task<IActionResult> Create([FromBody] CreateInvoiceBody body, CancellationToken ct)
    {
        var id = await _mediator.Send(new CreateInvoiceCommand(body.BookingId), ct);
        return StatusCode(StatusCodes.Status201Created, new { id });
    }

    [HttpGet("{id:guid}")]
    public async Task<IActionResult> Detail(Guid id, CancellationToken ct)
    {
        var invoice = await _mediator.Send(new GetInvoiceQuery(id), ct);
        return invoice is null ? NotFound() : Ok(AdminResponses.Invoice(invoice));
    }

    [Authorize(Policy = RealmRoleAuthorization.PolicyPrefix + "admin")]
    [Activity("Invoice", "Marked invoice paid")]
    [HttpPost("{id:guid}/mark-paid")]
    public async Task<IActionResult> MarkPaid(
        Guid id, [FromBody] MarkPaidBody body, CancellationToken ct)
    {
        await _mediator.Send(new MarkInvoicePaidCommand(id, body.PaidAtUtc), ct);
        return NoContent();
    }

    [Authorize(Policy = RealmRoleAuthorization.PolicyPrefix + "admin")]
    [Activity("Invoice", "Voided invoice")]
    [HttpPost("{id:guid}/void")]
    public async Task<IActionResult> Void(Guid id, CancellationToken ct)
    {
        await _mediator.Send(new VoidInvoiceCommand(id), ct);
        return NoContent();
    }

    /// <summary>PDF rendered from stored snapshots, deterministic and regenerable.</summary>
    [HttpGet("{id:guid}/pdf")]
    public async Task<IActionResult> Pdf(Guid id, CancellationToken ct)
    {
        var invoice = await _mediator.Send(new GetInvoiceQuery(id), ct);
        if (invoice is null)
            return NotFound(new { title = "Invoice not found", status = 404, detail = CleaningSuite.Application.Invoicing.Commands.InvoiceNotFoundException.GuidanceText });

        var bytes = InvoicePdfRenderer.Render(invoice);
        return File(bytes, "application/pdf", $"invoice-{invoice.InvoiceNumber}.pdf");
    }
}

public record CreateInvoiceBody(Guid BookingId);
public record MarkPaidBody(DateTime PaidAtUtc);
