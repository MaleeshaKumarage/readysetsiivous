using CleaningSuite.Application.Common;
using CleaningSuite.Application.Partners;
using CleaningSuite.Application.Shifts;
using CleaningSuite.Domain.Employees;
using CleaningSuite.Domain.Inventory;
using FluentValidation;
using Marten;

namespace CleaningSuite.Application.Inventory;

public sealed record SetEmployeeSuppliesInput(Guid Version, bool Tracked, IReadOnlyList<Guid>? ItemIds);
public sealed record SupplyLevelInput(Guid ItemId, string? Level, int? Quantity = null);
public sealed record CheckSuppliesInput(Guid Version, IReadOnlyList<SupplyLevelInput>? Items);

/// <summary>Request is the open supply request's status (Requested or Approved) that already asks for this item, else null.</summary>
public sealed record EmployeeSupplyDto(Guid ItemId, string ItemName, string Unit, string Level, string? Request);
/// <summary>CheckDue: a week since the last check. CheckLate: two weeks, so the office should ask.</summary>
public sealed record EmployeeSuppliesDto(Guid EmployeeId, string EmployeeName, Guid Version, bool Tracked, IReadOnlyList<EmployeeSupplyDto> Items,
    DateTime? CheckedUtc, bool CheckDue, bool CheckLate);

/// <summary>Supplies each employee has: the office chooses who is tracked and for which items, and the employee says Enough, Low or Out once a week.</summary>
public sealed class EmployeeSupplyService(IPartnerStore store, IShiftWorkReservation reservation, TimeProvider clock)
{
    public const int MaxItems = SupplyRequestService.MaxLines;
    public static readonly TimeSpan DueAfter = TimeSpan.FromDays(7), LateAfter = TimeSpan.FromDays(14);
    public const string ChangedMessage = "These supplies were changed by someone else. Refresh the page and try again.";
    private IDocumentSession Db => store.Session;
    private DateTime Now => clock.GetUtcNow().UtcDateTime;

    /// <summary>Every active employee, tracked or not. Partner contractors are left out.</summary>
    public async Task<IReadOnlyList<EmployeeSuppliesDto>> ListAsync(CancellationToken ct)
    {
        var employees = await Db.Query<Employee>().Where(x => x.IsActive && x.Role != Employee.RolePartner).ToListAsync(ct);
        var supplies = (await Db.Query<EmployeeSupplies>().ToListAsync(ct)).ToDictionary(x => x.Id);
        var open = (await OpenRequests().ToListAsync(ct)).ToLookup(x => x.EmployeeId);
        var catalogue = await CatalogueAsync(ct);
        return employees.Select(x => Map(x.Id, Name(x), supplies.GetValueOrDefault(x.Id), open[x.Id], catalogue))
            .OrderBy(x => x.EmployeeName, StringComparer.CurrentCultureIgnoreCase).ToArray();
    }

    /// <summary>Switches tracking on or off and chooses the items. Items kept on the list keep the level the employee gave.</summary>
    public async Task<EmployeeSuppliesDto> SetAsync(Guid employeeId, SetEmployeeSuppliesInput input, CancellationToken ct)
    {
        var employee = await Db.LoadAsync<Employee>(employeeId, ct);
        if (employee is null || !employee.IsActive || employee.Role == Employee.RolePartner) throw new NotFoundException("Employee", employeeId);
        var ids = (input.ItemIds ?? []).Distinct().ToArray();
        if (input.Tracked && ids.Length == 0) throw new ValidationException("Choose at least one item to track.");
        if (ids.Length > MaxItems) throw new ValidationException($"Choose up to {MaxItems} items.");
        await using var lease = await reservation.AcquireAsync(ct);
        var (current, isNew) = await LoadAsync(employeeId, input.Version, ct);
        var catalogue = await CatalogueAsync(ct);
        if (ids.Any(id => !catalogue.ContainsKey(id))) throw new ValidationException(SupplyRequestService.NotAvailableMessage);

        var now = Now;
        if (input.Tracked && !current.Tracked) { current.TrackedSinceUtc = now; current.CheckedUtc = null; }
        current.Tracked = input.Tracked;
        current.Items = ids.Select(id => current.Items.FirstOrDefault(x => x.ItemId == id) ?? new(id, catalogue[id].Name, catalogue[id].Unit)).ToList();
        await SaveAsync(current, isNew, now, ct);
        return Map(employeeId, Name(employee), current, await OpenRequests().Where(x => x.EmployeeId == employeeId).ToListAsync(ct), catalogue);
    }

    /// <summary>The employee's own supplies. Not tracked when the office has not switched it on.</summary>
    public async Task<EmployeeSuppliesDto> MineAsync(InventoryActor actor, CancellationToken ct) =>
        Map(actor.EmployeeId, actor.EmployeeName, await Db.LoadAsync<EmployeeSupplies>(actor.EmployeeId, ct),
            await OpenRequests().Where(x => x.EmployeeId == actor.EmployeeId).ToListAsync(ct), await CatalogueAsync(ct));

    /// <summary>
    /// Saves the employee's weekly check. Items that are Low or Out go on one supply request, except those an open request already asks for.
    /// </summary>
    public async Task<EmployeeSuppliesDto> CheckAsync(InventoryActor actor, CheckSuppliesInput input, CancellationToken ct)
    {
        await using var lease = await reservation.AcquireAsync(ct);
        var (current, _) = await LoadAsync(actor.EmployeeId, input.Version, ct);
        if (!current.Tracked) throw new ValidationException("Your supplies are not tracked. Ask the office if they should be.");
        var catalogue = await CatalogueAsync(ct);
        var levels = input.Items ?? [];
        if (levels.Any(x => !EmployeeSupply.Levels.Contains(x.Level))) throw new ValidationException("Choose Enough, Low or Out.");
        if (levels.GroupBy(x => x.ItemId).Any(x => x.Count() > 1) || levels.Any(x => current.Items.All(item => item.ItemId != x.ItemId)))
            throw new ValidationException("The list of supplies changed. Refresh and check again.");
        if (current.Items.Where(x => catalogue.ContainsKey(x.ItemId)).Any(x => levels.All(level => level.ItemId != x.ItemId)))
            throw new ValidationException("Choose how much you have left of every item.");
        if (levels.Any(x => x.Quantity is < 1 or > SupplyRequestService.MaxQuantity))
            throw new ValidationException($"Quantity must be between 1 and {SupplyRequestService.MaxQuantity}.");

        var now = Now;
        current.Items = current.Items.Select(x => levels.FirstOrDefault(level => level.ItemId == x.ItemId) is { } said ? x with { Level = said.Level! } : x).ToList();
        current.CheckedUtc = now;
        var open = (await OpenRequests().Where(x => x.EmployeeId == actor.EmployeeId).ToListAsync(ct)).ToList();
        var asked = open.SelectMany(x => x.Lines).Select(x => x.ItemId).ToHashSet();
        var lines = current.Items.Where(x => x.IsNeeded && !asked.Contains(x.ItemId) && catalogue.ContainsKey(x.ItemId))
            .Select(x => new SupplyRequestLine(x.ItemId, catalogue[x.ItemId].Name, catalogue[x.ItemId].Unit, levels.First(level => level.ItemId == x.ItemId).Quantity ?? 1)).ToList();
        if (lines.Count > 0)
        {
            var request = new SupplyRequest { EmployeeId = actor.EmployeeId, EmployeeName = actor.EmployeeName, Lines = lines, Note = "From the weekly supply check.",
                CreatedUtc = now, UpdatedUtc = now };
            Db.Store(request);
            open.Add(request);
        }
        await SaveAsync(current, false, now, ct);
        return Map(actor.EmployeeId, actor.EmployeeName, current, open, catalogue);
    }

    /// <summary>Called as a request is fulfilled: its items are Enough again. Saved together with the request.</summary>
    public async Task DeliveredAsync(SupplyRequest request, CancellationToken ct)
    {
        if (await Db.LoadAsync<EmployeeSupplies>(request.EmployeeId, ct) is not { } current) return;
        current.Refill(request.Lines.Select(x => x.ItemId));
        current.UpdatedUtc = Now;
        Db.Store(current);
    }

    private async Task<(EmployeeSupplies Supplies, bool IsNew)> LoadAsync(Guid employeeId, Guid version, CancellationToken ct)
    {
        var current = await Db.LoadAsync<EmployeeSupplies>(employeeId, ct);
        if ((current?.Version ?? Guid.Empty) != version) throw new InventoryConflictException(ChangedMessage);
        return (current ?? new EmployeeSupplies { Id = employeeId, CreatedUtc = Now }, current is null);
    }

    private async Task SaveAsync(EmployeeSupplies supplies, bool isNew, DateTime now, CancellationToken ct)
    {
        supplies.UpdatedUtc = now;
        if (isNew) Db.Insert(supplies); else Db.Store(supplies);
        await Db.SaveChangesAsync(ct);
    }

    private IQueryable<SupplyRequest> OpenRequests() =>
        Db.Query<SupplyRequest>().Where(x => x.Status == SupplyRequestStatus.Requested || x.Status == SupplyRequestStatus.Approved);

    private async Task<Dictionary<Guid, InventoryItem>> CatalogueAsync(CancellationToken ct) =>
        (await Db.Query<InventoryItem>().Where(x => x.IsActive).ToListAsync(ct)).ToDictionary(x => x.Id);

    /// <summary>Items retired from the catalogue are left out: nobody can order them any more.</summary>
    private EmployeeSuppliesDto Map(Guid id, string name, EmployeeSupplies? supplies, IEnumerable<SupplyRequest> open, Dictionary<Guid, InventoryItem> catalogue)
    {
        var tracked = supplies?.Tracked ?? false;
        var asked = open.SelectMany(x => x.Lines.Select(line => (line.ItemId, x.Status))).GroupBy(x => x.ItemId).ToDictionary(x => x.Key, x => x.Max(y => y.Status).ToString());
        var items = (supplies?.Items ?? []).Where(x => catalogue.ContainsKey(x.ItemId))
            .Select(x => new EmployeeSupplyDto(x.ItemId, catalogue[x.ItemId].Name, catalogue[x.ItemId].Unit, x.Level, asked.GetValueOrDefault(x.ItemId))).ToArray();
        var waited = Now - (supplies?.CheckedUtc ?? supplies?.TrackedSinceUtc ?? Now);
        return new(id, name, supplies?.Version ?? Guid.Empty, tracked, items, supplies?.CheckedUtc,
            tracked && (supplies!.CheckedUtc is null || waited >= DueAfter), tracked && waited >= LateAfter);
    }

    private static string Name(Employee x) => $"{x.FirstName} {x.LastName}".Trim();
}
