using CleaningSuite.Application.QualityCycle;
using CleaningSuite.Domain.QualityCycle;
using Marten;
using Marten.Patching;

namespace CleaningSuite.Infrastructure.Persistence;

public class QualityCycleRepository : IQualityCycleRepository
{
    private readonly ITenantSession _tenant;
    private readonly IDocumentStore _store;
    private IDocumentSession _session => _tenant.Session;

    public QualityCycleRepository(ITenantSession tenant, IDocumentStore store)
    {
        _tenant = tenant;
        _store = store;
    }

    public async Task<QualityCycleTemplate?> GetTemplateAsync(Guid id, CancellationToken ct = default)
    {
        return await _session.LoadAsync<QualityCycleTemplate>(id, ct);
    }

    public async Task<IReadOnlyList<QualityCycleTemplate>> ListTemplatesAsync(Guid? companyId, Guid? branchId, CancellationToken ct = default)
    {
        var query = _session.Query<QualityCycleTemplate>().AsQueryable();

        if (companyId.HasValue && companyId.Value != Guid.Empty)
        {
            query = query.Where(x => x.CompanyId == companyId.Value || x.CompanyId == null);
        }

        if (branchId.HasValue && branchId.Value != Guid.Empty)
        {
            query = query.Where(x => x.BranchId == branchId.Value || x.BranchId == null);
        }

        return await query.ToListAsync(ct);
    }

    public async Task SaveTemplateAsync(QualityCycleTemplate template, CancellationToken ct = default)
    {
        _session.Store(template);
        await _session.SaveChangesAsync(ct);
    }

    public async Task DeleteTemplateAsync(Guid id, CancellationToken ct = default)
    {
        _session.Delete<QualityCycleTemplate>(id);
        await _session.SaveChangesAsync(ct);
    }

    public async Task<QualityCycleForm?> GetFormAsync(Guid id, CancellationToken ct = default)
    {
        return await _session.LoadAsync<QualityCycleForm>(id, ct);
    }

    public async Task<QualityCycleForm?> GetFormByTokenAsync(string token, CancellationToken ct = default)
    {
        return await _session.Query<QualityCycleForm>()
            .FirstOrDefaultAsync(x => x.Token == token, ct);
    }

    public async Task<QualityCycleForm?> GetFormByShiftOccurrenceAsync(Guid shiftId, Guid employeeId, DateTime shiftOccurrenceUtc, CancellationToken ct = default)
    {
        var start = DateTime.SpecifyKind(shiftOccurrenceUtc, DateTimeKind.Unspecified);
        // Same record the admin calendar shows: deleted records are excluded and duplicates resolve by the shared rule.
        var records = await _session.Query<QualityCycleForm>()
            .Where(x => x.ShiftId == shiftId && x.EmployeeId == employeeId && x.ShiftOccurrenceUtc == start && x.ShiftDeletedUtc == null)
            .ToListAsync(ct);
        return CleaningSuite.Application.Shifts.RecordedWork.Representative(records);
    }

    public Task<IReadOnlyList<QualityCycleForm>> ListFormsAsync(Guid? shiftId, DateTime? fromUtc, DateTime? toUtc, CancellationToken ct = default) =>
        ListFormsAsync(shiftId, fromUtc, toUtc, ct, null, null, null, null);

    public async Task<IReadOnlyList<QualityCycleForm>> ListFormsAsync(Guid? shiftId, DateTime? fromUtc, DateTime? toUtc,
        CancellationToken ct, Guid? employeeId, Guid? templateId, Guid? companyId, Guid? branchId)
    {
        var query = _session.Query<QualityCycleForm>().AsQueryable();

        if (shiftId.HasValue && shiftId.Value != Guid.Empty)
        {
            query = query.Where(x => x.ShiftId == shiftId.Value);
        }
        if (employeeId.HasValue) query = query.Where(x => x.EmployeeId == employeeId.Value);
        if (templateId.HasValue) query = query.Where(x => x.TemplateId == templateId.Value);
        if (companyId.HasValue) query = query.Where(x => x.CompanyId == companyId.Value);
        if (branchId.HasValue) query = query.Where(x => x.BranchId == branchId.Value);

        if (fromUtc.HasValue)
        {
            var from = DateTime.SpecifyKind(fromUtc.Value, DateTimeKind.Unspecified);
            query = query.Where(x => x.ShiftOccurrenceUtc >= from);
        }

        if (toUtc.HasValue)
        {
            var to = DateTime.SpecifyKind(toUtc.Value, DateTimeKind.Unspecified);
            query = query.Where(x => x.ShiftOccurrenceUtc < to);
        }

        return await query.OrderByDescending(x => x.ShiftOccurrenceUtc).ToListAsync(ct);
    }

    public async Task<IReadOnlySet<Guid>> ListShiftIdsWithSubmittedFormAsync(IReadOnlyCollection<Guid> shiftIds, CancellationToken ct = default)
    {
        if (shiftIds.Count == 0) return new HashSet<Guid>();
        var ids = shiftIds.ToArray();
        var matches = await _session.Query<QualityCycleForm>()
            .Where(x => x.IsSubmitted && x.ShiftDeletedUtc == null && ids.Contains(x.ShiftId))
            .Select(x => x.ShiftId)
            .ToListAsync(ct);
        return matches.ToHashSet();
    }

    public async Task SaveFormAsync(QualityCycleForm form, CancellationToken ct = default)
    {
        _session.Store(form);
        await _session.SaveChangesAsync(ct);
        // A one-time shift's list tab depends on its checklist, so refresh the stored tab after the checklist is saved.
        if (form.ShiftId == Guid.Empty) return;
        var shift = await _session.LoadAsync<CleaningSuite.Domain.Shifts.Shift>(form.ShiftId, ct);
        if (shift is null || !shift.Schedule.IsOneTime) return;
        await CleaningSuite.Application.Shifts.ShiftTabs.StoreAsync(_session, shift, ct);
        await _session.SaveChangesAsync(ct);
    }

    public async Task CreateStartedFormAsync(QualityCycleForm form, CancellationToken ct = default)
    {
        // Clock-start authorisation and the started record use the same reservation session.
        _session.Insert(form);
        try { await _session.SaveChangesAsync(ct); }
        catch (Exception error) when (IsDuplicate(error))
        { throw new QualityCycleConflictException("The work order task changed. Reload your work orders and retry."); }
    }

    public async Task<bool> TryCreateFormAsync(QualityCycleForm form, CancellationToken ct = default)
    {
        // A separate insert transaction prevents a competing generator from overwriting
        // an employee's existing task or poisoning the request's tracked session.
        await using var session = _store.LightweightSession(_tenant.TenantId);
        try
        {
            session.Insert(form);
            await session.SaveChangesAsync(ct);
            return true;
        }
        catch (Exception ex) when (IsDuplicate(ex)) { return false; }
    }

    public async Task SaveReportShareAsync(QualityCycleReportShare share, CancellationToken ct = default) {
        _session.Store(share); await _session.SaveChangesAsync(ct);
    }
    public Task<QualityCycleReportShare?> GetReportShareAsync(Guid id, CancellationToken ct = default) => _session.LoadAsync<QualityCycleReportShare>(id, ct);
    public async Task<QualityCycleReportShare?> GetReportShareByTokenAsync(string token, CancellationToken ct = default)
    {
        await using var session = _store.QuerySession(_tenant.TenantId);
        return await session.Query<QualityCycleReportShare>().FirstOrDefaultAsync(s => s.Token == token, ct);
    }
    public async Task<IReadOnlyList<QualityCycleReportShare>> ListReportSharesAsync(CancellationToken ct = default) =>
        await _session.Query<QualityCycleReportShare>().OrderByDescending(s => s.CreatedUtc).ToListAsync(ct);

    public async Task AcknowledgeReportShareAsync(string token, DateTime now, CancellationToken ct = default)
    {
        await using var session = _store.LightweightSession(_tenant.TenantId);
        var boundary = DateTime.SpecifyKind(now, DateTimeKind.Unspecified);
        session.Patch<QualityCycleReportShare>(s => s.Token == token && !s.IsRevoked && s.ExpiresUtc > boundary && s.AcknowledgedUtc == null)
            .Set(s => s.AcknowledgedUtc, now);
        await session.SaveChangesAsync(ct);
    }

    public async Task UpdateReportShareDeliveryAsync(Guid id, DateTime? sentUtc, string? error, CancellationToken ct = default)
    {
        await using var session = _store.LightweightSession(_tenant.TenantId);
        // A later failed retry must never erase a successful provider acceptance.
        session.Patch<QualityCycleReportShare>(s => s.Id == id && s.EmailSentUtc == null)
            .Set(s => s.EmailSentUtc, sentUtc).Set(s => s.EmailError, error);
        await session.SaveChangesAsync(ct);
    }

    public async Task RevokeReportShareAsync(Guid id, CancellationToken ct = default)
    {
        await using var session = _store.LightweightSession(_tenant.TenantId);
        session.Patch<QualityCycleReportShare>(id).Set(s => s.IsRevoked, true);
        await session.SaveChangesAsync(ct);
    }

    private static bool IsDuplicate(Exception ex) =>
        ex is JasperFx.DocumentAlreadyExistsException
        || ex is Npgsql.PostgresException { SqlState: Npgsql.PostgresErrorCodes.UniqueViolation }
        || (ex.InnerException is { } inner && IsDuplicate(inner));
}
