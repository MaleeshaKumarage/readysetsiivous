using CleaningSuite.Application.Expenses;
using CleaningSuite.Domain.Expenses;
using Marten;

namespace CleaningSuite.Infrastructure.Persistence;

public sealed class ExpenseRepository(ITenantSession tenant) : IExpenseRepository
{
    private IDocumentSession Session => tenant.Session;

    public Task<Expense?> GetAsync(Guid id, CancellationToken ct) => Session.LoadAsync<Expense>(id, ct);

    public async Task<IReadOnlyList<Expense>> ListAsync(ExpenseQuery query, CancellationToken ct)
    {
        IQueryable<Expense> q = Session.Query<Expense>();
        if (query.EmployeeId is { } employee) q = q.Where(x => x.EmployeeId == employee);
        if (query.Status is { } status) q = q.Where(x => x.Status == status);
        if (query.PaidFrom is { } from) q = q.Where(x => x.PaidOn >= from);
        if (query.PaidTo is { } to) q = q.Where(x => x.PaidOn <= to);
        return await q.OrderByDescending(x => x.PaidOn).ThenByDescending(x => x.CreatedUtc).ThenBy(x => x.Id)
            .Skip(query.Skip).Take(query.Take).ToListAsync(ct);
    }

    public async Task SaveAsync(Expense expense, CancellationToken ct)
    {
        Session.Store(expense);
        await Session.SaveChangesAsync(ct);
    }

    public async Task DeleteAsync(Guid id, CancellationToken ct)
    {
        Session.Delete<Expense>(id);
        await Session.SaveChangesAsync(ct);
    }
}
