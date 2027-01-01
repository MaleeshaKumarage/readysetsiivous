using CleaningSuite.Application.Activity;
using CleaningSuite.Application.Common;
using CleaningSuite.Application.Partners;
using CleaningSuite.Application.Shifts;
using CleaningSuite.Domain.Companies;
using CleaningSuite.Domain.Employees;
using CleaningSuite.Domain.Inventory;
using FluentValidation;
using Marten;

namespace CleaningSuite.Application.Inventory;

public sealed record AddKeysInput(Guid BranchId, IReadOnlyList<string>? Numbers, string? Opens, string? Place, string? Notes = null);
public sealed record EditKeyInput(Guid Version, string? Number, string? Opens, string? Notes = null);
public sealed record MoveKeyInput(Guid Version, string? Place, Guid? EmployeeId = null, string? Reason = null);

public sealed record KeyDto(Guid Id, Guid Version, Guid CompanyId, string CompanyName, Guid BranchId, string BranchName, string Address, string Tag, string Number,
    string Opens, string Notes, string Place, Guid? EmployeeId, string? EmployeeName, string? LastHolder, IReadOnlyList<KeyEvent> History);
/// <summary>A key as the employee who has it sees it.</summary>
public sealed record MyKeyDto(Guid Id, Guid Version, string BranchName, string Address, string Tag, string Number, string Opens);
public sealed record KeyApartmentDto(Guid BranchId, string BranchName, string Address, Guid CompanyId, string CompanyName);

/// <summary>Keys registered to apartments: how many each has, their numbers, and who has each one. Changes share the work reservation, so tags stay in order.</summary>
public sealed class ApartmentKeyService(IPartnerStore store, IShiftWorkReservation reservation, TimeProvider clock)
{
    public const int MaxNumbers = 50, MaxNumberLength = 40, MaxNotesLength = 500, MaxReasonLength = 500;
    private IDocumentSession Db => store.Session;

    /// <summary>Keys in use, for every apartment or one customer's. Retired keys are left out.</summary>
    public async Task<IReadOnlyList<KeyDto>> ListAsync(Guid? companyId, CancellationToken ct)
    {
        var query = Db.Query<ApartmentKey>().Where(x => x.Place != ApartmentKey.Retired);
        if (companyId is { } company) query = query.Where(x => x.CompanyId == company);
        return await MapAsync(await query.ToListAsync(ct), ct);
    }

    /// <summary>Active apartments of active customers, to register keys for.</summary>
    public async Task<IReadOnlyList<KeyApartmentDto>> ApartmentsAsync(CancellationToken ct)
    {
        var companies = (await Db.Query<Company>().Where(x => x.IsActive).ToListAsync(ct)).ToDictionary(x => x.Id, x => x.Name);
        return (await Db.Query<Branch>().Where(x => x.IsActive).ToListAsync(ct)).Where(b => companies.ContainsKey(b.CompanyId))
            .Select(b => new KeyApartmentDto(b.Id, b.Name, Address(b), b.CompanyId, companies[b.CompanyId]))
            .OrderBy(x => x.BranchName, StringComparer.OrdinalIgnoreCase).ThenBy(x => x.CompanyName, StringComparer.OrdinalIgnoreCase).ToList();
    }

    /// <summary>Registers several keys at once. Nothing is saved when one number is refused.</summary>
    public async Task<IReadOnlyList<KeyDto>> AddAsync(AddKeysInput body, CancellationToken ct)
    {
        await using var lease = await reservation.AcquireAsync(ct);
        var numbers = (body.Numbers ?? []).Select(x => (x ?? "").Trim()).Where(x => x.Length > 0).ToList();
        if (numbers.Count == 0) throw new ValidationException("Type at least one key number.");
        if (numbers.Count > MaxNumbers) throw new ValidationException($"Add up to {MaxNumbers} keys at a time.");
        foreach (var number in numbers) CheckNumber(number);
        if (numbers.GroupBy(ApartmentKey.Normalize).FirstOrDefault(g => g.Count() > 1) is { } twice) throw InUse(twice.First());
        var opens = OpensOf(body.Opens);
        var notes = NotesOf(body.Notes);
        var place = body.Place?.Trim() ?? ApartmentKey.Office;
        if (place is not (ApartmentKey.Office or ApartmentKey.WithCustomer)) throw new ValidationException("New keys are in the office or still with the customer.");
        var branch = await Db.LoadAsync<Branch>(body.BranchId, ct);
        var company = branch is null ? null : await Db.LoadAsync<Company>(branch.CompanyId, ct);
        if (branch is not { IsActive: true } || company is not { IsActive: true }) throw new ValidationException("Choose an active apartment.");

        var used = (await Db.Query<ApartmentKey>().Where(x => x.BranchId == branch.Id && x.Place != ApartmentKey.Retired).ToListAsync(ct))
            .Select(x => ApartmentKey.Normalize(x.Number)).ToHashSet();
        if (numbers.FirstOrDefault(x => used.Contains(ApartmentKey.Normalize(x))) is { } taken) throw InUse(taken);

        var tag = await LastTagAsync(Db, ct);
        var now = clock.GetUtcNow().UtcDateTime;
        var added = new List<ApartmentKey>(numbers.Count);
        foreach (var number in numbers)
        {
            var key = new ApartmentKey { CompanyId = company.Id, BranchId = branch.Id, TagNumber = ++tag, Opens = opens, Notes = notes, Place = place, CreatedUtc = now };
            key.SetNumber(number);
            key.Record(Event(now, place == ApartmentKey.Office ? "Registered, in the office" : "Registered, with the customer"));
            Db.Store(key);
            added.Add(key);
        }
        await Db.SaveChangesAsync(ct);
        return await MapAsync(added, ct);
    }

    /// <summary>Corrects a key's number, what it opens or its notes.</summary>
    public async Task<KeyDto> EditAsync(Guid id, EditKeyInput body, CancellationToken ct)
    {
        await using var lease = await reservation.AcquireAsync(ct);
        var key = await RequireAsync(id, body.Version, ct);
        var number = (body.Number ?? "").Trim();
        if (number.Length == 0) throw new ValidationException("Type the key number.");
        CheckNumber(number);
        var normalized = ApartmentKey.Normalize(number);
        if ((await Db.Query<ApartmentKey>().Where(x => x.BranchId == key.BranchId && x.Id != key.Id && x.Place != ApartmentKey.Retired).ToListAsync(ct))
            .Any(x => ApartmentKey.Normalize(x.Number) == normalized)) throw InUse(number);
        var opens = OpensOf(body.Opens);
        var notes = NotesOf(body.Notes);
        if (number == key.Number && opens == key.Opens && notes == key.Notes) return (await MapAsync([key], ct))[0];
        var what = number == key.Number ? "Details changed" : $"Number changed from {key.Number} to {number}";
        (key.Opens, key.Notes) = (opens, notes);
        key.SetNumber(number);
        key.Record(Event(clock.GetUtcNow().UtcDateTime, what));
        return await SaveAsync(key, ct);
    }

    /// <summary>Gives a key to someone, takes it back, returns it, marks it missing or retires it.</summary>
    public async Task<KeyDto> MoveAsync(Guid id, MoveKeyInput body, CancellationToken ct)
    {
        await using var lease = await reservation.AcquireAsync(ct);
        var key = await RequireAsync(id, body.Version, ct);
        var place = body.Place?.Trim() ?? "";
        if (!ApartmentKey.Places.Contains(place)) throw new ValidationException("Choose where the key is.");
        var reason = string.IsNullOrWhiteSpace(body.Reason) ? null : body.Reason.Trim();
        if (reason?.Length > MaxReasonLength) throw new ValidationException($"Keep the reason to {MaxReasonLength} characters.");
        if (place == ApartmentKey.Missing && reason is null) throw new ValidationException("Write what happened, so the office can follow up.");
        if (place == ApartmentKey.Retired && reason is null) throw new ValidationException("Write why the key is no longer used.");

        Employee? employee = null;
        if (place == ApartmentKey.WithEmployee)
        {
            employee = body.EmployeeId is { } employeeId ? await Db.LoadAsync<Employee>(employeeId, ct) : null;
            if (employee is not { IsActive: true } || !Employee.IsWorkRole(employee.Role)) throw new ValidationException("Choose an active employee.");
        }
        if (place == key.Place && employee?.Id == key.EmployeeId) throw new InventoryConflictException("The key is already there. Refresh the page.");
        if (place == ApartmentKey.Retired && key.Place == ApartmentKey.WithEmployee)
            throw new InventoryConflictException($"{key.EmployeeName} has this key. Take it back before retiring it.");

        var name = employee is null ? null : $"{employee.FirstName} {employee.LastName}".Trim();
        var what = place switch
        {
            ApartmentKey.Office => key.Place == ApartmentKey.Missing ? "Found, back in the office" : key.Place == ApartmentKey.WithCustomer ? "Received from the customer" : "Back in the office",
            ApartmentKey.WithEmployee => $"Given to {name}",
            ApartmentKey.WithCustomer => "Returned to the customer",
            ApartmentKey.Missing => "Marked missing",
            _ => "Retired",
        };
        key.MoveTo(place, employee?.Id, name, Event(clock.GetUtcNow().UtcDateTime, what, reason));
        return await SaveAsync(key, ct);
    }

    /// <summary>The keys an employee has now.</summary>
    public async Task<IReadOnlyList<MyKeyDto>> MineAsync(Guid employeeId, CancellationToken ct)
    {
        var mine = await Db.Query<ApartmentKey>().Where(x => x.EmployeeId == employeeId && x.Place == ApartmentKey.WithEmployee).ToListAsync(ct);
        return (await MapAsync(mine, ct)).Select(k => new MyKeyDto(k.Id, k.Version, k.BranchName, k.Address, k.Tag, k.Number, k.Opens)).ToList();
    }

    /// <summary>An employee says they left a key at the office or cannot find it. Only for a key they have; anyone else's is not found.</summary>
    public async Task<IReadOnlyList<MyKeyDto>> MoveMineAsync(Guid employeeId, Guid id, MoveKeyInput body, CancellationToken ct)
    {
        var key = await Db.LoadAsync<ApartmentKey>(id, ct);
        if (key is null || key.Place != ApartmentKey.WithEmployee || key.EmployeeId != employeeId) throw new NotFoundException("Key", id);
        if (body.Place is not (ApartmentKey.Office or ApartmentKey.Missing)) throw new ValidationException("Choose left at the office or can't find it.");
        await MoveAsync(id, body with { EmployeeId = null }, ct);
        return await MineAsync(employeeId, ct);
    }

    internal static async Task<int> LastTagAsync(IDocumentSession db, CancellationToken ct) =>
        (await db.Query<ApartmentKey>().OrderByDescending(x => x.TagNumber).FirstOrDefaultAsync(ct))?.TagNumber ?? 0;

    private async Task<ApartmentKey> RequireAsync(Guid id, Guid version, CancellationToken ct)
    {
        var key = await Db.LoadAsync<ApartmentKey>(id, ct) ?? throw new NotFoundException("Key", id);
        if (key.Version != version) throw new InventoryConflictException(InventoryService.VersionConflictMessage);
        if (key.Place == ApartmentKey.Retired) throw new InventoryConflictException("This key is retired. Refresh the page.");
        return key;
    }

    private async Task<KeyDto> SaveAsync(ApartmentKey key, CancellationToken ct)
    {
        Db.Store(key);
        await Db.SaveChangesAsync(ct);
        return (await MapAsync([key], ct))[0];
    }

    private async Task<IReadOnlyList<KeyDto>> MapAsync(IReadOnlyList<ApartmentKey> keys, CancellationToken ct)
    {
        var branches = (await Db.LoadManyAsync<Branch>(ct, keys.Select(x => x.BranchId).Distinct().ToArray())).ToDictionary(x => x.Id);
        var companies = (await Db.LoadManyAsync<Company>(ct, keys.Select(x => x.CompanyId).Distinct().ToArray())).ToDictionary(x => x.Id);
        return keys.Select(k =>
            {
                var branch = branches.GetValueOrDefault(k.BranchId);
                return new KeyDto(k.Id, k.Version, k.CompanyId, companies.GetValueOrDefault(k.CompanyId)?.Name ?? "", k.BranchId, branch?.Name ?? "Removed apartment",
                    branch is null ? "" : Address(branch), k.Tag, k.Number, k.Opens, k.Notes, k.Place, k.EmployeeId, k.EmployeeName, k.LastHolder, k.History);
            })
            .OrderBy(x => x.BranchName, StringComparer.OrdinalIgnoreCase).ThenBy(x => x.BranchId).ThenBy(x => x.Number, StringComparer.OrdinalIgnoreCase).ToList();
    }

    private static string Address(Branch b) =>
        string.Join(", ", new[] { b.Street?.Trim(), $"{b.PostalCode?.Trim()} {b.City?.Trim()}".Trim() }.Where(x => !string.IsNullOrEmpty(x)));
    internal static KeyEvent Event(DateTime at, string what, string? reason = null) => new(at, ActivityScope.Current.Actor.Name, what, reason);
    internal static InventoryConflictException InUse(string number) => new($"Key {number} is already used for this apartment. Give each copy its own number, such as {number}-2.");
    internal static void CheckNumber(string number)
    {
        if (number.Length > MaxNumberLength) throw new ValidationException($"Keep each key number to {MaxNumberLength} characters.");
    }
    private static string OpensOf(string? value)
    {
        var opens = string.IsNullOrWhiteSpace(value) ? ApartmentKey.OpensChoices[0] : value.Trim();
        return ApartmentKey.OpensChoices.Contains(opens) ? opens : throw new ValidationException("Choose what the key opens.");
    }
    private static string NotesOf(string? value)
    {
        var notes = (value ?? "").Trim();
        return notes.Length <= MaxNotesLength ? notes : throw new ValidationException($"Keep the notes to {MaxNotesLength} characters.");
    }
}

/// <summary>What happens to keys when their apartment is removed: keys still held block it, returned and retired ones go with it.</summary>
public static class ApartmentKeyRemoval
{
    public static async Task EnsureReturnedAsync(IDocumentSession? session, Guid[] branchIds, CancellationToken ct)
    {
        if (session is null || branchIds.Length == 0) return;
        var held = (await session.Query<ApartmentKey>().Where(x => branchIds.Contains(x.BranchId)).ToListAsync(ct)).Count(x => x.IsHeld);
        if (held > 0)
            throw new InactiveRecordDeleteConflictException($"{(held == 1 ? "1 key is" : $"{held} keys are")} not returned yet. Return or retire the keys under Inventory, Keys first.");
    }

    /// <summary>Checks as above, then adds the key records to the session's next save.</summary>
    public static async Task StageAsync(IDocumentSession? session, Guid[] branchIds, CancellationToken ct)
    {
        await EnsureReturnedAsync(session, branchIds, ct);
        if (session is null || branchIds.Length == 0) return;
        foreach (var key in await session.Query<ApartmentKey>().Where(x => branchIds.Contains(x.BranchId)).ToListAsync(ct)) session.Delete(key);
    }
}
