using CleaningSuite.Application.Invoicing;
using CleaningSuite.Application.Partners;
using CleaningSuite.Domain.Partners;
using Marten;
namespace CleaningSuite.Infrastructure.Partners;

public sealed class PartnerInvoiceSource(IPartnerStore store) : IPartnerInvoiceSource
{
    public async Task<IReadOnlyList<PartnerCleaningRequest>> ListCompanyAsync(Guid companyId, CancellationToken ct) =>
        await store.Session.Query<PartnerCleaningRequest>().Where(r => r.CompanyId == companyId && r.LinkedShiftId != null).ToListAsync(ct);

    public async Task<IReadOnlyList<PartnerKeyRequest>> ListCompletedKeyRequestsAsync(Guid companyId, CancellationToken ct) =>
        await store.Session.Query<PartnerKeyRequest>().Where(r => r.CompanyId == companyId && r.Status == PartnerKeyRequest.StatusCompleted).ToListAsync(ct);

    public async Task<IReadOnlyList<PartnerKeyRequest>> ListKeyJobsAsync(DateOnly first, DateOnly last, CancellationToken ct) =>
        await store.Session.Query<PartnerKeyRequest>().Where(r => r.Status == PartnerKeyRequest.StatusCompleted && r.Date >= first && r.Date <= last).ToListAsync(ct);
}
