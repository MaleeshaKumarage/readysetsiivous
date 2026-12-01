using CleaningSuite.Domain.Common;

namespace CleaningSuite.Domain.Agreements;

/// <summary>Immutable audit entry for moving a company agreement to an employee. Id is the agreement id, so one move per agreement.</summary>
public sealed class AgreementEmployeeMoveAudit : BaseDocument
{
    public Guid AgreementId { get; set; }
    public Guid PreviousCompanyId { get; set; }
    public Guid EmployeeId { get; set; }
    public string ActorId { get; set; } = "";
    public DateTime MovedUtc { get; set; }
}
