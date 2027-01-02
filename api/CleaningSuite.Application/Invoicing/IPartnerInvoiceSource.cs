using CleaningSuite.Domain.Partners;
namespace CleaningSuite.Application.Invoicing;

public interface IPartnerInvoiceSource
{
    Task<IReadOnlyList<PartnerCleaningRequest>> ListCompanyAsync(Guid companyId, CancellationToken ct);
    /// <summary>The company's completed key pickups and handovers, billed by their completion time.</summary>
    Task<IReadOnlyList<PartnerKeyRequest>> ListCompletedKeyRequestsAsync(Guid companyId, CancellationToken ct) => Task.FromResult<IReadOnlyList<PartnerKeyRequest>>([]);
    /// <summary>Every customer's completed key pickups and handovers whose day is from first to last, both included.</summary>
    Task<IReadOnlyList<PartnerKeyRequest>> ListKeyJobsAsync(DateOnly first, DateOnly last, CancellationToken ct) => Task.FromResult<IReadOnlyList<PartnerKeyRequest>>([]);
}
