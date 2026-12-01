using CleaningSuite.Application.Agreements;
using CleaningSuite.Domain.Agreements;
using Marten;

namespace CleaningSuite.Infrastructure.Persistence;

public class AgreementRepository : IAgreementRepository, IDisposable
{
    private readonly IDocumentStore _store;
    private readonly Dictionary<string, IDocumentSession> _sessions = new();

    public AgreementRepository(IDocumentStore store) => _store = store;

    public async Task<Agreement?> GetAsync(string tenantId, Guid id, CancellationToken ct = default) =>
        await Session(tenantId).LoadAsync<Agreement>(id, ct);

    public async Task<IReadOnlyList<Agreement>> ListAsync(string tenantId, CancellationToken ct = default) =>
        (await Session(tenantId).Query<Agreement>().OrderByDescending(a => a.CreatedUtc).ToListAsync(ct));

    // Filtered in the database, so a company's clear or removal does not load every agreement in the tenant.
    public async Task<IReadOnlyList<Agreement>> ListByCompanyAsync(string tenantId, Guid companyId, CancellationToken ct = default) =>
        (await Session(tenantId).Query<Agreement>().Where(a => a.CompanyId == companyId).OrderByDescending(a => a.CreatedUtc).ToListAsync(ct));

    public async Task SaveAsync(string tenantId, Agreement agreement, CancellationToken ct = default)
    {
        Session(tenantId).Store(agreement);
        await Session(tenantId).SaveChangesAsync(ct);
    }

    public async Task DeleteAsync(string tenantId, Guid id, CancellationToken ct = default)
    {
        Session(tenantId).Delete<Agreement>(id);
        await Session(tenantId).SaveChangesAsync(ct);
    }

    public async Task<Agreement?> FindBySignerTokenAsync(string tenantId, string token, CancellationToken ct = default) =>
        // Marten 8.37 translates `Signers.Any(predicate)` on a JSON child collection into a
        // child-collection filter (CTE); this is the supported form for an element predicate.
        // There is no `Child(...)` LINQ extension in Marten 8.37, so keep this form.
        await Session(tenantId).Query<Agreement>()
            .FirstOrDefaultAsync(a => a.Signers.Any(s => s.Token == token), ct);

    public async Task<Agreement?> ReloadBySignerTokenAsync(string tenantId, string token, CancellationToken ct = default)
    {
        if (_sessions.Remove(tenantId, out var stale)) stale.Dispose();
        var fresh = _store.DirtyTrackedSession(tenantId);
        _sessions[tenantId] = fresh;
        return await fresh.Query<Agreement>()
            .FirstOrDefaultAsync(a => a.Signers.Any(s => s.Token == token), ct);
    }

    public async Task<IReadOnlyList<Agreement>> ListMissingCompanyAssociationsAsync(string tenantId, CancellationToken ct = default) =>
        await Session(tenantId).Query<Agreement>().ToListAsync(ct);

    public async Task<AgreementAssociationRepairAudit?> GetAssociationRepairAuditAsync(string tenantId, Guid agreementId, CancellationToken ct = default) =>
        await Session(tenantId).LoadAsync<AgreementAssociationRepairAudit>(agreementId, ct);

    public async Task SaveAssociationRepairAsync(string tenantId, Agreement agreement, AgreementAssociationRepairAudit audit, CancellationToken ct = default)
    {
        var session = Session(tenantId);
        session.Store(agreement);
        session.Insert(audit);
        await session.SaveChangesAsync(ct);
    }

    public async Task<AgreementEmployeeMoveAudit?> GetEmployeeMoveAuditAsync(string tenantId, Guid agreementId, CancellationToken ct = default) =>
        await Session(tenantId).LoadAsync<AgreementEmployeeMoveAudit>(agreementId, ct);

    public async Task SaveEmployeeMoveAsync(string tenantId, Agreement agreement, AgreementEmployeeMoveAudit audit, CancellationToken ct = default)
    {
        var session = Session(tenantId);
        session.Store(agreement);
        session.Insert(audit);
        await session.SaveChangesAsync(ct);
    }

    private IDocumentSession Session(string tenantId)
    {
        if (!_sessions.TryGetValue(tenantId, out var session))
        {
            session = _store.DirtyTrackedSession(tenantId);
            _sessions[tenantId] = session;
        }
        return session;
    }

    public void Dispose()
    {
        foreach (var session in _sessions.Values) session.Dispose();
    }
}
