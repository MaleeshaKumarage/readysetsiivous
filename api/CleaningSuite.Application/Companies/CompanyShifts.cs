using CleaningSuite.Application.Shifts;
using CleaningSuite.Domain.Shifts;

namespace CleaningSuite.Application.Companies;

public static class CompanyShifts
{
    /// <summary>
    /// Every live work order of a company, active and inactive. Removing or clearing a company must take its inactive work
    /// orders too: <see cref="IShiftRepository.ListAsync"/> returns only active ones, and an inactive work order left behind
    /// keeps pointing at a company that no longer exists.
    /// </summary>
    public static async Task<IReadOnlyList<Shift>> ListAllAsync(IShiftRepository shifts, Guid companyId, CancellationToken ct)
    {
        var active = await shifts.ListAsync(companyId, null, ct) ?? [];
        var all = await shifts.ListAllAsync(ct) ?? [];
        return active.Concat(all.Where(s => s.CompanyId == companyId)).DistinctBy(s => s.Id).OrderBy(s => s.Name).ToList();
    }
}
