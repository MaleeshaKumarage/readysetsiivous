using CleaningSuite.Application.Partners;
using CleaningSuite.Application.Shifts;
using CleaningSuite.Application.Tenants;
using CleaningSuite.Domain.Companies;
using CleaningSuite.Domain.Employees;
using CleaningSuite.Domain.Inventory;
using CleaningSuite.Domain.Partners;
using Marten;

namespace CleaningSuite.Application.Inventory;

/// <summary>Something about keys or supplies the office should act on. Href opens the place to fix it.</summary>
public sealed record OfficeWarning(string Id, string Kind, string Title, string Detail, string Href);

/// <summary>Key and supply problems for the Work queue. Nothing is stored: a warning goes away when its cause does.</summary>
public sealed class OfficeWarningService(IPartnerStore store, IShiftRepository shifts, ITenantProfileRepository profiles, ITenantContext tenant, TimeProvider clock)
{
    public const string VisitWithoutKey = "visit-without-key", MissingKey = "missing-key", LeaverWithKeys = "leaver-with-keys", SupplyOut = "supply-out";
    private const string DoorKey = "Apartment", KeysHref = "/admin/inventory/?tab=keys", SuppliesHref = "/admin/inventory/?tab=employee-supplies";
    private IDocumentSession Db => store.Session;

    /// <summary>Most urgent first: visits today or tomorrow without a key, missing keys, people who left with keys, then supplies that are Out.</summary>
    public async Task<IReadOnlyList<OfficeWarning>> ListAsync(CancellationToken ct)
    {
        var keys = await Db.Query<ApartmentKey>().Where(x => x.Place != ApartmentKey.Retired).ToListAsync(ct);
        var employees = (await Db.Query<Employee>().ToListAsync(ct)).ToDictionary(x => x.Id);
        var branchIds = keys.Select(x => x.BranchId).Distinct().ToArray();
        var branches = (await Db.Query<Branch>().Where(x => branchIds.Contains(x.Id)).ToListAsync(ct)).ToDictionary(x => x.Id, x => x.Name);
        string Place(Guid id) => branches.GetValueOrDefault(id) ?? "an apartment";

        return
        [
            .. await VisitsWithoutKeyAsync(keys, employees, Place, ct),
            .. keys.Where(x => x.Place == ApartmentKey.Missing).OrderBy(x => x.TagNumber).Select(x => new OfficeWarning($"{MissingKey}:{x.Id:N}", MissingKey,
                $"Key {x.Number} is missing", Place(x.BranchId) + (x.LastHolder is { } last ? $", last with {last}" : ""), KeysHref)),
            .. keys.Where(x => x.Place == ApartmentKey.WithEmployee && x.EmployeeId is { } id && !(employees.GetValueOrDefault(id)?.IsActive ?? false))
                .GroupBy(x => x.EmployeeId!.Value).Select(g => new OfficeWarning($"{LeaverWithKeys}:{g.Key:N}", LeaverWithKeys,
                    $"{(employees.GetValueOrDefault(g.Key) is { } gone ? Name(gone) : g.First().EmployeeName)} left and still has {(g.Count() == 1 ? "a key" : $"{g.Count()} keys")}",
                    string.Join(", ", g.OrderBy(x => x.TagNumber).Select(x => $"{x.Number} ({Place(x.BranchId)})")), KeysHref))
                .OrderBy(x => x.Title, StringComparer.CurrentCultureIgnoreCase),
            .. await SuppliesOutAsync(employees, ct),
        ];
    }

    /// <summary>
    /// Visits from now to the end of tomorrow where none of the assigned employees has a door key. Only apartments whose keys we hold count:
    /// with no registered key, or every key with the customer, there is nothing to hand out. A pickup planned for one of them by that day settles it.
    /// </summary>
    private async Task<IReadOnlyList<OfficeWarning>> VisitsWithoutKeyAsync(IReadOnlyList<ApartmentKey> keys, Dictionary<Guid, Employee> employees, Func<Guid, string> place, CancellationToken ct)
    {
        var doors = keys.Where(x => x.Opens == DoorKey).ToLookup(x => x.BranchId);
        var held = doors.Where(x => x.Any(key => key.Place != ApartmentKey.WithCustomer)).Select(x => x.Key).ToHashSet();
        if (held.Count == 0) return [];
        var (_, zone) = await TenantTimeZone.LoadAsync(profiles, tenant, ct);
        var now = clock.GetUtcNow().UtcDateTime;
        var today = TenantTimeZone.LocalDate(now, zone);
        var (from, to) = (TenantTimeZone.StartOfLocalDay(today, zone), TenantTimeZone.StartOfLocalDay(today.AddDays(2), zone));
        var pickups = await Db.Query<PartnerKeyRequest>().Where(x => x.Status == PartnerKeyRequest.StatusRequested && x.Kind == PartnerKeyRequest.KindPickup && x.AssignedEmployeeId != null).ToListAsync(ct);

        var found = new List<(DateTime Start, OfficeWarning Warning)>();
        foreach (var shift in (await shifts.ListForReportingAsync(ct)).Where(x => x.IsActive && held.Contains(x.BranchId)))
            foreach (var visit in await shifts.ResolveRosterAsync(shift, from, to, zone, ct))
            {
                var start = visit.Occurrence.StartUtc;
                if (start < now || visit.EmployeeIds.Count == 0) continue; // an unassigned visit already waits in the queue
                if (doors[shift.BranchId].Any(x => x.Place == ApartmentKey.WithEmployee && x.EmployeeId is { } id && visit.EmployeeIds.Contains(id))) continue;
                var local = TimeZoneInfo.ConvertTimeFromUtc(start, zone);
                if (pickups.Any(x => x.BranchId == shift.BranchId && visit.EmployeeIds.Contains(x.AssignedEmployeeId!.Value) && x.Date <= DateOnly.FromDateTime(local))) continue;
                var people = visit.EmployeeIds.Select(id => employees.GetValueOrDefault(id) is { } person ? Name(person) : "Someone").Order(StringComparer.CurrentCultureIgnoreCase).ToArray();
                found.Add((start, new($"{VisitWithoutKey}:{shift.Id:N}:{start.Ticks}", VisitWithoutKey,
                    $"{string.Join(" and ", people)} {(people.Length == 1 ? "has" : "have")} no key for {place(shift.BranchId)}",
                    $"Visit {(local.Date == today.Date ? "today" : "tomorrow")} at {local:HH\\:mm}. {WhereKeysAre(doors[shift.BranchId])}", KeysHref)));
            }
        return found.OrderBy(x => x.Start).ThenBy(x => x.Warning.Title, StringComparer.Ordinal).Select(x => x.Warning).ToArray();
    }

    private static string WhereKeysAre(IEnumerable<ApartmentKey> keys)
    {
        var where = keys.OrderBy(x => x.TagNumber).Select(x => $"{x.Number} {x.Place switch
        {
            ApartmentKey.Office => "is in the office",
            ApartmentKey.WithEmployee => $"is with {x.EmployeeName}",
            ApartmentKey.WithCustomer => "is with the customer",
            _ => "is missing",
        }}").ToArray();
        return $"Key {string.Join(", ", where.Take(3))}{(where.Length > 3 ? $" and {where.Length - 3} more" : "")}.";
    }

    private async Task<IEnumerable<OfficeWarning>> SuppliesOutAsync(Dictionary<Guid, Employee> employees, CancellationToken ct)
    {
        var tracked = await Db.Query<EmployeeSupplies>().Where(x => x.Tracked).ToListAsync(ct);
        if (tracked.Count == 0) return [];
        var open = await Db.Query<SupplyRequest>().Where(x => x.Status == SupplyRequestStatus.Requested || x.Status == SupplyRequestStatus.Approved).ToListAsync(ct);
        var catalogue = (await Db.Query<InventoryItem>().Where(x => x.IsActive).ToListAsync(ct)).ToDictionary(x => x.Id, x => x.Name);
        return tracked.Where(x => employees.GetValueOrDefault(x.Id) is { IsActive: true }).Select(x =>
        {
            var items = x.Items.Where(item => item.Level == EmployeeSupply.Out && catalogue.ContainsKey(item.ItemId)).ToArray();
            string State(EmployeeSupply item) => open.Where(r => r.EmployeeId == x.Id && r.Lines.Any(line => line.ItemId == item.ItemId)).Select(r => (SupplyRequestStatus?)r.Status).Max() switch
            {
                SupplyRequestStatus.Approved => "approved, not delivered yet",
                SupplyRequestStatus.Requested => "requested, waiting for approval",
                _ => "not on an open request",
            };
            return items.Length == 0 ? null : new OfficeWarning($"{SupplyOut}:{x.Id:N}", SupplyOut,
                $"{Name(employees[x.Id])} is out of {(items.Length == 1 ? catalogue[items[0].ItemId] : $"{items.Length} supplies")}",
                items.Length == 1 ? $"{char.ToUpperInvariant(State(items[0])[0])}{State(items[0])[1..]}" : string.Join("; ", items.Select(item => $"{catalogue[item.ItemId]}: {State(item)}")), SuppliesHref);
        }).OfType<OfficeWarning>().OrderBy(x => x.Title, StringComparer.CurrentCultureIgnoreCase);
    }

    private static string Name(Employee x) => $"{x.FirstName} {x.LastName}".Trim();
}
