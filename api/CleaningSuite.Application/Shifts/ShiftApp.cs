using CleaningSuite.Application.Invoicing;
using CleaningSuite.Application.Common;
using CleaningSuite.Application.Companies;
using CleaningSuite.Application.Employees;
using CleaningSuite.Application.QualityCycle;
using CleaningSuite.Application.Tenants;
using CleaningSuite.Application.WorkQueue;
using CleaningSuite.Domain.Companies;
using CleaningSuite.Domain.Invoicing;
using CleaningSuite.Domain.Employees;
using CleaningSuite.Domain.QualityCycle;
using CleaningSuite.Domain.Shifts;
using FluentValidation;
using FluentValidation.Results;
using MediatR;

namespace CleaningSuite.Application.Shifts;

public record ShiftDto(
    Guid Id,
    Guid CompanyId,
    Guid BranchId,
    string Name,
    ShiftSchedule Schedule,
    string? Notes,
    bool IsActive,
    DateTime? ValidFrom,
    DateTime? ValidUntil,
    Guid? QualityCycleTemplateId = null,
    bool IsCompleted = false)
{
    /// <summary>True for a property's main visit shift: its visits are added with Add visit, each with a number.</summary>
    public bool IsBranchMain { get; init; }
    /// <summary>On a main visit shift: the employee each new visit is offered to.</summary>
    public Guid? DefaultEmployeeId { get; init; }
    /// <summary>The shift's own contract price. Null: the shift bills at the branch price.</summary>
    public ShiftPricingMode? PricingMode { get; init; }
    public decimal? RateNet { get; init; }
    public decimal? VatRatePercent { get; init; }
}

public record ShiftAssignmentDto(
    Guid Id,
    Guid ShiftId,
    Guid EmployeeId,
    DateTime AssignedAtUtc,
    bool IsActive,
    string? Note);

public record ShiftOccurrenceDto(DateTime StartUtc, DateTime EndUtc,
    Guid? ExceptionId = null, DateTime? OriginalStartUtc = null,
    ShiftOccurrenceExceptionStatus? Status = null, string? Reason = null,
    Guid? EmployeeId = null)
{
    public IReadOnlyList<Guid> AssigneeIds { get; init; } = Array.Empty<Guid>();
    public string AssignmentSource { get; init; } = "Recurring";
    public OccurrenceAssignmentMode? AssignmentMode { get; init; }
    public Guid? AssignmentVersion { get; init; }
    public IReadOnlyList<Guid> OverrideEmployeeIds { get; init; } = Array.Empty<Guid>();
    public string? AssignmentReason { get; init; }
    public string RosterVersion { get; init; } = "";
    public bool CanAssign { get; init; } = true;
    public string? AssignmentLockReason { get; init; }
    // Set for visits of a branch main shift only.
    public int? VisitNumber { get; init; }
    public string? VisitSource { get; init; }
    public string? VisitNotes { get; init; }
    // The work state of the occurrence, from its quality forms: Completed, InProgress, Scheduled or NeedsAction. Null when cancelled.
    public string? WorkStatus { get; init; }
    public string? VisitCleaningType { get; init; }
    public Guid? OfferedEmployeeId { get; init; }
    public int? OfferRevision { get; init; }
    public bool IsPartnerBooking { get; init; }
    /// <summary>A manually created visit that was cancelled. It can be restored; it is not part of the shift's work.</summary>
    public bool IsCancelledManualVisit { get; init; }
}

public record SaveShiftOccurrenceExceptionCommand(Guid ShiftId, Guid? Id,
    DateTime? OriginalStartUtc, DateTime StartUtc, DateTime EndUtc,
    ShiftOccurrenceExceptionStatus Status, string Reason, Guid? EmployeeId = null,
    // Instructions for this visit only. Null keeps the visit's notes; an empty value clears them.
    string? Notes = null)
    : IRequest<ShiftOccurrenceDto>;
/// <summary>One visit's new time in a reorder. The identity fields are the same as SaveShiftOccurrenceExceptionCommand's.</summary>
public record VisitMove(Guid ShiftId, Guid? Id, DateTime? OriginalStartUtc, DateTime StartUtc, DateTime EndUtc,
    ShiftOccurrenceExceptionStatus Status, Guid? EmployeeId = null);
/// <summary>
/// Moves several of one employee's visits to new times in one step, as Better visit order suggests. The visits are checked
/// for overlaps against each other's new times, so a day can be reordered even when no single move would fit, and all
/// of them are saved together or none is.
/// </summary>
public record ReorderVisitsCommand(Guid EmployeeId, IReadOnlyList<VisitMove> Moves, string Reason) : IRequest<IReadOnlyList<ShiftOccurrenceDto>>;
public record DeleteShiftOccurrenceExceptionCommand(Guid ShiftId, Guid Id) : IRequest;
/// <summary>Cancels a manually created visit. Scheduled visits are cancelled through SaveShiftOccurrenceExceptionCommand.</summary>
public record CancelManualVisitCommand(Guid ShiftId, Guid VisitId, ShiftOccurrenceExceptionStatus Status, string Reason) : IRequest<ShiftOccurrenceDto>;
public record RestoreManualVisitCommand(Guid ShiftId, Guid VisitId) : IRequest<ShiftOccurrenceDto>;

public sealed record ShiftRosterInputs(IReadOnlyDictionary<Guid, IReadOnlyList<ShiftOccurrenceException>> Exceptions,
    IReadOnlyDictionary<Guid, IReadOnlyList<ShiftAssignment>> History, IReadOnlyDictionary<Guid, IReadOnlyList<ShiftOccurrenceAssignment>> Overrides);

public interface IShiftRepository
{
    /// <summary>Every shift, including deactivated ones, so past months keep their visits and hours.</summary>
    Task<IReadOnlyList<Shift>> ListAllAsync(CancellationToken ct = default);
    /// <summary>Roster inputs for many shifts in one load per collection, keyed by shift id.</summary>
    Task<ShiftRosterInputs> ListRosterInputsAsync(IReadOnlyCollection<Guid> shiftIds, DateTime fromUtc, DateTime toUtc, CancellationToken ct = default);
    Task<Shift?> GetAsync(Guid id, CancellationToken ct = default);
    Task<Shift?> GetDeletedSnapshotAsync(Guid id, CancellationToken ct = default);
    Task<IReadOnlyList<Shift>> ListAsync(Guid? companyId, Guid? branchId, CancellationToken ct = default);
    Task<IReadOnlyList<Shift>> ListByIdsAsync(IReadOnlyCollection<Guid> ids, CancellationToken ct = default);
    Task SaveAsync(Shift shift, CancellationToken ct = default);
    Task DeleteAsync(Guid id, CancellationToken ct = default);
    // Same writes as the methods above, staged in the current session without committing. Only for a caller that holds the
    // work reservation and commits the same session itself, in one SaveChanges. A staged write that is never committed is lost.
    // The company removal is the only caller.
    Task SaveWithoutCommitAsync(Shift shift, CancellationToken ct = default);
    Task SaveAssignmentWithoutCommitAsync(ShiftAssignment assignment, CancellationToken ct = default);
    Task DeleteWithoutCommitAsync(Guid id, CancellationToken ct = default);
    Task<ShiftAssignment?> GetAssignmentAsync(Guid shiftId, Guid employeeId, CancellationToken ct = default);
    Task<IReadOnlyList<ShiftAssignment>> ListAssignmentsByEmployeeAsync(Guid employeeId, CancellationToken ct = default);
    Task<IReadOnlyList<ShiftAssignment>> ListAssignmentsByShiftAsync(Guid shiftId, CancellationToken ct = default);
    Task<IReadOnlyDictionary<Guid, int>> CountActiveAssignmentsByShiftAsync(CancellationToken ct = default);
    Task SaveAssignmentAsync(ShiftAssignment assignment, CancellationToken ct = default);
    /// <summary>Saves a deactivated shift and its released assignments in one transaction.</summary>
    Task SaveDeactivationAsync(Shift shift, IReadOnlyList<ShiftAssignment> releasedAssignments, CancellationToken ct = default);
    Task DeleteAssignmentAsync(Guid assignmentId, CancellationToken ct = default);
    Task<IReadOnlyList<Shift>> ListForReportingAsync(CancellationToken ct = default);
    Task<IReadOnlyList<Shift>> ListIncludingInactiveAsync(CancellationToken ct = default);
    /// <summary>Stores the tab on every shift that does not have one yet (shifts saved before tabs were stored).</summary>
    Task EnsureTabsAsync(CancellationToken ct = default);
    Task<ShiftTabCounts> CountTabsAsync(Guid? companyId, Guid? branchId, CancellationToken ct = default);
    Task<IReadOnlyList<ShiftAssignment>> ListActiveAssignmentsAsync(IReadOnlyCollection<Guid> shiftIds, CancellationToken ct = default);
    Task<(IReadOnlyList<Shift> Items, int Total)> ListTabPageAsync(string tab, Guid? companyId, Guid? branchId, string? search, int skip, int take, CancellationToken ct = default, ShiftScheduleType? scheduleType = null);
    Task<ShiftOccurrenceAssignment?> GetOccurrenceAssignmentAsync(Guid id, CancellationToken ct = default);
    Task<IReadOnlyList<ShiftOccurrenceAssignment>> ListOccurrenceAssignmentsAsync(Guid shiftId, CancellationToken ct = default);
    Task<IReadOnlyList<ShiftOccurrenceAssignment>> ListOccurrenceAssignmentsByEmployeeAsync(Guid employeeId, CancellationToken ct = default);
    Task SaveOccurrenceAssignmentAsync(ShiftOccurrenceAssignment assignment, CancellationToken ct = default);
    Task SaveAssignmentPeriodsAsync(IReadOnlyList<ShiftAssignment> assignments, CancellationToken ct = default);
    Task<IReadOnlyList<ShiftAssignment>> ListAssignmentHistoryAsync(Guid shiftId, CancellationToken ct = default);
    Task<IReadOnlyList<ShiftAssignment>> ListAssignmentHistoryByEmployeeAsync(Guid employeeId, CancellationToken ct = default);
    Task<ShiftOccurrenceException?> GetOccurrenceExceptionAsync(Guid id, CancellationToken ct = default);
    Task<ShiftOccurrenceException?> GetOccurrenceExceptionByOriginalAsync(Guid shiftId, DateTime originalStartUtc, CancellationToken ct = default);
    Task<IReadOnlyList<ShiftOccurrenceException>> ListOccurrenceExceptionsAsync(Guid shiftId, DateTime fromUtc, DateTime toUtc, CancellationToken ct = default);
    Task<IReadOnlyList<ShiftOccurrenceException>> ListOccurrenceExceptionsByEmployeeAsync(Guid employeeId, DateTime fromUtc, DateTime toUtc, CancellationToken ct = default);
    Task SaveOccurrenceExceptionAsync(ShiftOccurrenceException exception, CancellationToken ct = default);
    /// <summary>Saves several visit changes together: all of them or none.</summary>
    async Task SaveOccurrenceExceptionsAsync(IReadOnlyList<ShiftOccurrenceException> exceptions, CancellationToken ct = default)
    { foreach (var exception in exceptions) await SaveOccurrenceExceptionAsync(exception, ct); }
    Task DeleteOccurrenceExceptionAsync(Guid id, CancellationToken ct = default);
    /// <summary>A cancelled manual visit, by the visit's id.</summary>
    Task<CancelledVisit?> GetCancelledVisitAsync(Guid id, CancellationToken ct = default);
    Task<IReadOnlyList<CancelledVisit>> ListCancelledVisitsAsync(Guid shiftId, DateTime fromUtc, DateTime toUtc, CancellationToken ct = default);
    /// <summary>Removes the visit from the shift and keeps the cancelled copy, in one save.</summary>
    Task CancelManualVisitAsync(CancelledVisit cancelled, CancellationToken ct = default);
    /// <summary>Puts the visit back on the shift and removes the cancelled copy, in one save.</summary>
    Task RestoreManualVisitAsync(CancelledVisit cancelled, CancellationToken ct = default);
    /// <summary>Cleaning types chosen for the shift's generated visits. None when no visit was given a type.</summary>
    Task<IReadOnlyList<VisitCleaningChoice>> ListVisitCleaningChoicesAsync(Guid shiftId, CancellationToken ct = default) =>
        Task.FromResult<IReadOnlyList<VisitCleaningChoice>>(Array.Empty<VisitCleaningChoice>());
}

public record ShiftConflictDetail(Guid ShiftId, string ShiftName, DateTime StartUtc, DateTime EndUtc,
    string? Recurrence = null, bool OpenEnded = false);

public class ShiftConflictException : Exception
{
    public ShiftConflictException(string message) : base(message) { }
    public ShiftConflictException(string message, IReadOnlyList<ShiftConflictDetail> conflicts) : base(message) { Conflicts = conflicts; }
    public IReadOnlyList<ShiftConflictDetail> Conflicts { get; } = Array.Empty<ShiftConflictDetail>();
}

public record CreateShiftCommand(
    Guid CompanyId,
    Guid BranchId,
    string Name,
    ShiftSchedule Schedule,
    string? Notes = null,
    DateTime? ValidFrom = null,
    DateTime? ValidUntil = null,
    Guid? QualityCycleTemplateId = null,
    // The branch price version to bill at. Omitted: the version in force today (or the only version).
    DateOnly? PriceEffectiveFrom = null,
    // The shift's own contract price. Omitted: the shift bills at the branch price.
    ShiftPricingMode? PricingMode = null,
    decimal? RateNet = null,
    decimal? VatRatePercent = null) : IRequest<ShiftDto>;

public record UpdateShiftCommand(
    Guid Id,
    Guid CompanyId,
    Guid BranchId,
    string Name,
    ShiftSchedule Schedule,
    string? Notes = null,
    bool IsActive = true,
    DateTime? ValidFrom = null,
    DateTime? ValidUntil = null,
    Guid? QualityCycleTemplateId = null,
    // Only when ChangePrice is true does the update touch the shift's price; then all three values set it, or none clears it.
    bool ChangePrice = false,
    ShiftPricingMode? PricingMode = null,
    decimal? RateNet = null,
    decimal? VatRatePercent = null) : IRequest<ShiftDto>;

public record DeactivateShiftCommand(Guid Id) : IRequest;
public record ReactivateShiftCommand(Guid Id) : IRequest<ShiftDto>;
public record DeleteShiftCommand(Guid Id) : IRequest;

public record ListShiftsQuery(Guid? CompanyId, Guid? BranchId, bool IncludeInactive = false) : IRequest<IReadOnlyList<ShiftDto>>;

/// <summary>One page of the shift list for one tab. Counts cover every tab in the same company and branch scope, ignoring search.</summary>
public record ListShiftPageQuery(string Tab, Guid? CompanyId, Guid? BranchId, string? Search, int Skip, int Take, ShiftScheduleType? ScheduleType = null) : IRequest<ShiftPage>;
public record ShiftTabCounts(int Active, int Completed, int Inactive);
public record ShiftPage(IReadOnlyList<ShiftDto> Items, int Total, ShiftTabCounts Counts);

public record GetShiftQuery(Guid Id) : IRequest<ShiftDto>;

public record ListShiftAssignmentsQuery(Guid ShiftId) : IRequest<IReadOnlyList<ShiftAssignmentDto>>;

/// <summary>Active assignment count per shift for the tenant, so list views avoid one request per shift.</summary>
public record ListShiftAssignmentCountsQuery : IRequest<IReadOnlyDictionary<Guid, int>>;

/// <summary>Names of the active employees on each of the given shifts, so the shift list can show who is assigned.</summary>
public record ListShiftAssigneeNamesQuery(IReadOnlyCollection<Guid> ShiftIds) : IRequest<IReadOnlyDictionary<Guid, IReadOnlyList<string>>>;

public record GetShiftOccurrencesQuery(Guid ShiftId, DateTime From, DateTime To) : IRequest<IReadOnlyList<ShiftOccurrenceDto>>;

public record AssignEmployeeToShiftCommand(Guid ShiftId, Guid EmployeeId, string? Note = null) : IRequest<ShiftAssignmentDto>;

public record RemoveEmployeeFromShiftCommand(Guid ShiftId, Guid EmployeeId) : IRequest;

public class ShiftHandlers
{
    private static async Task ValidateTemplateAsync(IQualityCycleRepository? repository, Guid? templateId, Guid companyId, Guid branchId, CancellationToken ct)
    {
        if (repository is null || !templateId.HasValue) return;
        var template = await repository.GetTemplateAsync(templateId.Value, ct) ?? throw new NotFoundException("QualityCycleTemplate", templateId.Value);
        if (!template.IsActive || (template.CompanyId.HasValue && template.CompanyId != companyId) || (template.BranchId.HasValue && template.BranchId != branchId))
            throw new ShiftConflictException("Choose an active template belonging to this customer/branch.");
    }
    public class CreateShiftCommandHandler : IRequestHandler<CreateShiftCommand, ShiftDto>
    {
        private readonly IShiftRepository _repository;
        private readonly ICompanyRepository _companyRepository;
        private readonly IBranchRepository _branchRepository;
        private readonly IQualityCycleRepository? _qualityCycles;

        private readonly ITenantProfileRepository? _profiles;
        private readonly ITenantContext? _tenant;
        private readonly IShiftBillingRepository? _billing;

        public CreateShiftCommandHandler(
            IShiftRepository repository,
            ICompanyRepository companyRepository,
            IBranchRepository branchRepository, IQualityCycleRepository? qualityCycles = null,
            ITenantProfileRepository? profiles = null, ITenantContext? tenant = null, IShiftBillingRepository? billing = null)
        {
            _repository = repository;
            _companyRepository = companyRepository;
            _branchRepository = branchRepository;
            _qualityCycles = qualityCycles;
            _profiles = profiles;
            _tenant = tenant;
            _billing = billing;
        }

        public async Task<ShiftDto> Handle(CreateShiftCommand request, CancellationToken ct)
        {
            // Ensure the referenced parent entities exist before persisting the shift, so the
            // admin API cannot create a shift pointing at a non-existent company or branch.
            _ = await _companyRepository.GetAsync(request.CompanyId, ct)
                ?? throw new NotFoundException("Company", request.CompanyId);

            var branch = await _branchRepository.GetAsync(request.BranchId, ct)
                ?? throw new NotFoundException("Branch", request.BranchId);
            if (branch.CompanyId != request.CompanyId)
            {
                throw new NotFoundException("Branch", request.BranchId);
            }
            ShiftNaming.EnsureDetails(branch);

            await ValidateTemplateAsync(_qualityCycles, request.QualityCycleTemplateId, request.CompanyId, request.BranchId, ct);
            var (_, zone) = await TenantTimeZone.LoadAsync(_profiles, _tenant, ct);
            EnsureOneTimeTimesExist(request.Schedule, zone);
            var priceVersion = ShiftBillingSettingsService.ChooseBranchPrice(branch, request.PriceEffectiveFrom,
                DateOnly.FromDateTime(TenantTimeZone.LocalDate(DateTime.UtcNow, zone)));
            var shift = Shift.Create(
                request.CompanyId,
                request.BranchId,
                ShiftNaming.Build(branch),
                request.Schedule,
                request.Notes,
                request.ValidFrom,
                request.ValidUntil,
                request.QualityCycleTemplateId);
            if (request.Schedule.Type == ShiftScheduleType.OnCallFlexible)
            {
                // A property has one on-call work order and all its visits sit on it, so it is the property's main shift.
                // shortcut: two admins creating it in the same instant both pass this check and the later save wins; rare, both are empty.
                var mainId = Shift.BranchMainId(branch.Id);
                if (await _repository.GetAsync(mainId, ct) is { } existing)
                    throw new ShiftConflictException(existing.IsActive
                        ? "This branch already has a work order. Add visits to it instead."
                        : "This branch's work order is deactivated. Reactivate it instead of creating a new one.");
                if (request.PricingMode is not null)
                    throw new ShiftConflictException("An on-call work order bills each visit at the branch price. Choose the branch price, or change the branch price.");
                shift.Id = mainId; shift.IsBranchMain = true;
            }
            shift.EnsureQualityCycleHistory();
            shift.SetContractPrice(request.PricingMode, request.RateNet, request.VatRatePercent);
            await _repository.SaveAsync(shift, ct);
            if (priceVersion is not null && _billing is not null)
                await _billing.SaveAsync(new ShiftBillingProfile { Id = shift.Id, ShiftId = shift.Id, BranchPriceEffectiveFrom = priceVersion.EffectiveFrom }, ct);
            return MapShift(shift);
        }
    }

    public class UpdateShiftCommandHandler : IRequestHandler<UpdateShiftCommand, ShiftDto>
    {
        private readonly IShiftRepository _repository;

        private readonly ICompanyRepository? _companies;
        private readonly IBranchRepository? _branches;
        private readonly IQualityCycleRepository? _qualityCycles;
        private readonly IQualityCycleDispatcher? _dispatcher;
        private readonly ITenantProfileRepository? _profiles;
        private readonly ITenantContext? _tenant;
        public UpdateShiftCommandHandler(IShiftRepository repository, ICompanyRepository? companies = null,
            IBranchRepository? branches = null, IQualityCycleRepository? qualityCycles = null, IQualityCycleDispatcher? dispatcher = null,
            ITenantProfileRepository? profiles = null, ITenantContext? tenant = null)
        {
            _repository = repository; _companies = companies; _branches = branches; _qualityCycles = qualityCycles; _dispatcher = dispatcher;
            _profiles = profiles; _tenant = tenant;
        }

        public async Task<ShiftDto> Handle(UpdateShiftCommand request, CancellationToken ct)
        {
            var shift = await _repository.GetAsync(request.Id, ct)
                ?? throw new NotFoundException("Shift", request.Id);
            CleaningSuite.Application.Partners.PartnerShiftGuard.EnsureOrdinary(shift);
            CleaningSuite.Application.Partners.PartnerShiftGuard.EnsureMainStaysPut(shift, request.CompanyId, request.BranchId, request.Schedule);
            if (_companies is not null) _ = await _companies.GetAsync(request.CompanyId, ct) ?? throw new NotFoundException("Company", request.CompanyId);
            var name = request.Name;
            if (_branches is not null) {
                var branch = await _branches.GetAsync(request.BranchId, ct) ?? throw new NotFoundException("Branch", request.BranchId);
                if (branch.CompanyId != request.CompanyId) throw new NotFoundException("Branch", request.BranchId);
                ShiftNaming.EnsureDetails(branch);
                name = ShiftNaming.Build(branch);
            }
            await ValidateTemplateAsync(_qualityCycles, request.QualityCycleTemplateId, request.CompanyId, request.BranchId, ct);
            var (_, zone) = await TenantTimeZone.LoadAsync(_profiles, _tenant, ct);
            EnsureOneTimeTimesExist(request.Schedule, zone);
            shift.EnsureQualityCycleHistory();
            if (request.ChangePrice) shift.SetContractPrice(request.PricingMode, request.RateNet, request.VatRatePercent);
            shift.Update(
                request.CompanyId,
                request.BranchId,
                name,
                request.Schedule,
                request.Notes,
                request.IsActive,
                request.ValidFrom ?? shift.ValidFrom,
                request.ValidUntil,
                request.QualityCycleTemplateId);
            if (shift.QualityCyclePlans.Count > 0 || shift.QualityCycleTemplateId.HasValue)
                shift.RecordQualityCyclePlan(DateTime.UtcNow);
            await _repository.SaveAsync(shift, ct);
            if (_dispatcher is not null && shift.IsActive) await _dispatcher.EnsureUpcomingAsync(shift.Id, ct);
            return MapShift(shift);
        }
    }

    public class DeactivateShiftCommandHandler : IRequestHandler<DeactivateShiftCommand>
    {
        private readonly IShiftRepository _repository;

        public DeactivateShiftCommandHandler(IShiftRepository repository)
        {
            _repository = repository;
        }

        public async Task Handle(DeactivateShiftCommand request, CancellationToken ct)
        {
            var shift = await _repository.GetAsync(request.Id, ct)
                ?? throw new NotFoundException("Shift", request.Id);
            CleaningSuite.Application.Partners.PartnerShiftGuard.EnsureOrdinary(shift);
            await CleaningSuite.Application.Partners.PartnerShiftGuard.EnsureNoBookingsAsync(_repository, shift, ct);
            shift.EnsureQualityCycleHistory();
            shift.Deactivate();
            shift.RecordQualityCyclePlan(DateTime.UtcNow);
            var now = DateTime.UtcNow;
            var released = new List<ShiftAssignment>();
            foreach (var assignment in await _repository.ListAssignmentsByShiftAsync(shift.Id, ct))
            {
                if (!assignment.IsActive) continue;
                assignment.Release(now);
                released.Add(assignment);
            }
            // The shift and its releases commit together, so a failure never leaves a half-deactivated shift.
            await _repository.SaveDeactivationAsync(shift, released, ct);
        }
    }

    public class ListShiftsQueryHandler : IRequestHandler<ListShiftsQuery, IReadOnlyList<ShiftDto>>
    {
        private readonly IShiftRepository _repository;
        private readonly IQualityCycleRepository _forms;

        // Required, so a missing registration fails at resolution instead of silently hiding completed visits.
        public ListShiftsQueryHandler(IShiftRepository repository, IQualityCycleRepository forms)
        {
            _repository = repository;
            _forms = forms;
        }

        public async Task<IReadOnlyList<ShiftDto>> Handle(ListShiftsQuery request, CancellationToken ct)
        {
            var shifts = request.IncludeInactive
                ? (await _repository.ListIncludingInactiveAsync(ct)).Where(s => (!request.CompanyId.HasValue || s.CompanyId == request.CompanyId)
                    && (!request.BranchId.HasValue || s.BranchId == request.BranchId)).ToList()
                : await _repository.ListAsync(request.CompanyId, request.BranchId, ct);
            var completed = await CompletedOneTimeShiftIdsAsync(shifts, _forms, ct);
            return shifts.Select(shift => MapShift(shift) with { IsCompleted = completed.Contains(shift.Id) }).ToList();
        }
    }

    /// <summary>A one-time visit is completed once its checklist has been submitted. Recurring shifts stay live.
    /// One batched lookup for all one-time shifts, never one query per shift.</summary>
    private static async Task<IReadOnlySet<Guid>> CompletedOneTimeShiftIdsAsync(IReadOnlyList<Shift> shifts, IQualityCycleRepository forms, CancellationToken ct)
    {
        var oneTimeIds = shifts.Where(s => s.Schedule.IsOneTime).Select(s => s.Id).ToList();
        return oneTimeIds.Count == 0 ? new HashSet<Guid>() : await forms.ListShiftIdsWithSubmittedFormAsync(oneTimeIds, ct);
    }

    public class ListShiftPageQueryHandler : IRequestHandler<ListShiftPageQuery, ShiftPage>
    {
        public static readonly IReadOnlyList<string> Tabs = ShiftTabs.All;
        private readonly IShiftRepository _repository;

        public ListShiftPageQueryHandler(IShiftRepository repository)
        {
            _repository = repository;
        }

        public async Task<ShiftPage> Handle(ListShiftPageQuery request, CancellationToken ct)
        {
            await _repository.EnsureTabsAsync(ct);
            var counts = await _repository.CountTabsAsync(request.CompanyId, request.BranchId, ct);
            var search = string.IsNullOrWhiteSpace(request.Search) ? null : request.Search.Trim();
            var (shifts, total) = await _repository.ListTabPageAsync(request.Tab, request.CompanyId, request.BranchId, search, request.Skip, request.Take, ct, request.ScheduleType);
            return new ShiftPage(shifts.Select(s => MapShift(s) with { IsCompleted = s.ChecklistCompleted }).ToList(), total, counts);
        }
    }

    public sealed class ReactivateShiftCommandHandler(IShiftRepository repository, ICompanyRepository companies,
        IBranchRepository branches, IQualityCycleDispatcher dispatcher) : IRequestHandler<ReactivateShiftCommand, ShiftDto>
    {
        public async Task<ShiftDto> Handle(ReactivateShiftCommand request, CancellationToken ct)
        {
            var shift = await repository.GetAsync(request.Id, ct) ?? throw new NotFoundException("Shift", request.Id);
            CleaningSuite.Application.Partners.PartnerShiftGuard.EnsureOrdinary(shift);
            var company = await companies.GetAsync(shift.CompanyId, ct) ?? throw new NotFoundException("Company", shift.CompanyId);
            var branch = await branches.GetAsync(shift.BranchId, ct) ?? throw new NotFoundException("Branch", shift.BranchId);
            if (branch.CompanyId != company.Id) throw new NotFoundException("Branch", shift.BranchId);
            if (!company.IsActive || !branch.IsActive) throw new ShiftConflictException("The customer and branch must be active before reactivating this work order.");
            if (shift.IsActive) return MapShift(shift);
            shift.EnsureQualityCycleHistory();
            shift.Update(shift.CompanyId, shift.BranchId, shift.Name, shift.Schedule, shift.Notes, true,
                shift.ValidFrom, shift.ValidUntil, shift.QualityCycleTemplateId);
            shift.RecordQualityCyclePlan(DateTime.UtcNow);
            await repository.SaveAsync(shift, ct);
            await dispatcher.EnsureUpcomingAsync(shift.Id, ct);
            return MapShift(shift);
        }
    }

    // Required: a missing started-visit check would let a shift with uninvoiced work be deleted without any error.
    public sealed class DeleteShiftCommandHandler(IShiftRepository shifts, IQualityCycleRepository forms,
        CleaningSuite.Application.Partners.IPartnerStore? partnerStore = null)
        : IRequestHandler<DeleteShiftCommand>
    {
        public async Task Handle(DeleteShiftCommand request, CancellationToken ct)
        {
            var shift = await shifts.GetAsync(request.Id, ct) ?? throw new NotFoundException("Shift", request.Id);
            await CleaningSuite.Application.Partners.PartnerShiftGuard.EnsureDeletableAsync(shift, partnerStore, ct);
            await CleaningSuite.Application.Partners.PartnerShiftGuard.EnsureNoBookingsAsync(shifts, shift, ct);
            if (shift.IsActive) throw new InactiveRecordDeleteConflictException("Deactivate the work order before deleting it.");
            // Started or submitted visit records carry completed work that may not be invoiced yet; deleting the shift would remove it.
            if ((await forms.ListFormsAsync(shift.Id, null, null, ct)).Any(f => f.IsSubmitted || f.StartedAtUtc.HasValue))
                throw new InactiveRecordDeleteConflictException("This work order has started or completed visits that may not be invoiced yet. Keep it deactivated so its work and billing stay available.");
            await shifts.DeleteAsync(shift.Id, ct);
        }
    }

    public class ListShiftAssignmentsQueryHandler : IRequestHandler<ListShiftAssignmentsQuery, IReadOnlyList<ShiftAssignmentDto>>
    {
        private readonly IShiftRepository _repository;

        public ListShiftAssignmentsQueryHandler(IShiftRepository repository)
        {
            _repository = repository;
        }

        public async Task<IReadOnlyList<ShiftAssignmentDto>> Handle(ListShiftAssignmentsQuery request, CancellationToken ct)
        {
            var assignments = await _repository.ListAssignmentsByShiftAsync(request.ShiftId, ct);
            return assignments.Select(MapAssignment).ToList();
        }
    }

    public sealed class ListShiftAssigneeNamesQueryHandler(IShiftRepository shifts, IEmployeeRepository employees)
        : IRequestHandler<ListShiftAssigneeNamesQuery, IReadOnlyDictionary<Guid, IReadOnlyList<string>>>
    {
        public async Task<IReadOnlyDictionary<Guid, IReadOnlyList<string>>> Handle(ListShiftAssigneeNamesQuery request, CancellationToken ct)
        {
            var assignments = await shifts.ListActiveAssignmentsAsync(request.ShiftIds, ct);
            var names = (await employees.ListAsync(includeInactive: true, ct)).ToDictionary(e => e.Id, e => $"{e.FirstName} {e.LastName}".Trim());
            return assignments
                .Where(a => names.ContainsKey(a.EmployeeId))
                .GroupBy(a => a.ShiftId)
                .ToDictionary(g => g.Key, g => (IReadOnlyList<string>)g.Select(a => names[a.EmployeeId]).OrderBy(n => n).ToList());
        }
    }

    public sealed class ListShiftAssignmentCountsQueryHandler(IShiftRepository repository)
        : IRequestHandler<ListShiftAssignmentCountsQuery, IReadOnlyDictionary<Guid, int>>
    {
        public Task<IReadOnlyDictionary<Guid, int>> Handle(ListShiftAssignmentCountsQuery request, CancellationToken ct) =>
            repository.CountActiveAssignmentsByShiftAsync(ct);
    }

    public class GetShiftQueryHandler : IRequestHandler<GetShiftQuery, ShiftDto>
    {
        private readonly IShiftRepository _repository;

        public GetShiftQueryHandler(IShiftRepository repository)
        {
            _repository = repository;
        }

        public async Task<ShiftDto> Handle(GetShiftQuery request, CancellationToken ct)
        {
            var shift = await _repository.GetAsync(request.Id, ct)
                ?? throw new NotFoundException("Shift", request.Id);
            return MapShift(shift);
        }
    }

    public class GetShiftOccurrencesQueryHandler : IRequestHandler<GetShiftOccurrencesQuery, IReadOnlyList<ShiftOccurrenceDto>>
    {
        private readonly IShiftRepository _repository;
        private readonly ITenantProfileRepository? _profiles;
        private readonly ITenantContext? _tenant;
        private readonly IQualityCycleRepository? _forms;
        private readonly TimeProvider _clock;

        public GetShiftOccurrencesQueryHandler(IShiftRepository repository, ITenantProfileRepository? profiles = null, ITenantContext? tenant = null, IQualityCycleRepository? forms = null, TimeProvider? clock = null)
        {
            _repository = repository;
            _profiles = profiles;
            _tenant = tenant; _forms = forms; _clock = clock ?? TimeProvider.System;
        }

        public async Task<IReadOnlyList<ShiftOccurrenceDto>> Handle(GetShiftOccurrencesQuery request, CancellationToken ct)
        {
            // Query-string DateTime binding yields DateTimeKind.Unspecified. Inputs select
            // inclusive calendar dates, interpreted in the tenant's time zone.
            var from = NormalizeUtc(request.From);
            var to = NormalizeUtc(request.To);

            var shift = await _repository.GetAsync(request.ShiftId, ct)
                ?? throw new NotFoundException("Shift", request.ShiftId);
            var (_, zone) = await TenantTimeZone.LoadAsync(_profiles, _tenant, ct);
            var localFrom = TenantTimeZone.LocalDate(from, zone);
            var localTo = TenantTimeZone.LocalDate(to, zone);
            var roster = await _repository.ResolveRosterAsync(shift, TenantTimeZone.StartOfLocalDay(localFrom, zone),
                TenantTimeZone.StartOfLocalDay(localTo.AddDays(1), zone), zone, ct, includeCancelled: true);
            var saved = _forms is null ? [] : await _forms.ListFormsAsync(shift.Id, null, null, ct) ?? [];
            var nowUtc = _clock.GetUtcNow().UtcDateTime;
            var today = TenantTimeZone.LocalDate(nowUtc, zone);
            var windowFrom = TenantTimeZone.StartOfLocalDay(localFrom, zone);
            var windowTo = TenantTimeZone.StartOfLocalDay(localTo.AddDays(1), zone);
            // Every changed or manual visit in the window: a main shift's visits carry their number and offer; any visit can carry notes.
            var visitRecords = (await _repository.ListOccurrenceExceptionsAsync(shift.Id, windowFrom, windowTo, ct) ?? [])
                .GroupBy(x => x.Id).ToDictionary(x => x.Key, x => x.First());
            var cancelledVisits = await _repository.ListCancelledVisitsAsync(shift.Id, windowFrom, windowTo, ct) ?? [];
            var visits = roster.Select(entry => {
                var reason = entry.IsCancelled ? "Restore the cancelled visit before assigning employees."
                    : TenantTimeZone.LocalDate(entry.Occurrence.StartUtc, zone) < today ? "Past visits cannot be reassigned."
                    : saved.Any(f => (f.IsSubmitted || f.StartedAtUtc.HasValue)
                        && (f.ShiftOccurrenceUtc == entry.Occurrence.StartUtc || f.ShiftOccurrenceUtc == entry.OriginalStartUtc))
                        ? "Started or completed work cannot be reassigned." : null;
                var occurrenceForms = saved.Where(f => f.ShiftDeletedUtc is null
                    && (f.ShiftOccurrenceUtc == entry.Occurrence.StartUtc || f.ShiftOccurrenceUtc == entry.OriginalStartUtc)).ToArray();
                var workStatus = WorkQueueRules.OccurrenceWorkStatus(entry, occurrenceForms, nowUtc);
                var dto = ShiftRosterReader.ToDto(entry) with { CanAssign = reason is null, AssignmentLockReason = reason, WorkStatus = workStatus };
                if (shift.IsBranchMain && entry.ExtraExceptionId is { } visitId && visitRecords.TryGetValue(visitId, out var visit))
                    return dto with { VisitNumber = visit.Sequence, VisitSource = visit.Source, VisitNotes = visit.Notes, VisitCleaningType = visit.CleaningType ?? CleaningTypes.Normal,
                        OfferedEmployeeId = visit.OfferedEmployeeId, OfferRevision = visit.OfferRevision, IsPartnerBooking = visit.PartnerRequestId.HasValue };
                return dto.ExceptionId is { } changeId && visitRecords.TryGetValue(changeId, out var change) && change.Notes is not null
                    ? dto with { VisitNotes = change.Notes } : dto;
            });
            return visits.Concat(cancelledVisits.Select(MapCancelled)).OrderBy(x => x.StartUtc).ToList();
        }
    }

    public sealed class SaveShiftOccurrenceExceptionCommandHandler(IShiftRepository shifts,
        IEmployeeRepository employees, ITenantProfileRepository? profiles = null,
        ITenantContext? tenant = null, IQualityCycleDispatcher? dispatcher = null,
        IQualityCycleRepository? forms = null, IInvoiceRepository? invoices = null, IShiftWorkReservation? reservation = null)
        : IRequestHandler<SaveShiftOccurrenceExceptionCommand, ShiftOccurrenceDto>
    {
        private async Task<string?> LockReason(Guid shiftId, DateTime startUtc, CancellationToken ct) =>
            BranchMainShifts.VisitLockReason(
                forms is null ? Array.Empty<QualityCycleForm>() : await forms.ListFormsAsync(shiftId, null, null, ct) ?? Array.Empty<QualityCycleForm>(),
                invoices is null ? Array.Empty<Invoice>() : await invoices.ListAsync(null, null, ct) ?? Array.Empty<Invoice>(),
                shiftId, startUtc);

        public async Task<ShiftOccurrenceDto> Handle(SaveShiftOccurrenceExceptionCommand request, CancellationToken ct)
        {
            // Changes to a main shift's visits are serialised with work, invoicing and offers.
            await using var lease = reservation is null ? null : await reservation.AcquireAsync(ct);
            var (shift, item, zone) = await PrepareAsync(request, ct);
            var candidate = await CandidateAsync(shifts, shift, [item], zone, ct);
            await VisitAssignmentSafety.CheckConflicts(shifts, shift, candidate, zone, ct);
            await shifts.SaveOccurrenceExceptionAsync(item, ct);
            if (dispatcher is not null) await dispatcher.EnsureUpcomingAsync(shift.Id, ct);
            return MapOccurrence(item);
        }

        /// <summary>Checks a visit change and builds the visit's change record, without saving it or checking overlaps.</summary>
        internal async Task<(Shift Shift, ShiftOccurrenceException Item, TimeZoneInfo Zone)> PrepareAsync(SaveShiftOccurrenceExceptionCommand request, CancellationToken ct)
        {
            var shift = await shifts.GetAsync(request.ShiftId, ct)
                ?? throw new NotFoundException("Shift", request.ShiftId);
            CleaningSuite.Application.Partners.PartnerShiftGuard.EnsureOrdinary(shift);
            if (!shift.IsActive) throw new ShiftConflictException("Activate the work order before changing its visits.");
            // A main shift's visits are numbered and offered to an employee, which only Add visit does.
            if (shift.IsBranchMain && request.Status == ShiftOccurrenceExceptionStatus.Extra && !request.Id.HasValue)
                throw new ShiftConflictException("Add visits to this work order with Add visit, so each one gets its number and its employee's offer.");

            var (_, zone) = await TenantTimeZone.LoadAsync(profiles, tenant, ct);
            var start = NormalizeUtc(request.StartUtc); var end = NormalizeUtc(request.EndUtc);
            DateTime? original = request.OriginalStartUtc.HasValue ? NormalizeUtc(request.OriginalStartUtc.Value) : null;
            if (request.Status != ShiftOccurrenceExceptionStatus.Extra)
            {
                var localDate = TenantTimeZone.LocalDate(original!.Value, zone);
                var scheduled = ShiftScheduleCalculator.GenerateOccurrences(shift, localDate, localDate, zone)
                    .SingleOrDefault(x => NormalizeUtc(x.StartUtc) == original.Value);
                if (scheduled is null) throw new ShiftConflictException("The selected scheduled visit no longer exists.");
            }

            if (request.EmployeeId.HasValue)
            {
                var employee = await employees.GetByIdAsync(request.EmployeeId.Value, ct)
                    ?? throw new NotFoundException("Employee", request.EmployeeId.Value);
                if (!employee.IsActive || !CleaningSuite.Domain.Employees.Employee.IsWorkRole(employee.Role)) throw new ShiftConflictException("Choose an active employee.");
            }

            ShiftOccurrenceException? item = null;
            if (request.Id.HasValue)
            {
                item = await shifts.GetOccurrenceExceptionAsync(request.Id.Value, ct);
                if (item is null || item.ShiftId != shift.Id) throw new NotFoundException("ShiftOccurrenceException", request.Id.Value);
                CleaningSuite.Application.Partners.PartnerShiftGuard.EnsureOrdinary(item);
            }
            else if (original.HasValue)
                item = await shifts.GetOccurrenceExceptionByOriginalAsync(shift.Id, original.Value, ct);

            if (item is null)
                item = ShiftOccurrenceException.Create(shift.Id, original, start, end, request.Status, request.Reason, request.EmployeeId);
            else
            {
                // Work records and invoice lines are keyed by the visit's start, so a visit with work or an invoice keeps its time.
                if (shift.IsBranchMain && (item.StartUtc != start || item.EndUtc != end) && await LockReason(shift.Id, item.StartUtc, ct) is { } lockReason)
                    throw new ShiftConflictException($"{lockReason}, so its time cannot be changed.");
                // Two visits of a main shift never share a start: work records and invoice lines find a visit by it.
                if (shift.IsBranchMain && (await shifts.ListOccurrenceExceptionsAsync(shift.Id, start, start.AddSeconds(1), ct) ?? [])
                    .Any(x => x.Id != item.Id && x.StartUtc == start))
                    throw new ShiftConflictException("Another visit on this work order starts at the same time. Choose a different start time.");
                // On a main shift the employee is set through the visit's offer, so a time change keeps whoever holds it.
                item.Update(shift.Id, original, start, end, request.Status, request.Reason, shift.IsBranchMain ? item.EmployeeId : request.EmployeeId);
            }
            if (request.Notes is not null) item.Notes = string.IsNullOrWhiteSpace(request.Notes) ? null : request.Notes.Trim();
            return (shift, item, zone);
        }

        /// <summary>The visits these unsaved change records make on one work order, with who works each one.</summary>
        internal static async Task<List<ShiftVisitRosterEntry>> CandidateAsync(IShiftRepository shifts, Shift shift,
            IReadOnlyList<ShiftOccurrenceException> items, TimeZoneInfo zone, CancellationToken ct)
        {
            var ids = items.Select(x => x.Id).ToHashSet();
            var rangeFrom = items.Min(x => TenantTimeZone.LocalDatesForUtcRange(x.StartUtc, x.EndUtc, zone).Item1);
            var rangeTo = items.Max(x => TenantTimeZone.LocalDatesForUtcRange(x.StartUtc, x.EndUtc, zone).Item2);
            var changes = (await shifts.ListOccurrenceExceptionsAsync(shift.Id,
                TenantTimeZone.StartOfLocalDay(rangeFrom, zone), TenantTimeZone.StartOfLocalDay(rangeTo.AddDays(1), zone), ct) ?? [])
                .Where(x => !ids.Contains(x.Id)).Concat(items);
            var history = await shifts.ListAssignmentHistoryAsync(shift.Id, ct) ?? [];
            var overrides = await shifts.ListOccurrenceAssignmentsAsync(shift.Id, ct) ?? [];
            return ShiftVisitRoster.Resolve(shift.Id, ShiftScheduleCalculator.GenerateOccurrences(shift, rangeFrom, rangeTo, zone), changes, history, overrides,
                legacyStartUtc: shift.ValidFrom.HasValue ? TenantTimeZone.StartOfLocalDay(shift.ValidFrom.Value.Date, zone) : null)
                .Where(x => x.Occurrence.ExceptionId is { } id && ids.Contains(id)).ToList();
        }
    }

    public sealed class ReorderVisitsCommandHandler(IShiftRepository shifts,
        IEmployeeRepository employees, ITenantProfileRepository? profiles = null,
        ITenantContext? tenant = null, IQualityCycleDispatcher? dispatcher = null,
        IQualityCycleRepository? forms = null, IInvoiceRepository? invoices = null, IShiftWorkReservation? reservation = null)
        : IRequestHandler<ReorderVisitsCommand, IReadOnlyList<ShiftOccurrenceDto>>
    {
        /// <summary>More than a full day of visits for one employee.</summary>
        public const int MaxMoves = 20;

        public async Task<IReadOnlyList<ShiftOccurrenceDto>> Handle(ReorderVisitsCommand request, CancellationToken ct)
        {
            if (request.Moves is not { Count: > 0 and <= MaxMoves })
                throw new ShiftConflictException($"Choose between 1 and {MaxMoves} visits to reorder.");
            if (string.IsNullOrWhiteSpace(request.Reason)) throw new ShiftConflictException("Give a reason for the new order.");
            if (request.Moves.Any(m => m.Status is not (ShiftOccurrenceExceptionStatus.Moved or ShiftOccurrenceExceptionStatus.Extra)))
                throw new ShiftConflictException("Only visit times can be changed when reordering visits.");
            if (request.Moves.Any(m => m.Status == ShiftOccurrenceExceptionStatus.Extra ? !m.Id.HasValue : !m.OriginalStartUtc.HasValue))
                throw new ShiftConflictException("Each visit to reorder must name the visit it moves.");
            if (request.Moves.Any(m => m.EndUtc <= m.StartUtc)) throw new ShiftConflictException("Each visit must end after it starts.");
            if (request.Moves.GroupBy(m => (m.ShiftId, m.Status == ShiftOccurrenceExceptionStatus.Extra ? (object?)m.Id : m.OriginalStartUtc)).Any(g => g.Count() > 1))
                throw new ShiftConflictException("The same visit is listed twice.");

            // One hold for the whole reorder, so nothing changes these visits between the checks and the save.
            await using var lease = reservation is null ? null : await reservation.AcquireAsync(ct);
            var single = new SaveShiftOccurrenceExceptionCommandHandler(shifts, employees, profiles, tenant, dispatcher, forms, invoices);
            var prepared = new List<(Shift Shift, ShiftOccurrenceException Item, TimeZoneInfo Zone)>();
            foreach (var move in request.Moves)
            {
                await EnsureNotStartedAsync(move, ct);
                prepared.Add(await single.PrepareAsync(new SaveShiftOccurrenceExceptionCommand(move.ShiftId, move.Id, move.OriginalStartUtc,
                    move.StartUtc, move.EndUtc, move.Status, request.Reason.Trim(), move.EmployeeId), ct));
            }
            var zone = prepared[0].Zone;
            var changes = new List<(Shift Shift, IReadOnlyList<ShiftVisitRosterEntry> Candidate)>();
            foreach (var group in prepared.GroupBy(x => x.Shift.Id))
            {
                var shift = group.First().Shift; var items = group.Select(x => x.Item).ToList();
                var candidate = await SaveShiftOccurrenceExceptionCommandHandler.CandidateAsync(shifts, shift, items, zone, ct);
                // Only this employee's own visits, worked alone: reordering never moves another person's work.
                if (candidate.Count != items.Count || candidate.Any(c => c.IsCancelled || c.EmployeeIds.Count != 1 || c.EmployeeIds[0] != request.EmployeeId))
                    throw new ShiftConflictException("Only visits this employee works alone can be reordered. Reload and try again.");
                changes.Add((shift, candidate));
            }
            await VisitAssignmentSafety.CheckConflicts(shifts, changes, zone, ct);
            await shifts.SaveOccurrenceExceptionsAsync(prepared.Select(x => x.Item).ToList(), ct);
            if (dispatcher is not null) foreach (var shiftId in prepared.Select(x => x.Shift.Id).Distinct()) await dispatcher.EnsureUpcomingAsync(shiftId, ct);
            return prepared.Select(x => MapOccurrence(x.Item)).ToList();
        }

        // The same rule the scheduling pipeline applies to a single move: started or completed visits keep their time.
        private async Task EnsureNotStartedAsync(VisitMove move, CancellationToken ct)
        {
            if (forms is null) return;
            var times = new HashSet<DateTime> { move.StartUtc };
            if (move.OriginalStartUtc is { } original) times.Add(original);
            if (move.Id is { } id && await shifts.GetOccurrenceExceptionAsync(id, ct) is { } saved && saved.ShiftId == move.ShiftId) times.Add(saved.StartUtc);
            var evidence = await forms.ListFormsAsync(move.ShiftId, null, null, ct) ?? [];
            if (evidence.Any(f => (f.IsSubmitted || f.StartedAtUtc.HasValue) && times.Contains(f.ShiftOccurrenceUtc)))
                throw new ShiftConflictException("Started or completed visits cannot be moved, cancelled or restored.");
        }
    }

    public sealed class DeleteShiftOccurrenceExceptionCommandHandler(IShiftRepository shifts, ITenantProfileRepository? profiles = null, ITenantContext? tenant = null,
        IQualityCycleRepository? forms = null, IInvoiceRepository? invoices = null)
        : IRequestHandler<DeleteShiftOccurrenceExceptionCommand>
    {
        private async Task<string?> LockReason(Guid shiftId, DateTime startUtc, CancellationToken ct) =>
            BranchMainShifts.VisitLockReason(
                forms is null ? Array.Empty<QualityCycleForm>() : await forms.ListFormsAsync(shiftId, null, null, ct) ?? Array.Empty<QualityCycleForm>(),
                invoices is null ? Array.Empty<Invoice>() : await invoices.ListAsync(null, null, ct) ?? Array.Empty<Invoice>(),
                shiftId, startUtc);

        public async Task Handle(DeleteShiftOccurrenceExceptionCommand request, CancellationToken ct)
        {
            var shift = await shifts.GetAsync(request.ShiftId, ct) ?? throw new NotFoundException("Shift", request.ShiftId);
            CleaningSuite.Application.Partners.PartnerShiftGuard.EnsureOrdinary(shift);
            var item = await shifts.GetOccurrenceExceptionAsync(request.Id, ct);
            if (item is null || item.ShiftId != request.ShiftId) throw new NotFoundException("ShiftOccurrenceException", request.Id);
            CleaningSuite.Application.Partners.PartnerShiftGuard.EnsureOrdinary(item);
            // A main shift's visit is the only record of that work: once started it stays, with its work records.
            if (shift.IsBranchMain && await LockReason(shift.Id, item.StartUtc, ct) is { } lockReason)
                throw new ShiftConflictException($"{lockReason}, so it cannot be deleted.");
            if (item.OriginalStartUtc.HasValue)
            {
                var (_, zone) = await TenantTimeZone.LoadAsync(profiles, tenant, ct);
                var day = TenantTimeZone.LocalDate(item.OriginalStartUtc.Value, zone);
                var changes = (await shifts.ListOccurrenceExceptionsAsync(shift.Id, TenantTimeZone.StartOfLocalDay(day, zone), TenantTimeZone.StartOfLocalDay(day.AddDays(1), zone), ct) ?? []).Where(x => x.Id != item.Id);
                var history = await shifts.ListAssignmentHistoryAsync(shift.Id, ct) ?? [];
                var overrides = await shifts.ListOccurrenceAssignmentsAsync(shift.Id, ct) ?? [];
                var restored = ShiftVisitRoster.Resolve(shift.Id, ShiftScheduleCalculator.GenerateOccurrences(shift, day, day, zone), changes, history, overrides,
                    legacyStartUtc: shift.ValidFrom.HasValue ? TenantTimeZone.StartOfLocalDay(shift.ValidFrom.Value.Date, zone) : null)
                    .Where(x => x.OriginalStartUtc == item.OriginalStartUtc && !x.ExtraExceptionId.HasValue).ToList();
                await VisitAssignmentSafety.CheckConflicts(shifts, shift, restored, zone, ct);
            }
            await shifts.DeleteOccurrenceExceptionAsync(item.Id, ct);
        }
    }

    public sealed class CancelManualVisitCommandHandler(IShiftRepository shifts, IQualityCycleRepository? forms = null,
        IInvoiceRepository? invoices = null, IShiftWorkReservation? reservation = null, TimeProvider? clock = null)
        : IRequestHandler<CancelManualVisitCommand, ShiftOccurrenceDto>
    {
        public async Task<ShiftOccurrenceDto> Handle(CancelManualVisitCommand request, CancellationToken ct)
        {
            await using var lease = reservation is null ? null : await reservation.AcquireAsync(ct);
            var shift = await shifts.GetAsync(request.ShiftId, ct) ?? throw new NotFoundException("Shift", request.ShiftId);
            CleaningSuite.Application.Partners.PartnerShiftGuard.EnsureOrdinary(shift);
            var visit = await shifts.GetOccurrenceExceptionAsync(request.VisitId, ct);
            if (visit is null || visit.ShiftId != shift.Id) throw new NotFoundException("Visit", request.VisitId);
            if (visit.Status != ShiftOccurrenceExceptionStatus.Extra)
                throw new ShiftConflictException("This is a scheduled visit. Cancel it with Change visit.");
            CleaningSuite.Application.Partners.PartnerShiftGuard.EnsureOrdinary(visit);
            // A visit with started work or on an invoice is the record of that work, so it stays.
            var lockReason = BranchMainShifts.VisitLockReason(
                forms is null ? Array.Empty<QualityCycleForm>() : await forms.ListFormsAsync(shift.Id, null, null, ct) ?? Array.Empty<QualityCycleForm>(),
                invoices is null ? Array.Empty<Invoice>() : await invoices.ListAsync(null, null, ct) ?? Array.Empty<Invoice>(),
                shift.Id, visit.StartUtc);
            if (lockReason is not null) throw new ShiftConflictException($"{lockReason}, so it cannot be cancelled.");
            var cancelled = CancelledVisit.From(visit, request.Status, request.Reason, (clock ?? TimeProvider.System).GetUtcNow().UtcDateTime);
            await shifts.CancelManualVisitAsync(cancelled, ct);
            return MapCancelled(cancelled);
        }
    }

    public sealed class RestoreManualVisitCommandHandler(IShiftRepository shifts, ITenantProfileRepository? profiles = null,
        ITenantContext? tenant = null, IQualityCycleDispatcher? dispatcher = null, IShiftWorkReservation? reservation = null)
        : IRequestHandler<RestoreManualVisitCommand, ShiftOccurrenceDto>
    {
        public async Task<ShiftOccurrenceDto> Handle(RestoreManualVisitCommand request, CancellationToken ct)
        {
            await using var lease = reservation is null ? null : await reservation.AcquireAsync(ct);
            var shift = await shifts.GetAsync(request.ShiftId, ct) ?? throw new NotFoundException("Shift", request.ShiftId);
            CleaningSuite.Application.Partners.PartnerShiftGuard.EnsureOrdinary(shift);
            if (!shift.IsActive) throw new ShiftConflictException("Activate the work order before restoring its visits.");
            var cancelled = await shifts.GetCancelledVisitAsync(request.VisitId, ct);
            if (cancelled is null || cancelled.ShiftId != shift.Id) throw new NotFoundException("Visit", request.VisitId);
            var visit = cancelled.Visit;
            if (await shifts.GetOccurrenceExceptionAsync(visit.Id, ct) is not null)
                throw new ShiftConflictException("This visit is already on the work order. Reload the visits.");
            // Two visits of a main shift never share a start: work records and invoice lines find a visit by it.
            if (shift.IsBranchMain && (await shifts.ListOccurrenceExceptionsAsync(shift.Id, visit.StartUtc, visit.StartUtc.AddSeconds(1), ct) ?? [])
                .Any(x => x.StartUtc == visit.StartUtc))
                throw new ShiftConflictException("Another visit on this work order starts at the same time. Move that visit first.");
            var (_, zone) = await TenantTimeZone.LoadAsync(profiles, tenant, ct);
            var (rangeFrom, rangeTo) = TenantTimeZone.LocalDatesForUtcRange(visit.StartUtc, visit.EndUtc, zone);
            var changes = (await shifts.ListOccurrenceExceptionsAsync(shift.Id,
                TenantTimeZone.StartOfLocalDay(rangeFrom, zone), TenantTimeZone.StartOfLocalDay(rangeTo.AddDays(1), zone), ct) ?? [])
                .Where(x => x.Id != visit.Id).Append(visit);
            var history = await shifts.ListAssignmentHistoryAsync(shift.Id, ct) ?? [];
            var overrides = await shifts.ListOccurrenceAssignmentsAsync(shift.Id, ct) ?? [];
            var candidate = ShiftVisitRoster.Resolve(shift.Id, ShiftScheduleCalculator.GenerateOccurrences(shift, rangeFrom, rangeTo, zone), changes, history, overrides,
                legacyStartUtc: shift.ValidFrom.HasValue ? TenantTimeZone.StartOfLocalDay(shift.ValidFrom.Value.Date, zone) : null)
                .Where(x => x.Occurrence.ExceptionId == visit.Id).ToList();
            await VisitAssignmentSafety.CheckConflicts(shifts, shift, candidate, zone, ct);
            // The visit row was deleted when it was cancelled, so it is stored as a new row with its original id.
            visit.Version = Guid.Empty;
            visit.UpdatedUtc = DateTime.UtcNow;
            await shifts.RestoreManualVisitAsync(cancelled, ct);
            if (dispatcher is not null) await dispatcher.EnsureUpcomingAsync(shift.Id, ct);
            return MapOccurrence(visit);
        }
    }

    public class AssignEmployeeToShiftCommandHandler : IRequestHandler<AssignEmployeeToShiftCommand, ShiftAssignmentDto>
    {
        // Default upper bound (in days) on the window used when checking for overlapping
        // assignments. Only the shift's own ValidFrom/ValidUntil define the window; when those
        // are open-ended this cap prevents generating an unbounded set of occurrences. It is a
        // constructor parameter so callers/tests can supply an explicit policy instead of relying
        // on a hidden constant.
        private const int DefaultMaxConflictWindowDays = 180;

        private readonly IShiftRepository _repository;
        private readonly IEmployeeRepository _employeeRepository;
        private readonly IQualityCycleRepository _qcRepository;
        private readonly IEmailSender _emailSender;
        private readonly int _maxConflictWindowDays;
        private readonly IQualityCycleDispatcher? _dispatcher;
        private readonly ITenantProfileRepository? _profiles;
        private readonly ITenantContext? _tenant;

        public AssignEmployeeToShiftCommandHandler(
            IShiftRepository repository,
            IEmployeeRepository employeeRepository,
            IQualityCycleRepository qcRepository,
            IEmailSender emailSender,
            int maxConflictWindowDays = DefaultMaxConflictWindowDays,
            IQualityCycleDispatcher? dispatcher = null,
            ITenantProfileRepository? profiles = null,
            ITenantContext? tenant = null)
        {
            if (maxConflictWindowDays <= 0)
            {
                throw new ArgumentOutOfRangeException(nameof(maxConflictWindowDays), maxConflictWindowDays, "Conflict window must be a positive number of days.");
            }

            _repository = repository;
            _employeeRepository = employeeRepository;
            _qcRepository = qcRepository;
            _emailSender = emailSender;
            _maxConflictWindowDays = maxConflictWindowDays;
            _dispatcher = dispatcher;
            _profiles = profiles;
            _tenant = tenant;
        }

        public async Task<ShiftAssignmentDto> Handle(AssignEmployeeToShiftCommand request, CancellationToken ct)
        {
            var shift = await _repository.GetAsync(request.ShiftId, ct)
                ?? throw new NotFoundException("Shift", request.ShiftId);
            CleaningSuite.Application.Partners.PartnerShiftGuard.EnsureOrdinary(shift);
            // A whole-shift assignment would give every unanswered visit of a main shift to this employee, skipping its offer.
            if (shift.IsBranchMain) throw new ShiftConflictException("This is the branch's main visit work order. Set its default employee under Visits, or choose an employee on each visit.");

            // Resolve the employee before doing anything else, so a typo or stale id fails fast
            // instead of persisting a ShiftAssignment that points at a non-existent employee.
            var employee = await _employeeRepository.GetByIdAsync(request.EmployeeId, ct)
                ?? throw new NotFoundException("Employee", request.EmployeeId);

            if (!shift.IsActive || !employee.IsActive || !CleaningSuite.Domain.Employees.Employee.IsWorkRole(employee.Role))
                throw new ShiftConflictException("Only active work orders and employees can be assigned.");
            // Capture "now" inside Handle (not in a field initializer) so it stays correct
            // regardless of handler lifetime and is anchored to UTC rather than server-local time.
            var utcNow = DateTime.UtcNow;

            var (_, zone) = await TenantTimeZone.LoadAsync(_profiles, _tenant, ct);
            var (from, to) = ResolveConflictWindow(shift, utcNow, zone);
            var candidateOccurrences = ShiftScheduleCalculator.GenerateOccurrences(shift, from, to, zone);
            var existingAssignments = await _repository.ListAssignmentsByEmployeeAsync(request.EmployeeId, ct);
            var history = (await _repository.ListAssignmentHistoryAsync(shift.Id, ct) ?? [])
                .Concat(existingAssignments.Where(x => x.ShiftId == shift.Id)).GroupBy(x => (x.Id, x.EmployeeId)).Select(x => x.First()).ToList();
            if (!history.Any(x => x.EmployeeId == request.EmployeeId && x.IsActive))
                history.Add(new ShiftAssignment { ShiftId = shift.Id, EmployeeId = request.EmployeeId, IsActive = true,
                    AssignedAtUtc = utcNow });
            var exceptions = await _repository.ListOccurrenceExceptionsAsync(shift.Id,
                TenantTimeZone.StartOfLocalDay(from, zone), TenantTimeZone.StartOfLocalDay(to.AddDays(1), zone), ct) ?? [];
            var overrides = await _repository.ListOccurrenceAssignmentsAsync(shift.Id, ct) ?? [];
            var candidate = ShiftVisitRoster.Resolve(shift.Id, candidateOccurrences, exceptions, history, overrides,
                legacyStartUtc: shift.ValidFrom.HasValue ? TenantTimeZone.StartOfLocalDay(shift.ValidFrom.Value.Date, zone) : null);
            await VisitAssignmentSafety.CheckConflicts(_repository, shift, candidate.Where(x => x.EmployeeIds.Contains(request.EmployeeId)).ToList(), zone, ct);

            var existingAssignment = await _repository.GetAssignmentAsync(request.ShiftId, request.EmployeeId, ct);
            if (existingAssignment is not null)
            {
                existingAssignment.EnsureHistory();
                if (!existingAssignment.IsActive) {
                    existingAssignment.AssignedAtUtc = utcNow;
                    existingAssignment.Periods.Add(new() { FromUtc = utcNow });
                }
                existingAssignment.IsActive = true;
                existingAssignment.Note = request.Note;
                existingAssignment.UnassignedAtUtc = null;
                existingAssignment.UpdatedUtc = utcNow;
                await _repository.SaveAssignmentAsync(existingAssignment, ct);
                await DispatchQualityCycleFormAsync(shift, ct);
                return MapAssignment(existingAssignment);
            }

            var newAssignment = ShiftAssignment.Create(request.ShiftId, request.EmployeeId, request.Note);
            await _repository.SaveAssignmentAsync(newAssignment, ct);
            await DispatchQualityCycleFormAsync(shift, ct);
            return MapAssignment(newAssignment);
        }

        /// <summary>
        /// If the shift has a quality-cycle template, create (or reuse) the form for the
        /// employee's next shift occurrence and email them the fill-in link.
        /// </summary>
        private async Task DispatchQualityCycleFormAsync(Shift shift, CancellationToken ct)
        {
            if (!shift.QualityCycleTemplateId.HasValue) return;
            var dispatcher = _dispatcher ?? new QualityCycleDispatcher(_repository, _qcRepository, _employeeRepository);
            await dispatcher.EnsureUpcomingAsync(shift.Id, ct);
        }

        private (DateTime From, DateTime To) ResolveConflictWindow(Shift shift, DateTime utcNow, TimeZoneInfo zone)
        {
            var today = TenantTimeZone.LocalDate(utcNow, zone);
            var from = shift.ValidFrom?.Date ?? today;
            // A one-time visit keeps its own date, so overlap checks still see a past visit.
            if (from < today && !shift.Schedule.IsOneTime)
            {
                from = today;
            }

            // Derive the end of the window from the shift's validity, capped by the explicit
            // policy so open-ended shifts (no ValidUntil) don't generate an unbounded number of
            // occurrences.
            var maxTo = from.AddDays(_maxConflictWindowDays);
            var to = shift.ValidUntil?.Date ?? maxTo;
            if (to > maxTo)
            {
                to = maxTo;
            }
            else if (to < from)
            {
                to = from;
            }

            return (from, to);
        }
    }

    public class RemoveEmployeeFromShiftCommandHandler : IRequestHandler<RemoveEmployeeFromShiftCommand>
    {
        private readonly IShiftRepository _repository;

        public RemoveEmployeeFromShiftCommandHandler(IShiftRepository repository)
        {
            _repository = repository;
        }

        public async Task Handle(RemoveEmployeeFromShiftCommand request, CancellationToken ct)
        {
            var shift = await _repository.GetAsync(request.ShiftId, ct) ?? throw new NotFoundException("Shift", request.ShiftId);
            CleaningSuite.Application.Partners.PartnerShiftGuard.EnsureOrdinary(shift);
            var assignment = await _repository.GetAssignmentAsync(request.ShiftId, request.EmployeeId, ct);
            if (assignment is null)
                return;

            // Soft-deactivate rather than hard-delete so removal is auditable and consistent with
            // the IsActive pattern used elsewhere (and which ListAssignmentsByEmployeeAsync filters
            // on). The row is retained; only its active flag is flipped.
            assignment.EndFrom(DateTime.UtcNow, DateTime.UtcNow);
            await _repository.SaveAssignmentAsync(assignment, ct);
        }
    }

    // A local visit time inside the spring-forward gap would be dropped silently by the calculator.
    // Reject it here, where the tenant time zone is known, so the admin can choose another time.
    private static void EnsureOneTimeTimesExist(ShiftSchedule schedule, TimeZoneInfo zone)
    {
        if (!schedule.IsOneTime || schedule.OneTimeDate is null || schedule.OneTimeStart is null || schedule.OneTimeEnd is null) return;
        var date = schedule.OneTimeDate.Value.Date;
        if (zone.IsInvalidTime(date + schedule.OneTimeStart.Value) || zone.IsInvalidTime(date + schedule.OneTimeEnd.Value))
            throw new ValidationException(new[] { new ValidationFailure("oneTime", "That visit time does not exist in the tenant time zone. Choose another time.") });
    }

    private static ShiftDto MapShift(Shift shift) =>
        new(shift.Id, shift.CompanyId, shift.BranchId, shift.Name, shift.Schedule, shift.Notes, shift.IsActive, shift.ValidFrom, shift.ValidUntil, shift.QualityCycleTemplateId)
            { IsBranchMain = shift.IsBranchMain, DefaultEmployeeId = shift.DefaultEmployeeId, PricingMode = shift.PricingMode, RateNet = shift.RateNet, VatRatePercent = shift.VatRatePercent };

    private static ShiftAssignmentDto MapAssignment(ShiftAssignment assignment) =>
        new(assignment.Id, assignment.ShiftId, assignment.EmployeeId, assignment.AssignedAtUtc, assignment.IsActive, assignment.Note);

    private static ShiftOccurrenceDto MapCancelled(CancelledVisit cancelled) =>
        new ShiftOccurrenceDto(NormalizeUtc(cancelled.Visit.StartUtc), NormalizeUtc(cancelled.Visit.EndUtc), cancelled.Id, null,
            cancelled.CancelStatus, cancelled.Reason, cancelled.Visit.EmployeeId)
        {
            IsCancelledManualVisit = true, CanAssign = false, AssignmentLockReason = "Restore the cancelled visit before assigning employees.",
            VisitNumber = cancelled.Visit.Sequence, VisitSource = cancelled.Visit.Source, VisitNotes = cancelled.Visit.Notes,
            VisitCleaningType = cancelled.Visit.CleaningType ?? CleaningTypes.Normal, IsPartnerBooking = cancelled.Visit.PartnerRequestId.HasValue,
        };

    private static ShiftOccurrenceDto MapOccurrence(ShiftOccurrenceException item) =>
        new(NormalizeUtc(item.StartUtc), NormalizeUtc(item.EndUtc), item.Id,
            item.OriginalStartUtc.HasValue ? NormalizeUtc(item.OriginalStartUtc.Value) : null,
            item.Status, item.Reason, item.EmployeeId);

    // Occurrence DateTimes are composed as `date.Date + TimeSpan` from an Unspecified source,
    // so re-tag the result as UTC. Local values are converted; already-UTC values pass through.
    private static DateTime NormalizeUtc(DateTime value) => value.Kind switch
    {
        DateTimeKind.Utc => value,
        DateTimeKind.Local => value.ToUniversalTime(),
        _ => DateTime.SpecifyKind(value, DateTimeKind.Utc),
    };
}

public class ShiftValidators
{
    public class CreateShiftCommandValidator : AbstractValidator<CreateShiftCommand>
    {
        public CreateShiftCommandValidator()
        {
            // One-time visits derive their validity from OneTimeDate, so the recurring date fields are not required.
            RuleFor(x => x.ValidFrom).NotNull().WithMessage("Work order start date is required.")
                .When(x => x.Schedule is null || !x.Schedule.IsOneTime);
            RuleFor(x => x.ValidUntil).Must((command, end) => !end.HasValue || !command.ValidFrom.HasValue
                || end.Value.Date >= command.ValidFrom.Value.Date).WithMessage("End date must be on or after the start date.")
                .When(x => x.Schedule is null || !x.Schedule.IsOneTime);
            RuleFor(x => x.CompanyId).NotEqual(Guid.Empty);
            RuleFor(x => x.BranchId).NotEqual(Guid.Empty);
            RuleFor(x => x.Name).NotEmpty().WithMessage("Work order name is mandatory.");
            RuleFor(x => x.Schedule).NotNull().Custom((schedule, context) =>
            {
                if (schedule is null) return;
                try
                {
                    schedule.Validate();
                }
                catch (Exception ex)
                {
                    context.AddFailure("Schedule", ex.Message);
                }
            });
        }
    }

    public class UpdateShiftCommandValidator : AbstractValidator<UpdateShiftCommand>
    {
        public UpdateShiftCommandValidator()
        {
            RuleFor(x => x.Id).NotEqual(Guid.Empty);
            RuleFor(x => x.CompanyId).NotEqual(Guid.Empty);
            RuleFor(x => x.BranchId).NotEqual(Guid.Empty);
            RuleFor(x => x.Name).NotEmpty().WithMessage("Work order name is mandatory.");
            RuleFor(x => x.Schedule).NotNull().Custom((schedule, context) =>
            {
                if (schedule is null) return;
                try
                {
                    schedule.Validate();
                }
                catch (Exception ex)
                {
                    context.AddFailure("Schedule", ex.Message);
                }
            });
        }
    }

    public class AssignEmployeeToShiftCommandValidator : AbstractValidator<AssignEmployeeToShiftCommand>
    {
        public AssignEmployeeToShiftCommandValidator()
        {
            RuleFor(x => x.ShiftId).NotEqual(Guid.Empty);
            RuleFor(x => x.EmployeeId).NotEqual(Guid.Empty);
        }
    }

    public class CancelManualVisitCommandValidator : AbstractValidator<CancelManualVisitCommand>
    {
        public CancelManualVisitCommandValidator()
        {
            RuleFor(x => x.ShiftId).NotEqual(Guid.Empty);
            RuleFor(x => x.VisitId).NotEqual(Guid.Empty);
            RuleFor(x => x.Status).Must(x => x is ShiftOccurrenceExceptionStatus.CustomerCancelled or ShiftOccurrenceExceptionStatus.CompanyCancelled)
                .WithMessage("Choose company cancelled or customer cancelled.");
            RuleFor(x => x.Reason).NotEmpty().MaximumLength(500);
        }
    }

    public class SaveShiftOccurrenceExceptionCommandValidator : AbstractValidator<SaveShiftOccurrenceExceptionCommand>
    {
        public SaveShiftOccurrenceExceptionCommandValidator()
        {
            RuleFor(x => x.ShiftId).NotEqual(Guid.Empty);
            RuleFor(x => x.Status).IsInEnum();
            RuleFor(x => x.Reason).NotEmpty().MaximumLength(500);
            RuleFor(x => x.Notes).MaximumLength(4000);
            RuleFor(x => x.EndUtc).GreaterThan(x => x.StartUtc).WithMessage("End time must be after start time.");
            RuleFor(x => x.OriginalStartUtc).NotNull()
                .When(x => x.Status != ShiftOccurrenceExceptionStatus.Extra)
                .WithMessage("Choose the scheduled visit to change.");
            RuleFor(x => x.OriginalStartUtc).Null()
                .When(x => x.Status == ShiftOccurrenceExceptionStatus.Extra)
                .WithMessage("An extra visit cannot replace a scheduled visit.");
        }
    }
}
