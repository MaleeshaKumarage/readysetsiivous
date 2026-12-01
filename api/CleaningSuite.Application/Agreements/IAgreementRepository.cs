using CleaningSuite.Domain.Agreements;

namespace CleaningSuite.Application.Agreements;

public interface IAgreementRepository
{
    Task<Agreement?> GetAsync(string tenantId, Guid id, CancellationToken ct = default);
    Task<IReadOnlyList<Agreement>> ListAsync(string tenantId, CancellationToken ct = default);
    Task<IReadOnlyList<Agreement>> ListByCompanyAsync(string tenantId, Guid companyId, CancellationToken ct = default);
    Task SaveAsync(string tenantId, Agreement agreement, CancellationToken ct = default);
    Task DeleteAsync(string tenantId, Guid id, CancellationToken ct = default);
    Task<Agreement?> FindBySignerTokenAsync(string tenantId, string token, CancellationToken ct = default);
    Task<Agreement?> ReloadBySignerTokenAsync(string tenantId, string token, CancellationToken ct = default);
    Task<IReadOnlyList<Agreement>> ListMissingCompanyAssociationsAsync(string tenantId, CancellationToken ct = default);
    Task<AgreementAssociationRepairAudit?> GetAssociationRepairAuditAsync(string tenantId, Guid agreementId, CancellationToken ct = default);
    Task SaveAssociationRepairAsync(string tenantId, Agreement agreement, AgreementAssociationRepairAudit audit, CancellationToken ct = default);
    Task<AgreementEmployeeMoveAudit?> GetEmployeeMoveAuditAsync(string tenantId, Guid agreementId, CancellationToken ct = default);
    /// <summary>Saves the moved agreement and inserts its audit in one transaction; a second move of the same agreement fails on the audit id.</summary>
    Task SaveEmployeeMoveAsync(string tenantId, Agreement agreement, AgreementEmployeeMoveAudit audit, CancellationToken ct = default);
}
