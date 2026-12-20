using CleaningSuite.Application.Common;
using CleaningSuite.Application.Companies;
using CleaningSuite.Application.Bookings;
using CleaningSuite.Application.QualityCycle;
using CleaningSuite.Application.Shifts;
using CleaningSuite.Application.Tenants;
using CleaningSuite.Domain.Common;
using CleaningSuite.Domain.Employees;
using FluentValidation;
using MediatR;
using Microsoft.Extensions.Configuration;

namespace CleaningSuite.Application.Employees.Commands;

public record CertificationInput(string Name, DateTime? ExpiresAtUtc);

public record EmployeeFields(
    string Email,
    string FirstName,
    string LastName,
    string Phone,
    string Role,
    string? ColorHex,
    Dictionary<string, WorkHours> DefaultHours,
    List<string>? Skills,
    List<string>? ServiceAreas,
    decimal? PayRate,
    List<CertificationInput>? Certifications,
    string? Notes,
    Guid? PartnerCompanyId = null,
    string? BusinessId = null);

public record CreateEmployeeCommand(EmployeeFields Fields) : IRequest<Guid>;

public record UpdateEmployeeCommand(Guid Id, EmployeeFields Fields, bool IsActive) : IRequest<Unit>;

public record DeactivateEmployeeCommand(Guid Id) : IRequest<Unit>;

public record ReactivateEmployeeCommand(Guid Id) : IRequest<Unit>;
public record DeleteEmployeeCommand(Guid Id) : IRequest<Unit>;

public record InviteEmployeeCommand(Guid Id) : IRequest<EmployeeInviteResult>;

public record EmployeeInviteResult(string Email, string KeycloakUserId, string Status, DateTime? SentUtc);

public record AssignBookingCommand(Guid BookingId, Guid EmployeeId) : IRequest<Unit>;

public record UnassignBookingCommand(Guid BookingId) : IRequest<Unit>;

public class EmployeeFieldsValidator : AbstractValidator<EmployeeFields>
{
    public EmployeeFieldsValidator()
    {
        RuleFor(x => x.Email).EmailAddress();
        RuleFor(x => x.FirstName).NotEmpty().MaximumLength(100);
        RuleFor(x => x.LastName).NotEmpty().MaximumLength(100);
        RuleFor(x => x.Role).Must(r => r is Employee.RoleAdmin or Employee.RoleEmployee or Employee.RoleManager or Employee.RolePartner)
            .WithMessage("Choose a role: admin, manager, employee or partner. Then save again.");
        RuleFor(x => x.PartnerCompanyId).Must(id => id.HasValue && id != Guid.Empty).When(x => x.Role == Employee.RolePartner).WithMessage("Choose a partner-enabled customer.");
        RuleFor(x => x.PartnerCompanyId).Null().When(x => x.Role != Employee.RolePartner);
        RuleFor(x => x.BusinessId).Matches(@"^\d{7}-\d$")
            .WithMessage("Business ID must look like 1234567-8: seven digits, a dash and one check digit. Check the registration, then try again.")
            .When(x => !string.IsNullOrWhiteSpace(x.BusinessId));
        RuleFor(x => x.PayRate).GreaterThanOrEqualTo(0).WithMessage("Pay rate cannot be negative. Enter 0 or a positive amount.").When(x => x.PayRate.HasValue);
        RuleForEach(x => x.Certifications).ChildRules(c =>
        {
            c.RuleFor(x => x.Name).NotEmpty().MaximumLength(200);
        });
    }
}

public class CreateEmployeeValidator : AbstractValidator<CreateEmployeeCommand>
{
    public CreateEmployeeValidator() => RuleFor(x => x.Fields).SetValidator(new EmployeeFieldsValidator());
}

public class UpdateEmployeeValidator : AbstractValidator<UpdateEmployeeCommand>
{
    public UpdateEmployeeValidator() => RuleFor(x => x.Fields).SetValidator(new EmployeeFieldsValidator());
}

public class CreateEmployeeHandler : IRequestHandler<CreateEmployeeCommand, Guid>
{
    private readonly IEmployeeRepository _employees;
    private readonly ICompanyRepository? _companies;

    public CreateEmployeeHandler(IEmployeeRepository employees, ICompanyRepository? companies = null) { _employees = employees; _companies = companies; }

    public async Task<Guid> Handle(CreateEmployeeCommand request, CancellationToken ct)
    {
        if (await _employees.GetByEmailAsync(request.Fields.Email.Trim(), ct) is { } existing)
            throw DuplicateEmail(existing);

        await PartnerCompanyAccess.ValidateAsync(request.Fields.Role, request.Fields.PartnerCompanyId, _companies, ct);
        var employee = new Employee();
        Apply(employee, request.Fields);
        await _employees.SaveAsync(employee, ct);
        return employee.Id;
    }

    internal static EmployeeIdentityConflictException DuplicateEmail(Employee existing) => new(existing.IsActive
        ? "An active employee already uses this email. Use the existing employee profile instead of creating another account."
        : "An inactive employee already uses this email. Open the Inactive tab and choose Reactivate to restore the existing profile instead of creating another account.");

    internal static void Apply(Employee employee, EmployeeFields fields)
    {
        employee.Email = fields.Email.Trim();
        employee.FirstName = fields.FirstName;
        employee.LastName = fields.LastName;
        employee.Phone = fields.Phone;
        employee.Role = fields.Role;
        employee.PartnerCompanyId = fields.Role == Employee.RolePartner ? fields.PartnerCompanyId : null;
        employee.ColorHex = fields.ColorHex;
        employee.DefaultHours = fields.DefaultHours;
        employee.Skills = fields.Skills ?? new List<string>();
        employee.ServiceAreas = fields.ServiceAreas ?? new List<string>();
        employee.SetPayRate(fields.PayRate, DateTime.UtcNow);
        employee.Certifications = fields.Certifications?.Select(c => new Certification { Name = c.Name, ExpiresAtUtc = c.ExpiresAtUtc }).ToList() ?? new List<Certification>();
        employee.Notes = fields.Notes;
        employee.BusinessId = fields.BusinessId?.Trim() ?? "";
        employee.UpdatedUtc = DateTime.UtcNow;
    }
}

public class UpdateEmployeeHandler : IRequestHandler<UpdateEmployeeCommand, Unit>
{
    private readonly IEmployeeRepository _employees;

    private readonly IEmployeeIdentityProvider _identities;
    private readonly ITenantContext _tenant;
    private readonly IEmployeeIdentityLock _locks;
    private readonly IShiftWorkReservation _reservation;
    private readonly ICompanyRepository? _companies;
    private readonly PartnerWorkforceTransitionGuard? _partnerTransitions;
    public UpdateEmployeeHandler(IEmployeeRepository employees, IEmployeeIdentityProvider identities, ITenantContext tenant, IEmployeeIdentityLock locks, IShiftWorkReservation reservation, ICompanyRepository? companies = null,
        PartnerWorkforceTransitionGuard? partnerTransitions = null)
    { _employees = employees; _identities = identities; _tenant = tenant; _locks = locks; _reservation = reservation; _companies = companies; _partnerTransitions = partnerTransitions; }

    public async Task<Unit> Handle(UpdateEmployeeCommand request, CancellationToken ct)
    {
        var employee = await _employees.GetByIdAsync(request.Id, ct)
            ?? throw new NotFoundException("Employee", request.Id);

        await using var lease = await _locks.AcquireAsync(_tenant.TenantId, employee.Email, ct);
        // Identity locks always precede work reservations; never reset the reservation session.
        await using (var work = await _reservation.AcquireAsync(ct))
        {
            employee = await _employees.GetByIdAsync(request.Id, ct) ?? throw new NotFoundException("Employee", request.Id);
            if (!string.IsNullOrWhiteSpace(employee.KeycloakUserId) && !employee.Email.Equals(request.Fields.Email.Trim(), StringComparison.OrdinalIgnoreCase))
                throw new EmployeeIdentityConflictException("Changing a linked login email requires an identity reconciliation flow.");
            if (await _employees.GetByEmailAsync(request.Fields.Email.Trim(), ct) is { } existing && existing.Id != employee.Id)
                throw CreateEmployeeHandler.DuplicateEmail(existing);
            await PartnerCompanyAccess.ValidateAsync(request.Fields.Role, request.Fields.PartnerCompanyId, _companies, ct);
            if (Employee.IsWorkRole(employee.Role) && request.Fields.Role == Employee.RolePartner)
            {
                if (_partnerTransitions is null) throw new EmployeeIdentityConflictException("Partner role changes require workforce eligibility verification.");
                await _partnerTransitions.EnsureNoOutstandingWorkAsync(employee.Id, ct);
            }
            var accessChanged = employee.Role != request.Fields.Role || employee.IsActive != request.IsActive;
            CreateEmployeeHandler.Apply(employee, request.Fields);
            employee.IsActive = request.IsActive;
            employee.IdentitySyncPending = !string.IsNullOrWhiteSpace(employee.KeycloakUserId) && (accessChanged || employee.IdentitySyncPending);
            await _employees.SaveAsync(employee, ct);
        }
        // The local lifecycle is committed before provider I/O; keep only the identity lock here.
        if (employee.IdentitySyncPending)
            await EmployeeAccessSynchronization.CompleteAsync(_employees, _identities, _tenant.TenantId, employee, ct);
        return Unit.Value;
    }
}

public class ReactivateEmployeeHandler : IRequestHandler<ReactivateEmployeeCommand, Unit>
{
    private readonly IEmployeeRepository _employees;
    private readonly IEmployeeIdentityProvider _identities;
    private readonly ITenantContext _tenant;
    private readonly IEmployeeIdentityLock _locks;

    private readonly ICompanyRepository? _companies;
    public ReactivateEmployeeHandler(IEmployeeRepository employees, IEmployeeIdentityProvider identities, ITenantContext tenant, IEmployeeIdentityLock locks, ICompanyRepository? companies = null)
    { _employees = employees; _identities = identities; _tenant = tenant; _locks = locks; _companies = companies; }

    public async Task<Unit> Handle(ReactivateEmployeeCommand request, CancellationToken ct)
    {
        var employee = await _employees.GetByIdAsync(request.Id, ct)
            ?? throw new NotFoundException("Employee", request.Id);
        await using var lease = await _locks.AcquireAsync(_tenant.TenantId, employee.Email, ct);
        employee = await _employees.ReloadAsync(request.Id, ct) ?? throw new NotFoundException("Employee", request.Id);
        await PartnerCompanyAccess.ValidateAsync(employee.Role, employee.PartnerCompanyId, _companies, ct);
        var accessChanged = !employee.IsActive;
        employee.IsActive = true;
        employee.IdentitySyncPending = !string.IsNullOrWhiteSpace(employee.KeycloakUserId) && (accessChanged || employee.IdentitySyncPending);
        employee.UpdatedUtc = DateTime.UtcNow;
        await _employees.SaveAsync(employee, ct);
        if (employee.IdentitySyncPending)
        {
            await _identities.SynchronizeAccessAsync(_tenant.TenantId, employee.Id, employee.KeycloakUserId, employee.Role, true, ct);
            employee.IdentitySyncPending = false;
            await _employees.SaveAsync(employee, ct);
        }
        return Unit.Value;
    }
}

public class DeactivateEmployeeHandler : IRequestHandler<DeactivateEmployeeCommand, Unit>
{
    private readonly IEmployeeRepository _employees;

    private readonly IEmployeeIdentityProvider _identities;
    private readonly ITenantContext _tenant;
    private readonly IEmployeeIdentityLock _locks;
    private readonly IShiftWorkReservation _reservation;
    private readonly IShiftRepository _shifts;
    public DeactivateEmployeeHandler(IEmployeeRepository employees, IEmployeeIdentityProvider identities, ITenantContext tenant, IEmployeeIdentityLock locks, IShiftWorkReservation reservation, IShiftRepository shifts)
    { _employees = employees; _identities = identities; _tenant = tenant; _locks = locks; _reservation = reservation; _shifts = shifts; }

    public async Task<Unit> Handle(DeactivateEmployeeCommand request, CancellationToken ct)
    {
        var employee = await _employees.GetByIdAsync(request.Id, ct)
            ?? throw new NotFoundException("Employee", request.Id);

        await using var lease = await _locks.AcquireAsync(_tenant.TenantId, employee.Email, ct);
        // Identity locks always precede work reservations; never reset the reservation session.
        await using (var work = await _reservation.AcquireAsync(ct))
        {
            employee = await _employees.GetByIdAsync(request.Id, ct) ?? throw new NotFoundException("Employee", request.Id);
            await RefuseWhileAssignedToActiveShifts(employee.Id, ct);
            employee.IsActive = false;
            employee.IdentitySyncPending = !string.IsNullOrWhiteSpace(employee.KeycloakUserId);
            employee.UpdatedUtc = DateTime.UtcNow;
            await _employees.SaveAsync(employee, ct);
        }
        // The local lifecycle is committed before provider I/O; keep only the identity lock here.
        if (employee.IdentitySyncPending)
            await EmployeeAccessSynchronization.CompleteAsync(_employees, _identities, _tenant.TenantId, employee, ct);
        return Unit.Value;
    }

    // An employee still assigned to an active shift has ongoing work. Deactivating them would leave that work
    // assigned to a former employee, so the admin must reassign or remove it first.
    private async Task RefuseWhileAssignedToActiveShifts(Guid employeeId, CancellationToken ct)
    {
        var shiftIds = (await _shifts.ListAssignmentsByEmployeeAsync(employeeId, ct))
            .Where(assignment => assignment.IsActive).Select(assignment => assignment.ShiftId).Distinct().ToArray();
        if (shiftIds.Length == 0) return;
        var activeShifts = (await _shifts.ListByIdsAsync(shiftIds, ct)).Count(shift => shift.IsActive);
        if (activeShifts > 0)
            throw new CleaningSuite.Application.Shifts.ShiftConflictException(
                $"This employee is still assigned to {activeShifts} active work order(s). Reassign or remove them first, then deactivate the employee.");
    }
}

internal static class EmployeeAccessSynchronization
{
    public static async Task CompleteAsync(IEmployeeRepository employees, IEmployeeIdentityProvider identities,
        string tenantId, Employee employee, CancellationToken ct)
    {
        var id = employee.Id;
        var userId = employee.KeycloakUserId;
        var role = employee.Role;
        var active = employee.IsActive;
        await identities.SynchronizeAccessAsync(tenantId, employee.Id, userId, role, active, ct);
        // Provider I/O can be slow. Reload after it so clearing the flag cannot replay stale profile fields.
        // IVersioned also rejects a write racing this fresh read; failed saves leave the stored flag pending.
        var current = await employees.ReloadAsync(id, ct) ?? throw new NotFoundException("Employee", id);
        if (current.KeycloakUserId != userId || current.Role != role || current.IsActive != active) return;
        current.IdentitySyncPending = false;
        await employees.SaveAsync(current, ct);
    }
}

public sealed class DeleteEmployeeHandler(IEmployeeRepository employees, IShiftRepository shifts,
    IBookingRepository bookings, IQualityCycleRepository forms) : IRequestHandler<DeleteEmployeeCommand, Unit>
{
    public async Task<Unit> Handle(DeleteEmployeeCommand request, CancellationToken ct)
    {
        var employee = await employees.GetByIdAsync(request.Id, ct) ?? throw new NotFoundException("Employee", request.Id);
        if (employee.IsActive) throw new InactiveRecordDeleteConflictException("Deactivate the employee before deleting the profile.");
        if (!string.IsNullOrWhiteSpace(employee.KeycloakUserId))
            throw new InactiveRecordDeleteConflictException("This employee is linked to a login account. Disable the account and retain the profile, or remove the login through identity administration first.");
        if ((await shifts.ListAssignmentHistoryByEmployeeAsync(employee.Id, ct)).Count > 0
            || (await bookings.HasHistoryForEmployeeAsync(employee.Id, ct))
            || (await forms.ListFormsAsync(null, null, null, ct, employee.Id, null, null, null)).Count > 0)
            throw new InactiveRecordDeleteConflictException("This employee has work order, booking, or checklist history and must be retained.");
        await employees.DeleteAsync(employee.Id, ct);
        return Unit.Value;
    }
}
