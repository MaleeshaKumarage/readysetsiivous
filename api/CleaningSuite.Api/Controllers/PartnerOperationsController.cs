using CleaningSuite.Api.Activity;
using CleaningSuite.Api.Auth;
using CleaningSuite.Application.Companies;
using CleaningSuite.Application.Partners;
using CleaningSuite.Domain.Employees;
using MediatR;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;

namespace CleaningSuite.Api.Controllers;

[ApiController]
[Route("api/v1/admin/partner")]
[Route("api/v1/manager/partner")]
[Authorize(Policy = RealmRoleAuthorization.PolicyPrefix + "operations")]
[ResponseCache(NoStore = true, Location = ResponseCacheLocation.None)]
public sealed class PartnerOperationsController(PartnerService service, PartnerKeyRequestService keyRequests, IMediator mediator) : ControllerBase
{
    // The guard permits existing unbound tenant administrators, but denies all unbound managers and partners.
    private Guid Actor => (HttpContext.Items["Employee"] as Employee)?.Id ?? Guid.Empty;
    [HttpGet("requests")] public async Task<IActionResult> Requests([FromQuery] Guid? companyId, CancellationToken ct) => Ok(await service.Requests(Actor, true, companyId, ct));
    [HttpGet("quotes")] public async Task<IActionResult> Quotes(CancellationToken ct) => Ok(await service.Quotes(Actor, ct));
    [HttpGet("key-requests")] public async Task<IActionResult> KeyRequests([FromQuery] Guid? companyId, CancellationToken ct) => Ok(await keyRequests.List(Actor, true, companyId, ct));
    [Activity("KeyRequest", "Added key request")]
    [HttpPost("key-requests")] public async Task<IActionResult> CreateKeyRequest(CreateStaffKeyRequest body, CancellationToken ct) => Ok(await keyRequests.CreateForStaff(Actor, body, ct));
    [Activity("KeyRequest", "Changed key request fee")]
    [HttpPut("key-request-fee")] public async Task<IActionResult> KeyRequestFee(KeyRequestFeeInput body, CancellationToken ct) => Ok(await keyRequests.SetFee(Actor, body, ct));
    [Activity("KeyRequest", "Assigned key request")]
    [HttpPost("key-requests/{id:guid}/assignment")] public async Task<IActionResult> AssignKeyRequest(Guid id, KeyRequestAssignment body, CancellationToken ct) => Ok(await keyRequests.Assign(Actor, id, body, ct));
    [Activity("KeyRequest", "Completed key request")]
    [HttpPost("key-requests/{id:guid}/complete")] public async Task<IActionResult> CompleteKeyRequest(Guid id, CompleteKeyRequest body, CancellationToken ct) => Ok(await keyRequests.Complete(Actor, id, body, ct));
    [RequestSizeLimit(10 * 1024 * 1024 + 65536)]
    [RequestFormLimits(MultipartBodyLengthLimit = 10 * 1024 * 1024 + 65536)]
    [Activity("KeyRequest", "Added key request photo")]
    [HttpPost("key-requests/{id:guid}/photos")] public async Task<IActionResult> AddKeyRequestPhoto(Guid id, IFormFile? file, CancellationToken ct)
    {
        if (file is null || file.Length == 0) throw new FluentValidation.ValidationException([new("File", "Choose a photo to upload.")]);
        // Rejecting oversized files before reading keeps the buffer bounded at 10 MiB.
        if (file.Length > 10 * 1024 * 1024) throw new CleaningSuite.Application.Common.UploadPayloadTooLargeException("Key request photos must be 10 MiB or smaller.");
        await using var stream = file.OpenReadStream();
        using var buffer = new MemoryStream();
        await stream.CopyToAsync(buffer, ct);
        return Ok(await keyRequests.AddPhoto(Actor, id, buffer.ToArray(), ct));
    }
    [HttpGet("key-requests/{id:guid}/photos/{photoId:guid}")] public async Task<IActionResult> KeyRequestPhoto(Guid id, Guid photoId, CancellationToken ct)
    {
        var photo = await keyRequests.Photo(Actor, id, photoId, ct);
        Response.Headers["Content-Disposition"] = "attachment";
        Response.Headers["X-Content-Type-Options"] = "nosniff";
        return File(photo.Content, photo.ContentType);
    }
    [HttpGet("branches")] public async Task<IActionResult> Branches([FromQuery] Guid? companyId, CancellationToken ct) => Ok(await service.Branches(Actor, true, companyId, ct));
    [Activity("Branch", "Added partner branch")]
    [HttpPost("branches")] public async Task<IActionResult> CreateBranch(CreateBranchCommand body, CancellationToken ct) => Ok(await mediator.Send(body, ct));
    [Activity("Branch", "Edited partner branch")]
    [HttpPut("branches/{id:guid}")] public async Task<IActionResult> UpdateBranch(Guid id, UpdateBranchCommand body, CancellationToken ct) => Ok(await mediator.Send(body with { Id = id }, ct));
    [Activity("Branch", "Changed branch pricing")]
    [HttpPut("branches/{id:guid}/pricing")] public async Task<IActionResult> Price(Guid id, PartnerPricing body, CancellationToken ct) => Ok(await service.Price(Actor, id, body, ct));
    [HttpGet("change-requests")] public async Task<IActionResult> Changes(CancellationToken ct) => Ok(await service.Changes(Actor, ct));
    [Activity("PartnerRequest", "Resolved change request")]
    [HttpPost("change-requests/{id:guid}/resolve")] public async Task<IActionResult> Resolve(Guid id, PartnerResolution body, CancellationToken ct) => Ok(await service.Resolve(Actor, id, body, ct));
    [Activity("PartnerRequest", "Applied change request")]
    [HttpPost("change-requests/{id:guid}/apply")] public async Task<IActionResult> Apply(Guid id, PartnerChangeApply body, CancellationToken ct) => Ok(await service.Apply(Actor, id, body, ct));
    [Activity("Branch", "Rejected price quote")]
    [HttpPost("branches/{id:guid}/quote-rejection")] public async Task<IActionResult> RejectQuote(Guid id, PartnerQuoteRejection body, CancellationToken ct) => Ok(await service.RejectQuote(Actor, id, body, ct));
    [Activity("PartnerRequest", "Offered cleaning request to employees")]
    [HttpPost("requests/{id:guid}/offer")] public async Task<IActionResult> Offer(Guid id, PartnerOffer body, CancellationToken ct) => Ok(await service.Offer(Actor, id, body, ct));
    [Activity("PartnerRequest", "Edited cleaning request")]
    [HttpPut("requests/{id:guid}")] public async Task<IActionResult> Edit(Guid id, EditPartnerRequest body, CancellationToken ct) => Ok(await service.StaffEdit(Actor, id, body, ct));
    [Activity("PartnerRequest", "Cancelled cleaning request")]
    [HttpPost("requests/{id:guid}/cancel")] public async Task<IActionResult> Cancel(Guid id, PartnerCancellation body, CancellationToken ct) => Ok(await service.Cancel(Actor, id, body.Version, true, body.Reason, ct));
}

[ApiController]
[Route("api/v1/me/partner-offers")]
[Authorize(Policy = RealmRoleAuthorization.PolicyPrefix + "staff")]
[ResponseCache(NoStore = true, Location = ResponseCacheLocation.None)]
public sealed class PartnerOffersController(PartnerService service, CleaningSuite.Application.Shifts.BranchVisitService visits) : ControllerBase
{
    private Guid Actor => (HttpContext.Items["Employee"] as Employee)?.Id
        ?? throw new UnauthorizedAccessException("An active linked employee account is required.");
    // An employee's offers are partner bookings and staff-added visits together; both are answered the same way.
    [HttpGet] public async Task<IActionResult> Offers(CancellationToken ct) =>
        Ok((await service.Offers(Actor, ct)).Concat(await visits.Offers(Actor, ct)).ToArray());
    [Activity("PartnerRequest", "Accepted cleaning request")]
    [HttpPost("{id:guid}/accept")] public async Task<IActionResult> Accept(Guid id, PartnerAcceptance body, CancellationToken ct)
    {
        if (await visits.Accept(Actor, id, body.Version, ct) is { } visit)
            return Ok(new { visit.Id, Version = visit.OfferRevision, Status = "Accepted", LinkedShiftId = (Guid?)visit.ShiftId,
                PlannedStartUtc = (DateTime?)visit.StartUtc, PlannedEndUtc = (DateTime?)visit.EndUtc });
        var result = await service.Accept(Actor, id, body, ct);
        return Ok(new { result.Id, result.Version, result.Status, result.LinkedShiftId, result.PlannedStartUtc, result.PlannedEndUtc });
    }
    [Activity("PartnerRequest", "Declined cleaning request")]
    [HttpPost("{id:guid}/decline")] public async Task<IActionResult> Decline(Guid id, PartnerDecline body, CancellationToken ct)
    {
        if (!await visits.Decline(Actor, id, body.Version, ct)) await service.Decline(Actor, id, body, ct);
        return NoContent();
    }
}
