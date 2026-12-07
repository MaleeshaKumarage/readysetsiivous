using CleaningSuite.Application.Employees;
using CleaningSuite.Domain.Employees;
using Marten;

namespace CleaningSuite.Infrastructure.Persistence;

/// <summary>Special pay agreements, stored per tenant like every other document.</summary>
public class SpecialPayRepository(ITenantSession tenant) : ISpecialPayRepository
{
    public async Task<IReadOnlyList<SpecialPayAgreement>> ListAsync(CancellationToken ct = default) =>
        await tenant.Session.Query<SpecialPayAgreement>().ToListAsync(ct);

    public async Task<IReadOnlyList<SpecialPayAgreement>> ListForEmployeeAsync(Guid employeeId, CancellationToken ct = default) =>
        await tenant.Session.Query<SpecialPayAgreement>().Where(a => a.EmployeeId == employeeId).ToListAsync(ct);

    public Task<SpecialPayAgreement?> GetAsync(Guid id, CancellationToken ct = default) => tenant.Session.LoadAsync<SpecialPayAgreement>(id, ct);

    public async Task SaveAsync(SpecialPayAgreement agreement, CancellationToken ct = default)
    {
        tenant.Session.Store(agreement);
        await tenant.Session.SaveChangesAsync(ct);
    }
}
