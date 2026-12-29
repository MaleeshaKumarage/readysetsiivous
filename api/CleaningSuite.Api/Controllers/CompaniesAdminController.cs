using CleaningSuite.Api.Activity;
using CleaningSuite.Api.Auth;
using CleaningSuite.Application.Companies;
using MediatR;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.OutputCaching;
using Microsoft.Extensions.Logging;

namespace CleaningSuite.Api.Controllers;

[ApiController]
[Route("api/v1/admin/companies")]
[Authorize(Policy = RealmRoleAuthorization.PolicyPrefix + "admin")]
public class CompaniesAdminController : ControllerBase
{
    private const int MaxTake = 200;
    // The company list is cached for 30 seconds; every change to companies or their shifts and places evicts it so reloads never show stale rows.
    private const string CompaniesCacheTag = "companies";
    // Shift lists are cached too, so a cleanup that removes shifts or places must evict them.
    private const string ShiftsCacheTag = "shifts";

    private readonly IMediator _mediator;
    private readonly IOutputCacheStore _outputCache;
    private readonly ILogger<CompaniesAdminController> _logger;

    public CompaniesAdminController(IMediator mediator, IOutputCacheStore outputCache, ILogger<CompaniesAdminController> logger)
    {
        _mediator = mediator;
        _outputCache = outputCache;
        _logger = logger;
    }

    // Runs after a change has been committed. A cache that cannot be evicted must not turn the successful change into an error
    // the client might retry; it is logged, and the cache entries expire on their own.
    private async Task EvictAfterChangeAsync()
    {
        try
        {
            await EvictCompanyCachesAsync();
            await _outputCache.EvictByTagAsync(ShiftsCacheTag, CancellationToken.None);
        }
        catch (Exception error)
        {
            _logger.LogWarning(error, "Cache eviction failed after a company change was committed.");
        }
    }

    // Eviction uses CancellationToken.None: a client that disconnects after a commit must not leave the cache stale.
    private ValueTask EvictCompanyCachesAsync() => _outputCache.EvictByTagAsync(CompaniesCacheTag, CancellationToken.None);

    [HttpGet]
    [OutputCache(Duration = 30, Tags = new[] { CompaniesCacheTag })]
    public async Task<IActionResult> List(
        [FromQuery] string? search,
        [FromQuery] int skip = 0,
        [FromQuery] int take = 50,
        [FromQuery] string? status = null,
        CancellationToken ct = default)
    {
        var normalizedStatus = (status ?? "all").Trim().ToLowerInvariant();
        if (normalizedStatus is not ("all" or "active" or "inactive"))
        {
            return BadRequest(new { error = "status must be all, active or inactive." });
        }

        skip = Math.Max(0, skip);
        take = Math.Clamp(take, 1, MaxTake);
        var result = await _mediator.Send(new ListCompaniesQuery(search, skip, take, normalizedStatus), ct);
        return Ok(result);
    }

    [HttpGet("summary")]
    public async Task<IActionResult> Summary(CancellationToken ct = default)
    {
        var result = await _mediator.Send(new CompanySummaryQuery(), ct);
        return Ok(result);
    }

    [HttpGet("{id:guid}")]
    public async Task<IActionResult> Get(Guid id, CancellationToken ct)
    {
        var result = await _mediator.Send(new GetCompanyQuery(id), ct);
        return Ok(result);
    }

    [Activity("Company", "Created company")]
    [HttpPost]
    public async Task<IActionResult> Create([FromBody] CreateCompanyCommand command, CancellationToken ct)
    {
        var result = await _mediator.Send(command, ct);
        await EvictCompanyCachesAsync();
        return CreatedAtAction(nameof(Get), new { id = result.Id }, result);
    }

    [Activity("Company", "Edited company")]
    [HttpPut("{id:guid}")]
    public async Task<IActionResult> Update(Guid id, [FromBody] UpdateCompanyCommand command, CancellationToken ct)
    {
        var result = await _mediator.Send(command with { Id = id }, ct);
        await EvictCompanyCachesAsync();
        return Ok(result);
    }

    [Activity("Company", "Changed key request fee")]
    [HttpPut("{id:guid}/key-request-fee")]
    public async Task<IActionResult> SetKeyRequestFee(Guid id, [FromBody] CompanyKeyRequestFeeBody body, CancellationToken ct)
    {
        var result = await _mediator.Send(new SetCompanyKeyRequestFeeCommand(id, body.FeeNet), ct);
        await EvictCompanyCachesAsync();
        return Ok(result);
    }

    [Activity("Company", "Changed deep cleaning price")]
    [HttpPut("{id:guid}/deep-cleaning-price")]
    public async Task<IActionResult> SetDeepCleaningPrice(Guid id, [FromBody] CompanyDeepCleaningPriceBody body, CancellationToken ct)
    {
        var result = await _mediator.Send(new SetCompanyDeepCleaningPriceCommand(id, body.PriceNet), ct);
        await EvictCompanyCachesAsync();
        return Ok(result);
    }

    [Activity("Company", "Changed super deep cleaning price")]
    [HttpPut("{id:guid}/super-deep-cleaning-price")]
    public async Task<IActionResult> SetSuperDeepCleaningPrice(Guid id, [FromBody] CompanyDeepCleaningPriceBody body, CancellationToken ct)
    {
        var result = await _mediator.Send(new SetCompanySuperDeepCleaningPriceCommand(id, body.PriceNet), ct);
        await EvictCompanyCachesAsync();
        return Ok(result);
    }

    [Activity("Company", "Deactivated company")]
    [HttpPost("{id:guid}/deactivate")]
    public async Task<IActionResult> Deactivate(Guid id, CancellationToken ct)
    {
        await _mediator.Send(new DeactivateCompanyCommand(id), ct);
        await EvictCompanyCachesAsync();
        return NoContent();
    }

    [Activity("Company", "Reactivated company")]
    [HttpPost("{id:guid}/reactivate")]
    public async Task<IActionResult> Reactivate(Guid id, CancellationToken ct)
    {
        await _mediator.Send(new ReactivateCompanyCommand(id), ct);
        await EvictCompanyCachesAsync();
        return NoContent();
    }

    [Activity("Company", "Deleted company")]
    [HttpDelete("{id:guid}")]
    public async Task<IActionResult> Delete(Guid id, CancellationToken ct)
    { await _mediator.Send(new DeleteCompanyCommand(id), ct); await EvictCompanyCachesAsync(); return NoContent(); }

    [Activity("Company", "Cleared company's related records")]
    [HttpPost("{id:guid}/clear-related")]
    public async Task<IActionResult> ClearRelated(Guid id, [FromQuery] bool deleteSignedAgreements, CancellationToken ct)
    {
        try
        {
            var result = await _mediator.Send(new ClearCompanyRelatedCommand(id, deleteSignedAgreements), ct);
            return Ok(result);
        }
        finally
        {
            // Runs on failure too: a clear that stopped part way has already removed some shifts and places.
            await EvictAfterChangeAsync();
        }
    }

    [HttpGet("{id:guid}/removal-summary")]
    public async Task<IActionResult> RemovalSummary(Guid id, CancellationToken ct)
        => Ok(await _mediator.Send(new RemoveCompanySummaryQuery(id), ct));

    [Activity("Company", "Removed company")]
    [HttpPost("{id:guid}/remove")]
    public async Task<IActionResult> Remove(Guid id, [FromBody] RemoveCompanyRequest? body, CancellationToken ct)
    {
        if (body is null) return BadRequest(new ProblemDetails { Title = "Removal options are required." });
        try
        {
            var result = await _mediator.Send(new RemoveCompanyCommand(id, body.Branches, body.Shifts, body.Invoices, body.ConfirmPaidInvoices), ct);
            return Ok(result);
        }
        finally
        {
            // Runs on failure too: a removal that stopped part way has already removed some records.
            await EvictAfterChangeAsync();
        }
    }

    [Activity("Branch", "Reactivated branch")]
    [HttpPost("branches/{branchId:guid}/reactivate")]
    public async Task<IActionResult> ReactivateBranch(Guid branchId, CancellationToken ct)
    {
        await _mediator.Send(new ReactivateBranchCommand(branchId), ct);
        await EvictCompanyCachesAsync();
        return NoContent();
    }

    [Activity("Branch", "Deleted branch")]
    [HttpDelete("branches/{branchId:guid}")]
    public async Task<IActionResult> DeleteBranch(Guid branchId, CancellationToken ct)
    { await _mediator.Send(new DeleteBranchCommand(branchId), ct); await EvictCompanyCachesAsync(); return NoContent(); }

    [Activity("Branch", "Added branch")]
    [HttpPost("{companyId:guid}/branches")]
    public async Task<IActionResult> CreateBranch(Guid companyId, [FromBody] CreateBranchCommand command, CancellationToken ct)
    {
        var result = await _mediator.Send(command with { CompanyId = companyId }, ct);
        await EvictCompanyCachesAsync();
        return Ok(result);
    }

    [Activity("Branch", "Edited branch")]
    [HttpPut("branches/{branchId:guid}")]
    public async Task<IActionResult> UpdateBranch(Guid branchId, [FromBody] UpdateBranchCommand command, CancellationToken ct)
    {
        var result = await _mediator.Send(command with { Id = branchId }, ct);
        await EvictCompanyCachesAsync();
        return Ok(result);
    }

    [Activity("Branch", "Deactivated branch")]
    [HttpPost("branches/{branchId:guid}/deactivate")]
    public async Task<IActionResult> DeactivateBranch(Guid branchId, CancellationToken ct)
    {
        await _mediator.Send(new DeactivateBranchCommand(branchId), ct);
        await EvictCompanyCachesAsync();
        return NoContent();
    }
}

public record RemoveCompanyRequest(bool Branches, bool Shifts, bool Invoices, bool ConfirmPaidInvoices);

public record CompanyKeyRequestFeeBody(decimal? FeeNet);
public record CompanyDeepCleaningPriceBody(decimal? PriceNet);
