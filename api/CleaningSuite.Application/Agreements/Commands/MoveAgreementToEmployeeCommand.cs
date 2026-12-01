using CleaningSuite.Application.Common;
using CleaningSuite.Application.Employees;
using CleaningSuite.Application.Tenants;
using CleaningSuite.Domain.Agreements;
using CleaningSuite.Domain.Employees;
using FluentValidation;
using MediatR;

namespace CleaningSuite.Application.Agreements.Commands;

public sealed record MovedAgreementDto(Guid AgreementId, Guid PreviousCompanyId, Guid EmployeeId, string EmployeeName);

/// <summary>
/// Moves a company agreement to an employee, such as a freelancer contract that was filed under a company.
/// The signed PDF, the signatures and the signing links are kept; only the party changes, and the move is audited.
/// </summary>
public sealed record MoveAgreementToEmployeeCommand(Guid AgreementId, string EmployeeEmail, string ActorId) : IRequest<MovedAgreementDto>;

public sealed class MoveAgreementToEmployeeValidator : AbstractValidator<MoveAgreementToEmployeeCommand>
{
    public MoveAgreementToEmployeeValidator()
    {
        RuleFor(x => x.EmployeeEmail).NotEmpty().EmailAddress().WithMessage("Enter the employee's email address.");
        RuleFor(x => x.ActorId).NotEmpty();
    }
}

public sealed class MoveAgreementToEmployeeHandler : IRequestHandler<MoveAgreementToEmployeeCommand, MovedAgreementDto>
{
    private readonly ITenantContext _tenant;
    private readonly IAgreementRepository _agreements;
    private readonly IEmployeeRepository _employees;

    public MoveAgreementToEmployeeHandler(ITenantContext tenant, IAgreementRepository agreements, IEmployeeRepository employees)
    { _tenant = tenant; _agreements = agreements; _employees = employees; }

    public async Task<MovedAgreementDto> Handle(MoveAgreementToEmployeeCommand request, CancellationToken ct)
    {
        var tenantId = _tenant.TenantId;
        var agreement = await _agreements.GetAsync(tenantId, request.AgreementId, ct)
            ?? throw new NotFoundException("Agreement", request.AgreementId);
        var employee = await _employees.GetByEmailAsync(request.EmployeeEmail, ct);
        if (employee is null || !employee.IsActive || !Employee.IsWorkRole(employee.Role))
            throw new ValidationException("No active employee uses this email address.");

        // A retry after a lost response finds the audit: same employee is success, anything else is a conflict.
        if (await _agreements.GetEmployeeMoveAuditAsync(tenantId, agreement.Id, ct) is { } done)
        {
            if (done.EmployeeId == employee.Id && agreement.EmployeeId == employee.Id) return Dto(done, employee);
            throw new AgreementConflictException("This agreement was already moved to a different employee.");
        }
        if (agreement.EmployeeId is not null || agreement.CompanyId == Guid.Empty)
            throw new AgreementConflictException("Only an agreement with a company can be moved to an employee.");

        var audit = new AgreementEmployeeMoveAudit
        {
            Id = agreement.Id,
            AgreementId = agreement.Id,
            PreviousCompanyId = agreement.CompanyId,
            EmployeeId = employee.Id,
            ActorId = request.ActorId,
            MovedUtc = DateTime.UtcNow,
        };
        agreement.CompanyId = Guid.Empty;
        agreement.EmployeeId = employee.Id;
        agreement.UpdatedUtc = audit.MovedUtc;
        await _agreements.SaveEmployeeMoveAsync(tenantId, agreement, audit, ct);
        return Dto(audit, employee);
    }

    private static MovedAgreementDto Dto(AgreementEmployeeMoveAudit audit, Employee employee) =>
        new(audit.AgreementId, audit.PreviousCompanyId, employee.Id, $"{employee.FirstName} {employee.LastName}".Trim());
}
