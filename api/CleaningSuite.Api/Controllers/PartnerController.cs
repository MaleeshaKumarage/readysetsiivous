using CleaningSuite.Api.Activity;
using CleaningSuite.Api.Auth;
using CleaningSuite.Application.Common;
using CleaningSuite.Application.Partners;
using CleaningSuite.Domain.Employees;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;

namespace CleaningSuite.Api.Controllers;

[ApiController]
[Route("api/v1/partner")]
[Authorize(Policy = RealmRoleAuthorization.PolicyPrefix + "partner")]
[ResponseCache(NoStore = true, Location = ResponseCacheLocation.None)]
public sealed class PartnerController(PartnerService service, PartnerKeyRequestService keyRequests) : ControllerBase
{
    private Guid Actor => (HttpContext.Items["Employee"] as Employee)?.Id
        ?? throw new UnauthorizedAccessException("A verified partner account is required.");
    [HttpGet("me")] public async Task<IActionResult> Me(CancellationToken ct) => Ok(await service.Me(Actor, ct));
    [HttpGet("branches")] public async Task<IActionResult> Branches(CancellationToken ct) => Ok(await service.Branches(Actor, false, null, ct));
    [Activity("Branch", "Added branch")]
    [HttpPost("branches")] public async Task<IActionResult> CreateBranch(CreatePartnerBranch body, CancellationToken ct) => Ok(await service.CreateBranch(Actor, body, ct));
    [Activity("Branch", "Edited branch")]
    [HttpPut("branches/{id:guid}")] public async Task<IActionResult> UpdateBranch(Guid id, CreatePartnerBranch body, CancellationToken ct) => Ok(await service.UpdateBranch(Actor, id, body, ct));
    [Activity("Branch", "Asked for a price quote")]
    [HttpPost("branches/{id:guid}/quote-request")] public async Task<IActionResult> Quote(Guid id, CancellationToken ct) => Ok(await service.Quote(Actor, id, ct));
    [Activity("Branch", "Withdrew price quote request")]
    [HttpPost("branches/{id:guid}/quote-request/withdraw")] public async Task<IActionResult> WithdrawQuote(Guid id, CancellationToken ct) => Ok(await service.WithdrawQuote(Actor, id, ct));
    [Activity("Branch", "Asked to change branch")]
    [HttpPost("branches/{id:guid}/change-requests")] public async Task<IActionResult> PropertyChange(Guid id, PartnerMessage body, CancellationToken ct) => Ok(await service.Change(Actor, id, true, body, ct));
    [HttpGet("requests")] public async Task<IActionResult> Requests(CancellationToken ct) => Ok(await service.Requests(Actor, false, null, ct));
    [HttpGet("change-requests")] public async Task<IActionResult> Changes(CancellationToken ct) => Ok(await service.OwnChanges(Actor, ct));
    [HttpGet("requests/{id:guid}")] public async Task<IActionResult> Get(Guid id, CancellationToken ct) => Ok(await service.Get(Actor, id, ct));
    [HttpGet("requests/{id:guid}/completion")] public async Task<IActionResult> Completion(Guid id, CancellationToken ct) => Ok(await service.Completion(Actor, id, ct));
    [Activity("PartnerRequest", "Sent cleaning request")]
    [HttpPost("requests")] public async Task<IActionResult> Create(CreatePartnerRequest body, CancellationToken ct) => Ok(await service.Create(Actor, body, ct));
    [Activity("PartnerRequest", "Edited cleaning request")]
    [HttpPut("requests/{id:guid}")] public async Task<IActionResult> Edit(Guid id, EditPartnerRequest body, CancellationToken ct) => Ok(await service.Edit(Actor, id, body, ct));
    [Activity("PartnerRequest", "Cancelled cleaning request")]
    [HttpPost("requests/{id:guid}/cancel")] public async Task<IActionResult> Cancel(Guid id, PartnerCancellation body, CancellationToken ct) => Ok(await service.Cancel(Actor, id, body.Version, false, body.Reason, ct));
    [Activity("PartnerRequest", "Asked to change cleaning request")]
    [HttpPost("requests/{id:guid}/change-requests")] public async Task<IActionResult> Change(Guid id, PartnerRequestChange body, CancellationToken ct) => Ok(await service.RequestChange(Actor, id, body, ct));
    [HttpGet("settings")] public async Task<IActionResult> Settings(CancellationToken ct) => Ok(await service.Settings(Actor, ct));
    [Activity("Partner", "Changed partner settings")]
    [HttpPut("settings")] public async Task<IActionResult> UpdateSettings(PartnerSettingsInput body, CancellationToken ct) => Ok(await service.UpdateSettings(Actor, body, ct));
    [HttpGet("shifts")] public async Task<IActionResult> Shifts(CancellationToken ct) => Ok(await service.CompanyShifts(Actor, ct));
    [HttpGet("key-requests")] public async Task<IActionResult> KeyRequests(CancellationToken ct) => Ok(await keyRequests.List(Actor, false, null, ct));
    [HttpGet("key-requests/{id:guid}/photos/{photoId:guid}")] public async Task<IActionResult> KeyRequestPhoto(Guid id, Guid photoId, CancellationToken ct)
    {
        var photo = await keyRequests.PartnerPhoto(Actor, id, photoId, ct);
        Response.Headers["Content-Disposition"] = "attachment";
        Response.Headers["X-Content-Type-Options"] = "nosniff";
        return File(photo.Content, photo.ContentType);
    }
    [Activity("KeyRequest", "Sent key request")]
    [HttpPost("key-requests")] public async Task<IActionResult> CreateKeyRequest(CreatePartnerKeyRequest body, CancellationToken ct) => Ok(await keyRequests.Create(Actor, body, ct));
    [Activity("KeyRequest", "Cancelled key request")]
    [HttpPost("key-requests/{id:guid}/cancel")] public async Task<IActionResult> CancelKeyRequest(Guid id, PartnerCancellation body, CancellationToken ct) => Ok(await keyRequests.Cancel(Actor, id, body.Version, body.Reason, ct));
}
