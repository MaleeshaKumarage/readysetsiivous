using CleaningSuite.Application.Common;
using CleaningSuite.Application.Partners;
using CleaningSuite.Domain.Partners;
using Marten;
using CleaningSuite.Application.Agreements;
using CleaningSuite.Application.Invoicing;
using CleaningSuite.Domain.Invoicing;
using CleaningSuite.Application.QualityCycle;
using CleaningSuite.Application.Shifts;
using CleaningSuite.Application.Tenants;
using CleaningSuite.Domain.Companies;
using CleaningSuite.Domain.Shifts;
using FluentValidation;
using MediatR;
using System.Text.Json.Serialization;

namespace CleaningSuite.Application.Companies;

public record CompanyDto(
    Guid Id,
    string BusinessId,
    string Name,
    string? ContactName,
    string? ContactEmail,
    string? ContactPhone,
    string? Notes,
    bool IsActive,
    bool IsPartnerEnabled = false,
    bool IsQualityCycleEnabled = false,
    Guid? QualityCycleTemplateId = null,
    decimal? KeyRequestFeeNet = null,
    decimal? DeepCleaningPriceNet = null,
    decimal? SuperDeepCleaningPriceNet = null);

public record BranchDto(
    Guid Id,
    Guid CompanyId,
    string Name,
    string? Street,
    string? PostalCode,
    string? City,
    string? Country,
    string? ContactPhone,
    bool IsActive,
    string? ContactEmail = null,
    int? RoomCount = null, int? BedCount = null, decimal? PriceNet = null,
    decimal? VatRatePercent = null, int? EstimatedDurationMinutes = null,
    int PricingVersion = 0, bool PricingReady = false, DateTime? QuoteRequestedUtc = null,
    DateTime? QuoteRejectedUtc = null, string? QuoteRejectionReason = null, IReadOnlyList<BranchPriceVersion>? PriceVersions = null, int? SizeM2 = null,
    // What one partner cleaning costs (null for a monthly fee) and how the property is priced: PerOccurrence, Hourly or Monthly.
    decimal? CleaningPriceNet = null, string? PricingMode = null,
    // The company's deep and super deep cleaning prices, excl. VAT, when the property is listed for a partner. Null when none is set.
    decimal? DeepCleaningPriceNet = null, decimal? SuperDeepCleaningPriceNet = null);

public record CompanyDetailDto(CompanyDto Company, IReadOnlyList<BranchDto> Branches);

public interface ICompanyRepository
{
    Task<Company?> GetAsync(Guid id, CancellationToken ct = default);
    Task<(IReadOnlyList<Company> Items, int Total)> ListAsync(string? search, int skip, int take, CancellationToken ct = default);
    Task<(IReadOnlyList<Company> Items, int Total)> ListByStatusAsync(string? search, string status, int skip, int take, CancellationToken ct = default);
    Task<CompanyCounts> CountByStatusAsync(CancellationToken ct = default);
    Task SaveAsync(Company company, CancellationToken ct = default);
    Task DeleteAsync(Guid id, CancellationToken ct = default);
}

public interface IBranchRepository
{
    Task<Branch?> GetAsync(Guid id, CancellationToken ct = default);
    Task<IReadOnlyList<Branch>> ListByCompanyAsync(Guid companyId, CancellationToken ct = default);
    Task<IReadOnlyList<Branch>> ListByCompanyAsync(Guid companyId, bool includeInactive, CancellationToken ct = default);
    Task SaveAsync(Branch branch, CancellationToken ct = default);
    Task DeleteAsync(Guid id, CancellationToken ct = default);
}

public record CreateCompanyCommand(
    string BusinessId,
    string Name,
    string? ContactName = null,
    string? ContactEmail = null,
    string? ContactPhone = null,
    string? Notes = null,
    bool IsPartnerEnabled = false,
    bool IsQualityCycleEnabled = false,
    Guid? QualityCycleTemplateId = null) : IRequest<CompanyDto>;

public record UpdateCompanyCommand(
    Guid Id,
    string BusinessId,
    string Name,
    string? ContactName = null,
    string? ContactEmail = null,
    string? ContactPhone = null,
    string? Notes = null,
    bool IsActive = true,
    bool? IsPartnerEnabled = null,
    bool? IsQualityCycleEnabled = null,
    Guid? QualityCycleTemplateId = null) : IRequest<CompanyDto>;

/// <summary>Sets this company's key request fee, excl. VAT; null clears it so the tenant default applies.</summary>
public record SetCompanyKeyRequestFeeCommand(Guid Id, decimal? FeeNet) : IRequest<CompanyDto>;
/// <summary>Sets the amount, excl. VAT, a deep clean adds to a visit's price. Null clears it, so no visit can become Deep.</summary>
public record SetCompanyDeepCleaningPriceCommand(Guid Id, decimal? PriceNet) : IRequest<CompanyDto>;
/// <summary>Sets the amount, excl. VAT, a super deep clean adds to a visit's price. Null clears it, so no visit can become SuperDeep.</summary>
public record SetCompanySuperDeepCleaningPriceCommand(Guid Id, decimal? PriceNet) : IRequest<CompanyDto>;

public record DeactivateCompanyCommand(Guid Id) : IRequest;
public record ReactivateCompanyCommand(Guid Id) : IRequest;
public record DeleteCompanyCommand(Guid Id) : IRequest;
// Clears a company in one step: its shifts, places, partner requests and issued invoices (voided, never deleted).
// Checklist submissions are kept as separate records. Signed agreements are kept unless DeleteSignedAgreements is set.
public record ClearCompanyRelatedCommand(Guid Id, bool DeleteSignedAgreements = false) : IRequest<ClearCompanyRelatedResultDto>;
public record ClearCompanyRelatedResultDto(int ShiftsDeleted, int EmployeesUnassigned, int BranchesDeleted,
    int InvoicesVoided = 0, int PartnerRecordsDeleted = 0, int AgreementsDeleted = 0);

public record CompanyCounts(int All, int Active, int Inactive);

public record ListCompaniesQuery(string? Search, int Skip, int Take, string Status = "all") : IRequest<Paged<CompanyDto>>;

public record CompanySummaryQuery : IRequest<CompanyCounts>;

public record GetCompanyQuery(Guid Id) : IRequest<CompanyDetailDto>;

public record CreateBranchCommand(
    Guid CompanyId,
    string Name,
    string? Street = null,
    string? PostalCode = null,
    string? City = null,
    string? Country = null,
    string? ContactPhone = null,
    string? ContactEmail = null,
    int? RoomCount = null, int? BedCount = null, decimal? PriceNet = null,
    decimal? VatRatePercent = null, int? EstimatedDurationMinutes = null,
    // Optional new price version: effective date (default today) and billing mode (default PerOccurrence).
    DateOnly? PriceEffectiveFrom = null, string? PriceMode = null, int? SizeM2 = null) : IRequest<BranchDto>;

public record UpdateBranchCommand(
    Guid Id,
    string Name,
    string? Street = null,
    string? PostalCode = null,
    string? City = null,
    string? Country = null,
    string? ContactPhone = null,
    bool IsActive = true,
    string? ContactEmail = null,
    int? RoomCount = null, int? BedCount = null, decimal? PriceNet = null,
    decimal? VatRatePercent = null, int? EstimatedDurationMinutes = null,
    DateOnly? PriceEffectiveFrom = null, string? PriceMode = null, int? SizeM2 = null) : IRequest<BranchDto>
{
    // JSON must distinguish an old client's omitted field from an explicit null
    // clearing an optional count. Keep the positional constructor for existing callers.
    [JsonConstructor]
    public UpdateBranchCommand() : this(Guid.Empty, "") { }

    private int? _roomCount = RoomCount;
    private int? _bedCount = BedCount;
    [JsonIgnore] public bool HasRoomCount { get; private init; } = RoomCount.HasValue;
    [JsonIgnore] public bool HasBedCount { get; private init; } = BedCount.HasValue;
    public int? RoomCount { get => _roomCount; init { _roomCount = value; HasRoomCount = true; } }
    public int? BedCount { get => _bedCount; init { _bedCount = value; HasBedCount = true; } }
    private int? _sizeM2 = SizeM2;
    [JsonIgnore] public bool HasSizeM2 { get; private init; } = SizeM2.HasValue;
    public int? SizeM2 { get => _sizeM2; init { _sizeM2 = value; HasSizeM2 = true; } }
}

public record DeactivateBranchCommand(Guid Id) : IRequest;
public record ReactivateBranchCommand(Guid Id) : IRequest;
public record DeleteBranchCommand(Guid Id) : IRequest;

public class CompanyHandlers
{
    // Enabling quality cycle needs an active template the company may use (company-scoped or shared).
    internal static async Task ApplyQualityCycleAsync(Company company, bool enabled, Guid? templateId, IQualityCycleRepository? templates, CancellationToken ct)
    {
        if (!enabled) { company.IsQualityCycleEnabled = false; company.QualityCycleTemplateId = null; return; }
        // Quality cycle belongs to partner companies: their company-wide template covers every property they request visits for.
        if (!company.IsPartnerEnabled)
            throw new ValidationException([new FluentValidation.Results.ValidationFailure("IsQualityCycleEnabled", "Checklist is available for partner customers only. Turn on partner access first.")]);
        if (templateId is not Guid id)
            throw new ValidationException([new FluentValidation.Results.ValidationFailure("QualityCycleTemplateId", "Choose a checklist template.")]);
        if (templates is not null)
        {
            var template = await templates.GetTemplateAsync(id, ct);
            // Company-level choice: branch-scoped templates would otherwise reach visits at other properties.
            if (template is null || !template.IsActive || template.BranchId.HasValue || (template.CompanyId.HasValue && template.CompanyId != company.Id))
                throw new ValidationException([new FluentValidation.Results.ValidationFailure("QualityCycleTemplateId", "Choose an active customer-wide checklist template for this customer.")]);
        }
        company.IsQualityCycleEnabled = true; company.QualityCycleTemplateId = id;
    }

    public class CreateCompanyCommandHandler : IRequestHandler<CreateCompanyCommand, CompanyDto>
    {
        private readonly ICompanyRepository _repository;
        private readonly IQualityCycleRepository? _qualityCycles;

        public CreateCompanyCommandHandler(ICompanyRepository repository, IQualityCycleRepository? qualityCycles = null)
        {
            _repository = repository; _qualityCycles = qualityCycles;
        }

        public async Task<CompanyDto> Handle(CreateCompanyCommand request, CancellationToken ct)
        {
            var company = Company.Create(
                request.BusinessId,
                request.Name,
                request.ContactName,
                request.ContactEmail,
                request.ContactPhone,
                request.Notes);

            company.IsPartnerEnabled = request.IsPartnerEnabled;
            await ApplyQualityCycleAsync(company, request.IsQualityCycleEnabled, request.QualityCycleTemplateId, _qualityCycles, ct);
            await _repository.SaveAsync(company, ct);
            return MapCompany(company);
        }
    }

    public class UpdateCompanyCommandHandler : IRequestHandler<UpdateCompanyCommand, CompanyDto>
    {
        private readonly ICompanyRepository _repository;

        private readonly IShiftWorkReservation? _reservation;
        private readonly IQualityCycleRepository? _qualityCycles;

            public UpdateCompanyCommandHandler(ICompanyRepository repository, IShiftWorkReservation? reservation = null, IQualityCycleRepository? qualityCycles = null)
        {
            _repository = repository; _reservation = reservation; _qualityCycles = qualityCycles;
        }

        public async Task<CompanyDto> Handle(UpdateCompanyCommand request, CancellationToken ct)
        {
            await using var lease = _reservation is null ? null : await _reservation.AcquireAsync(ct);
            var company = await _repository.GetAsync(request.Id, ct)
                ?? throw new NotFoundException("Company", request.Id);
            company.Update(
                request.BusinessId,
                request.Name,
                request.ContactName,
                request.ContactEmail,
                request.ContactPhone,
                request.Notes,
                request.IsActive);

            if (request.IsPartnerEnabled.HasValue)
            {
                company.IsPartnerEnabled = request.IsPartnerEnabled.Value;
                // Turning partner access off also turns the company's quality cycle off.
                if (!company.IsPartnerEnabled) { company.IsQualityCycleEnabled = false; company.QualityCycleTemplateId = null; }
            }
            // Absent (null) keeps the saved quality-cycle choice, so older clients that omit these fields do not clear it.
            if (request.IsQualityCycleEnabled.HasValue)
                await ApplyQualityCycleAsync(company, request.IsQualityCycleEnabled.Value, request.QualityCycleTemplateId ?? company.QualityCycleTemplateId, _qualityCycles, ct);
            await _repository.SaveAsync(company, ct);
            return MapCompany(company);
        }
    }

    public class DeactivateCompanyCommandHandler : IRequestHandler<DeactivateCompanyCommand>
    {
        private readonly ICompanyRepository _repository;

        private readonly IShiftWorkReservation? _reservation;

            private readonly IShiftRepository _shifts;

            public DeactivateCompanyCommandHandler(ICompanyRepository repository, IShiftWorkReservation? reservation, IShiftRepository shifts)
        {
            _repository = repository; _reservation = reservation; _shifts = shifts;
        }

        public async Task Handle(DeactivateCompanyCommand request, CancellationToken ct)
        {
            await using var lease = _reservation is null ? null : await _reservation.AcquireAsync(ct);
            var company = await _repository.GetAsync(request.Id, ct)
                ?? throw new NotFoundException("Company", request.Id);
            // Shifts keep running for employees after the company flag changes, so the company must be emptied of active shifts first.
            var active = (await _shifts.ListAsync(request.Id, null, ct)).Count(shift => shift.IsActive);
            if (active > 0)
                throw new CleaningSuite.Application.Shifts.ShiftConflictException(
                    $"This customer still has {active} active work order(s). Deactivate or move them first, then deactivate the customer.");
            company.Deactivate();
            await _repository.SaveAsync(company, ct);
        }
    }

    public class SetCompanyKeyRequestFeeCommandHandler(ICompanyRepository repository) : IRequestHandler<SetCompanyKeyRequestFeeCommand, CompanyDto>
    {
        public async Task<CompanyDto> Handle(SetCompanyKeyRequestFeeCommand request, CancellationToken ct)
        {
            if (request.FeeNet is < 0 or > 10000)
                throw new FluentValidation.ValidationException([new FluentValidation.Results.ValidationFailure("FeeNet", "Enter a fee between 0 and 10000 EUR, excluding VAT, or leave it empty for the default.")]);
            var company = await repository.GetAsync(request.Id, ct) ?? throw new NotFoundException("Company", request.Id);
            company.KeyRequestFeeNet = request.FeeNet is { } fee ? decimal.Round(fee, 2) : null;
            company.UpdatedUtc = DateTime.UtcNow;
            await repository.SaveAsync(company, ct);
            return MapCompany(company);
        }
    }

    public class SetCompanyDeepCleaningPriceCommandHandler(ICompanyRepository repository) : IRequestHandler<SetCompanyDeepCleaningPriceCommand, CompanyDto>
    {
        public async Task<CompanyDto> Handle(SetCompanyDeepCleaningPriceCommand request, CancellationToken ct)
        {
            if (request.PriceNet is < 0 or > 10000)
                throw new FluentValidation.ValidationException([new FluentValidation.Results.ValidationFailure("PriceNet", "Enter a deep cleaning price between 0 and 10000 EUR, excluding VAT.")]);
            var company = await repository.GetAsync(request.Id, ct) ?? throw new NotFoundException("Company", request.Id);
            // Visits already marked Deep keep the price they froze; only visits marked Deep from now on use the new one.
            company.DeepCleaningPriceNet = request.PriceNet is { } price ? decimal.Round(price, 2, MidpointRounding.AwayFromZero) : null;
            company.UpdatedUtc = DateTime.UtcNow;
            await repository.SaveAsync(company, ct);
            return MapCompany(company);
        }
    }

    public class SetCompanySuperDeepCleaningPriceCommandHandler(ICompanyRepository repository) : IRequestHandler<SetCompanySuperDeepCleaningPriceCommand, CompanyDto>
    {
        public async Task<CompanyDto> Handle(SetCompanySuperDeepCleaningPriceCommand request, CancellationToken ct)
        {
            if (request.PriceNet is < 0 or > 10000)
                throw new FluentValidation.ValidationException([new FluentValidation.Results.ValidationFailure("PriceNet", "Enter a super deep cleaning price between 0 and 10000 EUR, excluding VAT.")]);
            var company = await repository.GetAsync(request.Id, ct) ?? throw new NotFoundException("Company", request.Id);
            // Visits already marked SuperDeep keep the price they froze; only visits marked SuperDeep from now on use the new one.
            company.SuperDeepCleaningPriceNet = request.PriceNet is { } price ? decimal.Round(price, 2, MidpointRounding.AwayFromZero) : null;
            company.UpdatedUtc = DateTime.UtcNow;
            await repository.SaveAsync(company, ct);
            return MapCompany(company);
        }
    }

    public class ReactivateCompanyCommandHandler(ICompanyRepository repository) : IRequestHandler<ReactivateCompanyCommand>
    {
        public async Task Handle(ReactivateCompanyCommand request, CancellationToken ct)
        {
            var company = await repository.GetAsync(request.Id, ct) ?? throw new NotFoundException("Company", request.Id);
            company.IsActive = true;
            company.UpdatedUtc = DateTime.UtcNow;
            await repository.SaveAsync(company, ct);
        }
    }

    public sealed class DeleteCompanyCommandHandler(ICompanyRepository companies, IBranchRepository branches,
        IShiftRepository shifts, IAgreementRepository agreements, IQualityCycleRepository forms,
        ITenantContext tenant, IPartnerStore? partnerStore = null, IShiftWorkReservation? reservation = null) : IRequestHandler<DeleteCompanyCommand>
    {
        public async Task Handle(DeleteCompanyCommand request, CancellationToken ct)
        {
            await using var lease = reservation is null ? null : await reservation.AcquireAsync(ct);
            if (partnerStore is not null && (await partnerStore.Session.Query<PartnerCleaningRequest>().AnyAsync(x => x.CompanyId == request.Id, ct)
                || await partnerStore.Session.Query<PartnerChangeRequest>().AnyAsync(x => x.CompanyId == request.Id, ct)
                || await partnerStore.Session.Query<CleaningSuite.Domain.Employees.Employee>().AnyAsync(x => x.PartnerCompanyId == request.Id, ct)))
                throw new InactiveRecordDeleteConflictException("This customer has partner request history and must be retained.");
            var company = await companies.GetAsync(request.Id, ct) ?? throw new NotFoundException("Company", request.Id);
            if (company.IsActive) throw new InactiveRecordDeleteConflictException("Deactivate the customer before deleting it.");
            if ((await branches.ListByCompanyAsync(company.Id, true, ct)).Count > 0)
                throw new InactiveRecordDeleteConflictException("Delete or move the customer's branches before deleting it.");
            if ((await shifts.ListForReportingAsync(ct)).Any(s => s.CompanyId == company.Id)
                || (await forms.ListFormsAsync(null, null, null, ct, null, null, company.Id, null)).Count > 0)
                throw new InactiveRecordDeleteConflictException("This customer has work order or checklist history and must be retained.");
            if ((await agreements.ListByCompanyAsync(tenant.TenantId, company.Id, ct)).Count > 0)
                throw new InactiveRecordDeleteConflictException("This customer has agreement records and must be retained.");
            await companies.DeleteAsync(company.Id, ct);
        }
    }

    // One-step clear: removes the company's shifts, places, partner requests and agreements (when asked), and voids its
    // open invoices. Paid invoices and partner user accounts are refused up front, so a refusal changes nothing.
    public sealed class ClearCompanyRelatedCommandHandler(ICompanyRepository companies, IBranchRepository branches,
        IShiftRepository shifts, IAgreementRepository agreements, ITenantContext tenant,
        IPartnerStore? partnerStore = null, IShiftWorkReservation? reservation = null, IInvoiceRepository? invoices = null)
        : IRequestHandler<ClearCompanyRelatedCommand, ClearCompanyRelatedResultDto>
    {
        public async Task<ClearCompanyRelatedResultDto> Handle(ClearCompanyRelatedCommand request, CancellationToken ct)
        {
            await using var lease = reservation is null ? null : await reservation.AcquireAsync(ct);
            var company = await companies.GetAsync(request.Id, ct) ?? throw new NotFoundException("Company", request.Id);

            var companyShifts = await CompanyShifts.ListAllAsync(shifts, company.Id, ct);
            var companyBranches = await branches.ListByCompanyAsync(company.Id, true, ct);
            var branchIds = companyBranches.Select(b => b.Id).ToArray();
            var openInvoices = invoices is null ? [] : (await invoices.ListAsync(null, null, ct))
                .Where(i => i.CompanyId == company.Id && i.Status != Invoice.StatusVoided).ToArray();
            var agreementsToDelete = request.DeleteSignedAgreements
                ? (await agreements.ListByCompanyAsync(tenant.TenantId, company.Id, ct)).ToArray()
                : [];

            await Inventory.ApartmentKeyRemoval.EnsureReturnedAsync(partnerStore?.Session, branchIds, ct); // Refusals are decided before anything is removed.
            if (openInvoices.Any(i => i.Status == Invoice.StatusPaid))
                throw new InactiveRecordDeleteConflictException("This customer has paid invoices. Paid invoices are kept as the record of what was paid; issue a credit note for any correction, then clear again.");
            if (partnerStore is not null && await partnerStore.Session.Query<CleaningSuite.Domain.Employees.Employee>().AnyAsync(x => x.PartnerCompanyId == company.Id, ct))
                throw new InactiveRecordDeleteConflictException("Partner user accounts belong to this customer. Remove those accounts first, then clear again.");

            var partnerRequests = new List<PartnerCleaningRequest>();
            var partnerChanges = new List<PartnerChangeRequest>();
            var partnerNotes = new List<PartnerNotification>();
            if (partnerStore is not null)
            {
                var session = partnerStore.Session;
                partnerRequests = (await session.Query<PartnerCleaningRequest>().Where(x => x.CompanyId == company.Id || branchIds.Contains(x.BranchId)).ToListAsync(ct)).ToList();
                partnerChanges = (await session.Query<PartnerChangeRequest>().Where(x => x.CompanyId == company.Id || branchIds.Contains(x.BranchId)).ToListAsync(ct)).ToList();
                partnerNotes = (await session.Query<PartnerNotification>().Where(x => branchIds.Contains(x.BranchId)).ToListAsync(ct)).ToList();
            }
            var partnerRecordCount = partnerRequests.Count + partnerChanges.Count + partnerNotes.Count;

            // Each save commits on its own, so the clear cannot be one transaction. It stops, reports how far it got, and can
            // be run again: finished work is skipped on the next run (shifts, places and invoices that are already gone or voided).
            var now = DateTime.UtcNow;
            var removedShifts = 0; var removedPlaces = 0; var unassigned = 0; var voided = 0; var partnerRemoved = 0; var agreementsRemoved = 0;
            try
            {
                foreach (var shift in companyShifts)
                {
                    if (shift.IsActive)
                    {
                        shift.EnsureQualityCycleHistory();
                        shift.Deactivate();
                        shift.RecordQualityCyclePlan(now);
                        await shifts.SaveAsync(shift, ct);
                    }
                    foreach (var assignment in await shifts.ListAssignmentsByShiftAsync(shift.Id, ct))
                    {
                        if (!assignment.IsActive) continue;
                        assignment.EndFrom(now, now);
                        await shifts.SaveAssignmentAsync(assignment, ct);
                        unassigned++;
                    }
                    await shifts.DeleteAsync(shift.Id, ct);
                    removedShifts++;
                }

                foreach (var invoice in openInvoices)
                {
                    invoice.Status = Invoice.StatusVoided;
                    await invoices!.SaveAsync(invoice, ct);
                    voided++;
                }

                foreach (var agreement in agreementsToDelete)
                {
                    await agreements.DeleteAsync(tenant.TenantId, agreement.Id, ct);
                    agreementsRemoved++;
                }

                foreach (var branch in companyBranches)
                {
                    if (branch.IsActive)
                    {
                        branch.Deactivate();
                        await branches.SaveAsync(branch, ct);
                    }
                    await Inventory.ApartmentKeyRemoval.StageAsync(partnerStore?.Session, [branch.Id], ct); await branches.DeleteAsync(branch.Id, ct);
                    removedPlaces++;
                }
                // Partner records go last: if any earlier step refuses, they are still there and nothing is half-removed.
                if (partnerStore is not null && partnerRecordCount > 0)
                {
                    foreach (var partnerRequest in partnerRequests) partnerStore.Session.Delete(partnerRequest);
                    foreach (var change in partnerChanges) partnerStore.Session.Delete(change);
                    foreach (var note in partnerNotes) partnerStore.Session.Delete(note);
                    await partnerStore.Session.SaveChangesAsync(ct);
                    partnerRemoved = partnerRecordCount;
                }

                return new ClearCompanyRelatedResultDto(removedShifts, unassigned, removedPlaces, voided, partnerRemoved, agreementsRemoved);
            }
            catch (Exception ex) when (ex is InactiveRecordDeleteConflictException or ShiftConflictException or OperationCanceledException)
            {
                // Specific refusals keep their meaning and message; only unexpected failures get the progress report.
                throw;
            }
            catch (Exception ex)
            {
                throw new InvalidOperationException(
                    $"Clearing stopped after removing {removedShifts} of {companyShifts.Count} work order(s), {removedPlaces} of {companyBranches.Count} branch(es) and voiding {voided} invoice(s). The customer was not deactivated or deleted. Run Clear again to finish. ({ex.Message})", ex);
            }
        }
    }

    public class ListCompaniesQueryHandler : IRequestHandler<ListCompaniesQuery, Paged<CompanyDto>>
    {
        private readonly ICompanyRepository _repository;

        public ListCompaniesQueryHandler(ICompanyRepository repository)
        {
            _repository = repository;
        }

        public async Task<Paged<CompanyDto>> Handle(ListCompaniesQuery request, CancellationToken ct)
        {
            var (items, total) = await _repository.ListByStatusAsync(request.Search, request.Status, request.Skip, request.Take, ct);
            return new Paged<CompanyDto>(items.Select(MapCompany).ToList(), total);
        }
    }

    public class CompanySummaryQueryHandler : IRequestHandler<CompanySummaryQuery, CompanyCounts>
    {
        private readonly ICompanyRepository _repository;

        public CompanySummaryQueryHandler(ICompanyRepository repository)
        {
            _repository = repository;
        }

        public Task<CompanyCounts> Handle(CompanySummaryQuery request, CancellationToken ct) =>
            _repository.CountByStatusAsync(ct);
    }

    public class GetCompanyQueryHandler : IRequestHandler<GetCompanyQuery, CompanyDetailDto>
    {
        private readonly ICompanyRepository _companyRepository;
        private readonly IBranchRepository _branchRepository;

        public GetCompanyQueryHandler(ICompanyRepository companyRepository, IBranchRepository branchRepository)
        {
            _companyRepository = companyRepository;
            _branchRepository = branchRepository;
        }

        public async Task<CompanyDetailDto> Handle(GetCompanyQuery request, CancellationToken ct)
        {
            var company = await _companyRepository.GetAsync(request.Id, ct)
                ?? throw new NotFoundException("Company", request.Id);
            var branches = await _branchRepository.ListByCompanyAsync(request.Id, includeInactive: true, ct);
            return new CompanyDetailDto(
                MapCompany(company),
                branches.Select(MapBranch).ToList());
        }
    }

    public class BranchCommands
    {
        public class CreateBranchCommandHandler : IRequestHandler<CreateBranchCommand, BranchDto>
        {
            private readonly IBranchRepository _repository;
            private readonly ICompanyRepository _companies;

            public CreateBranchCommandHandler(IBranchRepository repository, ICompanyRepository companies)
            {
                _repository = repository;
                _companies = companies;
            }

            public async Task<BranchDto> Handle(CreateBranchCommand request, CancellationToken ct)
            {
                _ = await _companies.GetAsync(request.CompanyId, ct)
                    ?? throw new NotFoundException("Company", request.CompanyId);
                var branch = Branch.Create(
                    request.CompanyId,
                    request.Name,
                    request.Street,
                    request.PostalCode,
                    request.City,
                    request.Country,
                    request.ContactPhone);
                branch.ContactEmail = request.ContactEmail?.Trim();
                ApplyProperty(branch, request.RoomCount, request.BedCount, request.PriceNet, request.VatRatePercent, request.EstimatedDurationMinutes, request.PriceMode, request.PriceEffectiveFrom);
                ApplySize(branch, request.SizeM2);
                // Checked after the input is validated, so invalid input never reaches the repository.
                BranchNameRule.EnsureUnique(await _repository.ListByCompanyAsync(request.CompanyId, true, ct), request.Name, null);
                await _repository.SaveAsync(branch, ct);
                return MapBranch(branch);
            }
        }

        public class UpdateBranchCommandHandler : IRequestHandler<UpdateBranchCommand, BranchDto>
        {
            private readonly IBranchRepository _repository;

            private readonly IShiftWorkReservation? _reservation;

            public UpdateBranchCommandHandler(IBranchRepository repository, IShiftWorkReservation? reservation = null)
            {
                _repository = repository; _reservation = reservation;
            }

            public async Task<BranchDto> Handle(UpdateBranchCommand request, CancellationToken ct)
            {
            await using var lease = _reservation is null ? null : await _reservation.AcquireAsync(ct);
                var branch = await _repository.GetAsync(request.Id, ct)
                    ?? throw new NotFoundException("Branch", request.Id);
                // Only a rename is checked, so an existing duplicate name never blocks an unrelated edit.
                if (BranchNameRule.Changed(branch.Name, request.Name))
                    BranchNameRule.EnsureUnique(await _repository.ListByCompanyAsync(branch.CompanyId, true, ct), request.Name, branch.Id);
                branch.Update(
                    request.Name,
                    request.Street,
                    request.PostalCode,
                    request.City,
                    request.Country,
                    request.ContactPhone,
                    request.IsActive);
                branch.ContactEmail = request.ContactEmail?.Trim();
                ApplyProperty(branch,
                    request.HasRoomCount ? request.RoomCount : branch.RoomCount,
                    request.HasBedCount ? request.BedCount : branch.BedCount,
                    request.PriceNet, request.VatRatePercent, request.EstimatedDurationMinutes, request.PriceMode, request.PriceEffectiveFrom);
                // Validate only the fields this request changes, so an unchanged legacy value never blocks the update.
                if (request.HasSizeM2) ApplySize(branch, request.SizeM2);
                await _repository.SaveAsync(branch, ct);
                return MapBranch(branch);
            }
        }

        public class ReactivateBranchCommandHandler(IBranchRepository repository, ICompanyRepository companies) : IRequestHandler<ReactivateBranchCommand>
        {
            public async Task Handle(ReactivateBranchCommand request, CancellationToken ct)
            {
                var branch = await repository.GetAsync(request.Id, ct) ?? throw new NotFoundException("Branch", request.Id);
                _ = await companies.GetAsync(branch.CompanyId, ct) ?? throw new NotFoundException("Company", branch.CompanyId);
                branch.IsActive = true;
                branch.UpdatedUtc = DateTime.UtcNow;
                await repository.SaveAsync(branch, ct);
            }
        }

        public class DeactivateBranchCommandHandler : IRequestHandler<DeactivateBranchCommand>
        {
            private readonly IBranchRepository _repository;

            private readonly IShiftWorkReservation? _reservation;

            public DeactivateBranchCommandHandler(IBranchRepository repository, IShiftWorkReservation? reservation = null)
            {
                _repository = repository; _reservation = reservation;
            }

            public async Task Handle(DeactivateBranchCommand request, CancellationToken ct)
            {
                await using var lease = _reservation is null ? null : await _reservation.AcquireAsync(ct);
                var branch = await _repository.GetAsync(request.Id, ct)
                    ?? throw new NotFoundException("Branch", request.Id);
                branch.Deactivate();
                await _repository.SaveAsync(branch, ct);
            }
        }

        public sealed class DeleteBranchCommandHandler(IBranchRepository branches, IShiftRepository shifts,
            IQualityCycleRepository forms, IPartnerStore? partnerStore = null, IShiftWorkReservation? reservation = null) : IRequestHandler<DeleteBranchCommand>
        {
            public async Task Handle(DeleteBranchCommand request, CancellationToken ct)
            {
                await using var lease = reservation is null ? null : await reservation.AcquireAsync(ct);
                if (partnerStore is not null && (await partnerStore.Session.Query<PartnerCleaningRequest>().AnyAsync(x => x.BranchId == request.Id, ct)
                    || await partnerStore.Session.Query<PartnerChangeRequest>().AnyAsync(x => x.BranchId == request.Id, ct)
                    || await partnerStore.Session.Query<PartnerNotification>().AnyAsync(x => x.BranchId == request.Id, ct)))
                    throw new InactiveRecordDeleteConflictException("This branch has partner request history and must be retained.");
                var branch = await branches.GetAsync(request.Id, ct) ?? throw new NotFoundException("Branch", request.Id);
                if (branch.IsActive) throw new InactiveRecordDeleteConflictException("Deactivate the branch before deleting it.");
                if ((await shifts.ListForReportingAsync(ct)).Any(s => s.BranchId == branch.Id)
                    || (await forms.ListFormsAsync(null, null, null, ct, null, null, null, branch.Id)).Count > 0)
                    throw new InactiveRecordDeleteConflictException("This branch has work order or checklist history and must be retained.");
                await Inventory.ApartmentKeyRemoval.StageAsync(partnerStore?.Session, [branch.Id], ct); await branches.DeleteAsync(branch.Id, ct);
            }
        }
    }

    public static CompanyDto MapCompany(Company company) =>
        new(
            company.Id,
            company.BusinessId,
            company.Name,
            company.ContactName,
            company.ContactEmail,
            company.ContactPhone,
            company.Notes,
            company.IsActive, company.IsPartnerEnabled, company.IsQualityCycleEnabled, company.QualityCycleTemplateId, company.KeyRequestFeeNet, company.DeepCleaningPriceNet,
            company.SuperDeepCleaningPriceNet);

    public static BranchDto MapBranch(Branch branch) =>
        new(
            branch.Id,
            branch.CompanyId,
            branch.Name,
            branch.Street,
            branch.PostalCode,
            branch.City,
            branch.Country,
            branch.ContactPhone,
            branch.IsActive,
            branch.ContactEmail, branch.RoomCount, branch.BedCount, branch.CurrentPriceNet, branch.CurrentVatRatePercent,
            branch.CurrentEstimatedDurationMinutes, branch.PricingVersion, branch.PricingReady, branch.QuoteRequestedUtc,
            branch.QuoteRejectedUtc, branch.QuoteRejectionReason, branch.Versions.ToArray(), branch.SizeM2,
            branch.CurrentCleaningPriceNet, branch.CurrentPricingMode);
    // Size uses the same validation conversion as ApplyProperty.
    internal static void ApplySize(Branch branch, int? sizeM2)
    {
        try { branch.SetSizeM2(sizeM2); }
        catch (ArgumentException ex) { throw new ValidationException([new FluentValidation.Results.ValidationFailure("SizeM2", ex.Message)]); }
    }
    private static void ApplyProperty(Branch branch, int? rooms, int? beds, decimal? price, decimal? vat, int? duration, string? mode = null, DateOnly? effectiveFrom = null)
    {
        try
        {
            branch.SetPropertyCounts(rooms, beds);
            if (price.HasValue || vat.HasValue || duration.HasValue)
            {
                if (!price.HasValue || !vat.HasValue || !duration.HasValue) throw new ValidationException([new FluentValidation.Results.ValidationFailure("Pricing", "Net price, VAT and estimated duration must be supplied together.")]);
                // Without a mode, keep the billing mode of the version in force on that date, so a name or contact edit never changes Monthly/Hourly billing.
                var date = effectiveFrom ?? DateOnly.FromDateTime(DateTime.UtcNow);
                branch.SetPricing(price.Value, vat.Value, duration.Value, mode ?? branch.PriceOn(date)?.Mode ?? "PerOccurrence", date);
            }
        }
        catch (ArgumentException ex) { throw new ValidationException(ex.Message); }
    }
}

public class CompanyValidators
{
    // Finnish business IDs: seven digits, a dash and one check digit, such as 1234567-8.
    public const string BusinessIdPattern = @"^\d{7}-\d$";
    public const string BusinessIdMessage = "Business ID must look like 1234567-8: seven digits, a dash and one check digit. Check the customer's registration, then try again.";

    public class CreateCompanyCommandValidator : AbstractValidator<CreateCompanyCommand>
    {
        public CreateCompanyCommandValidator()
        {
            RuleFor(x => x.BusinessId).NotEmpty().WithMessage("Business ID is mandatory.");
            RuleFor(x => x.Name).NotEmpty().WithMessage("Name is mandatory.");
            RuleFor(x => x.BusinessId).Matches(BusinessIdPattern).WithMessage(BusinessIdMessage).When(x => !string.IsNullOrWhiteSpace(x.BusinessId));
            RuleFor(x => x.Name).MaximumLength(200).WithMessage("Customer name can be at most 200 characters. Shorten it, then save again.");
            RuleFor(x => x.ContactEmail).EmailAddress().WithMessage("Enter a valid contact email, such as name@customer.fi, or leave the field empty.").When(x => !string.IsNullOrWhiteSpace(x.ContactEmail));
        }
    }

    public class UpdateCompanyCommandValidator : AbstractValidator<UpdateCompanyCommand>
    {
        public UpdateCompanyCommandValidator()
        {
            RuleFor(x => x.Id).NotEqual(Guid.Empty);
            // Same rules as creation, so an edit cannot store data that creation would refuse.
            RuleFor(x => x.BusinessId).NotEmpty().WithMessage("Business ID is mandatory.");
            RuleFor(x => x.Name).NotEmpty().WithMessage("Name is mandatory.");
            RuleFor(x => x.BusinessId).Matches(BusinessIdPattern).WithMessage(BusinessIdMessage).When(x => !string.IsNullOrWhiteSpace(x.BusinessId));
            RuleFor(x => x.Name).MaximumLength(200).WithMessage("Customer name can be at most 200 characters. Shorten it, then save again.");
            RuleFor(x => x.ContactEmail).EmailAddress().WithMessage("Enter a valid contact email, such as name@customer.fi, or leave the field empty.").When(x => !string.IsNullOrWhiteSpace(x.ContactEmail));
        }
    }

    public class CreateBranchCommandValidator : AbstractValidator<CreateBranchCommand>
    {
        public CreateBranchCommandValidator()
        {
            RuleFor(x => x.ContactEmail).EmailAddress().MaximumLength(254).When(x => !string.IsNullOrWhiteSpace(x.ContactEmail));
            RuleFor(x => x.CompanyId).NotEqual(Guid.Empty);
            RuleFor(x => x.Name).NotEmpty().WithMessage("Branch name is mandatory.");
        }
    }

    public class UpdateBranchCommandValidator : AbstractValidator<UpdateBranchCommand>
    {
        public UpdateBranchCommandValidator()
        {
            RuleFor(x => x.ContactEmail).EmailAddress().MaximumLength(254).When(x => !string.IsNullOrWhiteSpace(x.ContactEmail));
            RuleFor(x => x.Id).NotEqual(Guid.Empty);
            RuleFor(x => x.Name).NotEmpty().WithMessage("Branch name is mandatory.");
        }
    }
}
