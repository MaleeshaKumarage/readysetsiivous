using CleaningSuite.Application.Agreements;
using CleaningSuite.Application.Tenants;
using CleaningSuite.Domain.Agreements;
using MediatR;

namespace CleaningSuite.Application.Agreements.Queries;

public record AgreementListItemDto(Guid Id, string Title, string Code, string Status, bool IsActive, int SignerCount, int SignedCount, DateTime CreatedUtc, bool HasSignedEvidence = false);
public record SignerDto(Guid Id, string Name, string Email, string Status, string Token);
public record AgreementDetailDto(Guid Id, string Title, string Code, string Status, bool IsActive, IReadOnlyList<SignerDto> Signers, DateTime CreatedUtc, DateTime? CompletedUtc)
{
    public static AgreementDetailDto From(Agreement a) => new(
        a.Id, a.Title, a.Code, a.Status, a.IsActive,
        a.Signers.Select(s => new SignerDto(s.Id, s.Name, s.Email, s.Status, s.Token)).ToList(),
        a.CreatedUtc, a.CompletedUtc);

    // The Signers dialog shows "signed/total"; the detail carries the same counts as the list.
    public int SignerCount => Signers.Count;
    public int SignedCount => Signers.Count(s => s.Status == Signer.StatusSigned);
}

public record ListAgreementsQuery : IRequest<IReadOnlyList<AgreementListItemDto>>;

public class ListAgreementsHandler : IRequestHandler<ListAgreementsQuery, IReadOnlyList<AgreementListItemDto>>
{
    private readonly ITenantContext _context;
    private readonly IAgreementRepository _repo;
    public ListAgreementsHandler(ITenantContext context, IAgreementRepository repo) { _context = context; _repo = repo; }

    public async Task<IReadOnlyList<AgreementListItemDto>> Handle(ListAgreementsQuery request, CancellationToken ct)
    {
        var list = await _repo.ListAsync(_context.TenantId, ct);
        return list.Select(a => new AgreementListItemDto(a.Id, a.Title, a.Code, a.Status, a.IsActive,
            a.Signers.Count, a.Signers.Count(s => s.Status == Signer.StatusSigned), a.CreatedUtc, a.HasSignedEvidence)).ToList();
    }
}

public record AgreementSummaryDto(Guid Id, string Title, string Code, string Status, bool IsActive, int SignerCount, int SignedCount, DateTime CreatedUtc, bool HasSignedEvidence, Guid CompanyId, string? CompanyName,
    Guid? EmployeeId = null, string? EmployeeName = null);

/// <summary>
/// Agreement summaries with the other party's name; a missing company (legacy association) or a removed employee is named
/// rather than dropped. Company agreements by default; employee agreements when <see cref="Employees"/> is set or an
/// <see cref="EmployeeId"/> is given.
/// </summary>
public record ListAgreementSummariesQuery(Guid? CompanyId = null, Guid? EmployeeId = null, bool Employees = false) : IRequest<IReadOnlyList<AgreementSummaryDto>>;

public class ListAgreementSummariesHandler : IRequestHandler<ListAgreementSummariesQuery, IReadOnlyList<AgreementSummaryDto>>
{
    private readonly ITenantContext _context;
    private readonly IAgreementRepository _repo;
    private readonly CleaningSuite.Application.Companies.ICompanyRepository _companies;
    private readonly CleaningSuite.Application.Employees.IEmployeeRepository? _employees;
    public ListAgreementSummariesHandler(ITenantContext context, IAgreementRepository repo, CleaningSuite.Application.Companies.ICompanyRepository companies,
        CleaningSuite.Application.Employees.IEmployeeRepository? employees = null) { _context = context; _repo = repo; _companies = companies; _employees = employees; }

    public async Task<IReadOnlyList<AgreementSummaryDto>> Handle(ListAgreementSummariesQuery request, CancellationToken ct)
    {
        var list = await _repo.ListAsync(_context.TenantId, ct);
        if (request.EmployeeId is Guid employeeId) return await EmployeeSummaries(list.Where(a => a.EmployeeId == employeeId).ToList(), ct);
        if (request.Employees) return await EmployeeSummaries(list.Where(a => a.EmployeeId is not null).ToList(), ct);
        list = list.Where(a => a.EmployeeId is null).ToList();
        if (request.CompanyId is Guid companyId) list = list.Where(a => a.CompanyId == companyId).ToList();
        var names = new Dictionary<Guid, string>();
        foreach (var id in list.Select(a => a.CompanyId).Distinct())
        {
            var company = await _companies.GetAsync(id, ct);
            names[id] = company?.Name is { Length: > 0 } name ? name : "Unknown customer";
        }
        return list.Select(a => new AgreementSummaryDto(a.Id, a.Title, a.Code, a.Status, a.IsActive,
            a.Signers.Count, a.Signers.Count(s => s.Status == Signer.StatusSigned), a.CreatedUtc, a.HasSignedEvidence,
            a.CompanyId, names[a.CompanyId])).ToList();
    }

    private async Task<IReadOnlyList<AgreementSummaryDto>> EmployeeSummaries(IReadOnlyList<Agreement> list, CancellationToken ct)
    {
        var names = new Dictionary<Guid, string>();
        foreach (var id in list.Select(a => a.EmployeeId!.Value).Distinct())
        {
            var employee = _employees is null ? null : await _employees.GetByIdAsync(id, ct);
            var name = employee is null ? "" : $"{employee.FirstName} {employee.LastName}".Trim();
            names[id] = name.Length > 0 ? name : "Removed employee";
        }
        return list.Select(a => new AgreementSummaryDto(a.Id, a.Title, a.Code, a.Status, a.IsActive,
            a.Signers.Count, a.Signers.Count(s => s.Status == Signer.StatusSigned), a.CreatedUtc, a.HasSignedEvidence,
            Guid.Empty, null, a.EmployeeId, names[a.EmployeeId!.Value])).ToList();
    }
}

public record GetAgreementQuery(Guid Id) : IRequest<AgreementDetailDto?>;

public class GetAgreementHandler : IRequestHandler<GetAgreementQuery, AgreementDetailDto?>
{
    private readonly ITenantContext _context;
    private readonly IAgreementRepository _repo;
    public GetAgreementHandler(ITenantContext context, IAgreementRepository repo) { _context = context; _repo = repo; }

    public async Task<AgreementDetailDto?> Handle(GetAgreementQuery request, CancellationToken ct)
    {
        var a = await _repo.GetAsync(_context.TenantId, request.Id, ct);
        return a is null ? null : AgreementDetailDto.From(a);
    }
}

public record PublicAgreementDto(string Title, string Status, bool Active, int TotalSigners, int SignedCount, bool Completed, bool Signed);

public record GetPublicAgreementQuery(string Token) : IRequest<PublicAgreementDto?>;

public class GetPublicAgreementHandler : IRequestHandler<GetPublicAgreementQuery, PublicAgreementDto?>
{
    private readonly ITenantContext _context;
    private readonly IAgreementRepository _repo;
    public GetPublicAgreementHandler(ITenantContext context, IAgreementRepository repo) { _context = context; _repo = repo; }

    public async Task<PublicAgreementDto?> Handle(GetPublicAgreementQuery request, CancellationToken ct)
    {
        var a = await _repo.FindBySignerTokenAsync(_context.TenantId, request.Token, ct);
        if (a is null) return null;
        return new PublicAgreementDto(a.Title, a.Status, a.IsActive, a.Signers.Count,
            a.Signers.Count(s => s.Status == Signer.StatusSigned),
            a.Status == Agreement.StatusCompleted,
            a.Signers.FirstOrDefault(s => s.Token == request.Token)?.Status == Signer.StatusSigned);
    }
}

public record GetAgreementFileQuery(string Token) : IRequest<string?>;

public class GetAgreementFileHandler : IRequestHandler<GetAgreementFileQuery, string?>
{
    private readonly ITenantContext _context;
    private readonly IAgreementRepository _repo;
    public GetAgreementFileHandler(ITenantContext context, IAgreementRepository repo) { _context = context; _repo = repo; }

    public async Task<string?> Handle(GetAgreementFileQuery request, CancellationToken ct)
    {
        var a = await _repo.FindBySignerTokenAsync(_context.TenantId, request.Token, ct);
        if (a is null) return null;
        // A cancelled agreement revokes public viewing for every signer. The stored files stay
        // on the record, and the admin document endpoint still serves them.
        if (a.Status == Agreement.StatusCancelled) return null;

        var signer = a.Signers.FirstOrDefault(s => s.Token == request.Token);
        // A deactivated agreement blocks unsigned signers; those who already signed may
        // still view the document.
        if (!a.IsActive && signer?.Status != Signer.StatusSigned) return null;

        return a.Status == Agreement.StatusCompleted
            ? a.SignedPdfPath
            : a.OriginalPdfPath;
    }
}

public record GetAgreementDocumentPathQuery(Guid Id) : IRequest<string?>;

public class GetAgreementDocumentPathHandler : IRequestHandler<GetAgreementDocumentPathQuery, string?>
{
    private readonly ITenantContext _context;
    private readonly IAgreementRepository _repo;
    public GetAgreementDocumentPathHandler(ITenantContext context, IAgreementRepository repo) { _context = context; _repo = repo; }

    public async Task<string?> Handle(GetAgreementDocumentPathQuery request, CancellationToken ct)
    {
        var a = await _repo.GetAsync(_context.TenantId, request.Id, ct);
        if (a is null) return null;
        return a.Status == Agreement.StatusCompleted ? a.SignedPdfPath : a.OriginalPdfPath;
    }
}
