using CleaningSuite.Application.Common;
using CleaningSuite.Application.Partners;
using CleaningSuite.Application.Shifts;
using CleaningSuite.Domain.Employees;
using CleaningSuite.Domain.Inventory;
using FluentValidation;
using Marten;

namespace CleaningSuite.Application.Inventory;

public sealed record StockCountInput(Guid ItemId, int Quantity);
public sealed record SetStockInput(Guid Version, IReadOnlyList<StockCountInput>? Items, string? Reason);
public sealed record UseStockInput(Guid Version, Guid ItemId, int Quantity, string? Note = null);
public sealed record ReturnStockInput(Guid Version, Guid ItemId, int Quantity, Guid LocationId, string? Note = null);
public sealed record HandOverInput(Guid Version, Guid ItemId, int Quantity, Guid EmployeeId, string? Note = null);
public sealed record AnswerHandoverInput(Guid Version, bool Received);

/// <summary>Waiting is how many of these are in a handover that the other person has not confirmed yet.</summary>
public sealed record StockLineDto(Guid ItemId, string ItemName, string Unit, int Quantity, int Waiting);
public sealed record StockMoveDto(Guid Id, Guid Version, string Kind, string Status, string ItemName, string Unit, int Quantity, int? Before, Guid EmployeeId, string EmployeeName,
    Guid? ToEmployeeId, string? ToEmployeeName, string? LocationName, string Note, DateTime AtUtc, string? AnsweredByName, DateTime? AnsweredUtc);
public sealed record StockItemDto(Guid Id, string Name, string Unit);
public sealed record StockPersonDto(Guid EmployeeId, string EmployeeName, bool IsActive, Guid Version, IReadOnlyList<StockLineDto> Items);
public sealed record StockOverviewDto(IReadOnlyList<StockItemDto> Items, IReadOnlyList<StockPersonDto> People, IReadOnlyList<StockMoveDto> Waiting);
/// <summary>Enabled: the office counts at least one item.</summary>
public sealed record MyStockDto(bool Enabled, Guid Version, IReadOnlyList<StockLineDto> Items, IReadOnlyList<StockMoveDto> Incoming, IReadOnlyList<StockMoveDto> Outgoing, IReadOnlyList<StockMoveDto> History);
public sealed record ColleagueDto(Guid Id, string Name);

/// <summary>
/// What each employee has now of the items the office counts. Taking adds, using and returning subtract, and a handover moves the count
/// once the receiver confirms. Changes share the work reservation, so two people cannot move the same items at once.
/// </summary>
public sealed class EmployeeStockService(IPartnerStore store, IShiftWorkReservation reservation, TimeProvider clock)
{
    public const int MaxQuantity = InventoryService.MaxQuantity, MaxNote = InventoryService.MaxNoteLength, OwnHistory = 20, MaxHistory = 200;
    public const string ChangedMessage = "This count was changed by someone else. Refresh and try again.";
    public const string AnsweredMessage = "This handover was already answered. Refresh and try again.";
    private IDocumentSession Db => store.Session;
    private DateTime Now => clock.GetUtcNow().UtcDateTime;

    // ---- Office ----

    /// <summary>Every active employee, and anyone deactivated who still has something. Partner contractors are left out.</summary>
    public async Task<StockOverviewDto> OverviewAsync(CancellationToken ct)
    {
        var items = await CountedAsync(ct);
        var employees = await Db.Query<Employee>().Where(x => x.Role != Employee.RolePartner).ToListAsync(ct);
        var stocks = (await Db.Query<EmployeeStock>().ToListAsync(ct)).ToDictionary(x => x.Id);
        var waiting = (await Db.Query<StockMove>().Where(x => x.Status == StockMove.Waiting).ToListAsync(ct)).Where(x => items.ContainsKey(x.ItemId)).OrderBy(x => x.AtUtc).ToList();
        var people = employees.Select(x => Person(x, stocks.GetValueOrDefault(x.Id), items, waiting)).Where(x => x.IsActive || x.Items.Count > 0)
            .OrderBy(x => x.EmployeeName, StringComparer.CurrentCultureIgnoreCase).ToList();
        return new(items.Values.Where(x => x.IsActive).OrderBy(x => x.Name, StringComparer.OrdinalIgnoreCase).Select(x => new StockItemDto(x.Id, x.Name, x.Unit)).ToList(), people, waiting.Select(Map).ToList());
    }

    /// <summary>Sets what an employee really has after a count, or when the office gives them something. Only the numbers that differ are recorded.</summary>
    public async Task<StockPersonDto> SetAsync(string officeName, Guid employeeId, SetStockInput input, CancellationToken ct)
    {
        var counts = input.Items ?? [];
        if (counts.Any(x => x.Quantity is < 0 or > MaxQuantity)) throw new ValidationException($"The count must be between 0 and {MaxQuantity:N0}.");
        if (counts.GroupBy(x => x.ItemId).Any(x => x.Count() > 1)) throw new ValidationException("Each item can be counted once.");
        var reason = NoteOf(input.Reason);
        if (reason.Length == 0) throw new ValidationException("Say why the count changes.");
        await using var lease = await reservation.AcquireAsync(ct);
        var employee = await Db.LoadAsync<Employee>(employeeId, ct);
        if (employee is null || employee.Role == Employee.RolePartner) throw new NotFoundException("Employee", employeeId);
        var items = await CountedAsync(ct);
        if (counts.Any(x => !items.ContainsKey(x.ItemId))) throw new ValidationException("Choose an item that is counted.");
        var (stock, isNew) = await LoadAsync(employeeId, input.Version, ct);
        var changed = counts.Where(x => stock.Of(x.ItemId) != x.Quantity).ToList();
        if (changed.Count == 0) throw new ValidationException("Nothing changed. Type the new count.");
        foreach (var count in changed)
        {
            var move = Move(StockMove.Corrected, items[count.ItemId], count.Quantity, employeeId, Name(employee), reason);
            (move.Before, move.AnsweredByName) = (stock.Of(count.ItemId), officeName);
            Db.Store(move);
            stock.Set(count.ItemId, count.Quantity);
        }
        Save(stock, isNew);
        await Db.SaveChangesAsync(ct);
        return Person(employee, stock, items, await WaitingFromAsync(employeeId, ct));
    }

    /// <summary>What happened to an employee's items, newest first.</summary>
    public async Task<IReadOnlyList<StockMoveDto>> HistoryAsync(Guid employeeId, int take, CancellationToken ct) =>
        (await Db.Query<StockMove>().Where(x => x.EmployeeId == employeeId || x.ToEmployeeId == employeeId)
            .OrderByDescending(x => x.AtUtc).ThenBy(x => x.Id).Take(Math.Clamp(take, 1, MaxHistory)).ToListAsync(ct)).Select(Map).ToList();

    // ---- Employee ----

    public async Task<MyStockDto> MineAsync(InventoryActor actor, CancellationToken ct)
    {
        var items = await CountedAsync(ct);
        var stock = await Db.LoadAsync<EmployeeStock>(actor.EmployeeId, ct);
        var waiting = (await Db.Query<StockMove>().Where(x => x.Status == StockMove.Waiting && (x.EmployeeId == actor.EmployeeId || x.ToEmployeeId == actor.EmployeeId)).ToListAsync(ct))
            .Where(x => items.ContainsKey(x.ItemId)).OrderBy(x => x.AtUtc).ToList();
        var outgoing = waiting.Where(x => x.EmployeeId == actor.EmployeeId).ToList();
        var history = (await HistoryAsync(actor.EmployeeId, OwnHistory, ct)).Where(x => x.Status != StockMove.Waiting).ToList();
        return new(items.Values.Any(x => x.IsActive) || stock is not null && Lines(stock, items, outgoing).Count > 0, stock?.Version ?? Guid.Empty, Lines(stock, items, outgoing),
            waiting.Where(x => x.ToEmployeeId == actor.EmployeeId).Select(Map).ToList(), outgoing.Select(Map).ToList(), history);
    }

    /// <summary>Active colleagues to hand items to, by name only.</summary>
    public async Task<IReadOnlyList<ColleagueDto>> ColleaguesAsync(InventoryActor actor, CancellationToken ct) =>
        (await Db.Query<Employee>().Where(x => x.IsActive && x.Role != Employee.RolePartner && x.Id != actor.EmployeeId).ToListAsync(ct))
            .Select(x => new ColleagueDto(x.Id, Name(x))).OrderBy(x => x.Name, StringComparer.CurrentCultureIgnoreCase).ToList();

    /// <summary>Adds what was logged as taken. Runs the log entry's own save, so the entry and the count are saved together or not at all.</summary>
    public async Task TakenAsync(InventoryUsage usage, Func<Task> save, CancellationToken ct)
    {
        await using var lease = await reservation.AcquireAsync(ct);
        var stock = await Db.LoadAsync<EmployeeStock>(usage.EmployeeId, ct);
        var isNew = stock is null;
        stock ??= new EmployeeStock { Id = usage.EmployeeId, CreatedUtc = Now };
        stock.Set(usage.ItemId, stock.Of(usage.ItemId) + usage.Quantity);
        Db.Store(new StockMove { Kind = StockMove.Taken, ItemId = usage.ItemId, ItemName = usage.ItemName, Unit = usage.Unit, Quantity = usage.Quantity, EmployeeId = usage.EmployeeId,
            EmployeeName = usage.EmployeeName, LocationName = usage.LocationName, Note = usage.Note, AtUtc = usage.TakenUtc, CreatedUtc = usage.TakenUtc, UpdatedUtc = usage.TakenUtc });
        Save(stock, isNew);
        await save();
    }

    public Task<MyStockDto> UseAsync(InventoryActor actor, UseStockInput input, CancellationToken ct) =>
        SubtractAsync(actor, input.Version, StockMove.Used, input.ItemId, input.Quantity, input.Note, null, ct);

    public async Task<MyStockDto> ReturnAsync(InventoryActor actor, ReturnStockInput input, CancellationToken ct)
    {
        if (await Db.LoadAsync<InventoryLocation>(input.LocationId, ct) is not { IsActive: true } location) throw new ValidationException("Choose where you returned it.");
        return await SubtractAsync(actor, input.Version, StockMove.Returned, input.ItemId, input.Quantity, input.Note, location.Name, ct);
    }

    /// <summary>Offers items to a colleague. The giver keeps the count until the colleague confirms, but cannot use or give the same items twice.</summary>
    public async Task<MyStockDto> HandOverAsync(InventoryActor actor, HandOverInput input, CancellationToken ct)
    {
        await using var lease = await reservation.AcquireAsync(ct);
        var to = await Db.LoadAsync<Employee>(input.EmployeeId, ct);
        if (to is not { IsActive: true } || to.Role == Employee.RolePartner || to.Id == actor.EmployeeId) throw new ValidationException("Choose a colleague.");
        var (stock, item) = await AvailableAsync(actor.EmployeeId, input.Version, input.ItemId, input.Quantity, ct);
        var move = Move(StockMove.Handover, item, input.Quantity, actor.EmployeeId, actor.EmployeeName, NoteOf(input.Note));
        (move.Status, move.ToEmployeeId, move.ToEmployeeName) = (StockMove.Waiting, to.Id, Name(to));
        Db.Store(move);
        Save(stock, false);
        await Db.SaveChangesAsync(ct);
        return await MineAsync(actor, ct);
    }

    /// <summary>The receiver says if they got the items. Only then does the count move.</summary>
    public async Task<MyStockDto> AnswerAsync(InventoryActor actor, Guid id, AnswerHandoverInput input, CancellationToken ct)
    {
        await SettleAsync(id, input.Version, x => x.ToEmployeeId == actor.EmployeeId, actor.EmployeeName, input.Received ? StockMove.Done : StockMove.Declined, ct);
        return await MineAsync(actor, ct);
    }

    /// <summary>The giver takes back a handover nobody has answered.</summary>
    public async Task<MyStockDto> CancelAsync(InventoryActor actor, Guid id, Guid version, CancellationToken ct)
    {
        await SettleAsync(id, version, x => x.EmployeeId == actor.EmployeeId, actor.EmployeeName, StockMove.Cancelled, ct);
        return await MineAsync(actor, ct);
    }

    /// <summary>The office settles a handover when the receiver cannot, for example without a phone.</summary>
    public async Task<StockOverviewDto> SettleForAsync(string officeName, Guid id, AnswerHandoverInput input, CancellationToken ct)
    {
        await SettleAsync(id, input.Version, _ => true, officeName, input.Received ? StockMove.Done : StockMove.Cancelled, ct);
        return await OverviewAsync(ct);
    }

    private async Task SettleAsync(Guid id, Guid version, Func<StockMove, bool> mayAnswer, string byName, string status, CancellationToken ct)
    {
        await using var lease = await reservation.AcquireAsync(ct);
        var move = await Db.LoadAsync<StockMove>(id, ct);
        if (move is null || move.Kind != StockMove.Handover || !mayAnswer(move)) throw new NotFoundException("Handover", id);
        if (move.Status != StockMove.Waiting || move.Version != version) throw new InventoryConflictException(AnsweredMessage);
        if (status == StockMove.Done)
        {
            var from = await Db.LoadAsync<EmployeeStock>(move.EmployeeId, ct);
            var has = from?.Of(move.ItemId) ?? 0;
            // The office may have corrected the giver's count after the handover was offered.
            if (from is null || has < move.Quantity) throw new InventoryConflictException($"{move.EmployeeName} has only {has} {move.Unit} now. Ask the office to check the count.");
            from.Set(move.ItemId, has - move.Quantity);
            Save(from, false);
            var to = await Db.LoadAsync<EmployeeStock>(move.ToEmployeeId!.Value, ct);
            var isNew = to is null;
            to ??= new EmployeeStock { Id = move.ToEmployeeId.Value, CreatedUtc = Now };
            to.Set(move.ItemId, to.Of(move.ItemId) + move.Quantity);
            Save(to, isNew);
        }
        (move.Status, move.AnsweredByName, move.AnsweredUtc, move.UpdatedUtc) = (status, byName, Now, Now);
        Db.Store(move);
        await Db.SaveChangesAsync(ct);
    }

    private async Task<MyStockDto> SubtractAsync(InventoryActor actor, Guid version, string kind, Guid itemId, int quantity, string? note, string? location, CancellationToken ct)
    {
        await using var lease = await reservation.AcquireAsync(ct);
        var (stock, item) = await AvailableAsync(actor.EmployeeId, version, itemId, quantity, ct);
        var move = Move(kind, item, quantity, actor.EmployeeId, actor.EmployeeName, NoteOf(note));
        move.LocationName = location;
        Db.Store(move);
        stock.Set(itemId, stock.Of(itemId) - quantity);
        Save(stock, false);
        await Db.SaveChangesAsync(ct);
        return await MineAsync(actor, ct);
    }

    /// <summary>The employee's stock, when they have enough of the item that is not already promised to a colleague.</summary>
    private async Task<(EmployeeStock Stock, InventoryItem Item)> AvailableAsync(Guid employeeId, Guid version, Guid itemId, int quantity, CancellationToken ct)
    {
        if (quantity is < 1 or > MaxQuantity) throw new ValidationException($"Quantity must be between 1 and {MaxQuantity:N0}.");
        if (await Db.LoadAsync<InventoryItem>(itemId, ct) is not { IsCounted: true } item) throw new ValidationException("Choose an item that is counted.");
        // A repeated tap carries the old version, so the same items are never subtracted twice.
        var (stock, _) = await LoadAsync(employeeId, version, ct);
        var free = stock.Of(itemId) - (await WaitingFromAsync(employeeId, ct)).Where(x => x.ItemId == itemId).Sum(x => x.Quantity);
        if (quantity > free) throw new ValidationException($"You have {Math.Max(0, free)} {item.Unit} to use. If you really have more, ask the office to correct the count.");
        return (stock, item);
    }

    private async Task<(EmployeeStock Stock, bool IsNew)> LoadAsync(Guid employeeId, Guid version, CancellationToken ct)
    {
        var stock = await Db.LoadAsync<EmployeeStock>(employeeId, ct);
        if ((stock?.Version ?? Guid.Empty) != version) throw new InventoryConflictException(ChangedMessage);
        return (stock ?? new EmployeeStock { Id = employeeId, CreatedUtc = Now }, stock is null);
    }

    private void Save(EmployeeStock stock, bool isNew)
    {
        stock.UpdatedUtc = Now;
        if (isNew) Db.Insert(stock); else Db.Store(stock);
    }

    private async Task<List<StockMove>> WaitingFromAsync(Guid employeeId, CancellationToken ct) =>
        [.. await Db.Query<StockMove>().Where(x => x.Status == StockMove.Waiting && x.EmployeeId == employeeId).ToListAsync(ct)];

    /// <summary>Counted items, retired ones included: people may still have them.</summary>
    private async Task<Dictionary<Guid, InventoryItem>> CountedAsync(CancellationToken ct) =>
        (await Db.Query<InventoryItem>().Where(x => x.IsCounted).ToListAsync(ct)).ToDictionary(x => x.Id);

    private StockMove Move(string kind, InventoryItem item, int quantity, Guid employeeId, string employeeName, string note) => new()
    {
        Kind = kind, ItemId = item.Id, ItemName = item.Name, Unit = item.Unit, Quantity = quantity, EmployeeId = employeeId, EmployeeName = employeeName, Note = note,
        AtUtc = Now, CreatedUtc = Now, UpdatedUtc = Now,
    };

    private static string NoteOf(string? note)
    {
        var clean = (note ?? "").Trim();
        return clean.Length <= MaxNote ? clean : throw new ValidationException($"Keep the note to {MaxNote} characters.");
    }

    private static List<StockLineDto> Lines(EmployeeStock? stock, Dictionary<Guid, InventoryItem> items, IEnumerable<StockMove> waiting) =>
        (stock?.Lines ?? []).Where(x => items.ContainsKey(x.ItemId))
            .Select(x => new StockLineDto(x.ItemId, items[x.ItemId].Name, items[x.ItemId].Unit, x.Quantity, waiting.Where(w => w.EmployeeId == stock!.Id && w.ItemId == x.ItemId).Sum(w => w.Quantity)))
            .OrderBy(x => x.ItemName, StringComparer.OrdinalIgnoreCase).ToList();

    private static StockPersonDto Person(Employee x, EmployeeStock? stock, Dictionary<Guid, InventoryItem> items, IEnumerable<StockMove> waiting) =>
        new(x.Id, Name(x), x.IsActive, stock?.Version ?? Guid.Empty, Lines(stock, items, waiting));

    private static StockMoveDto Map(StockMove x) => new(x.Id, x.Version, x.Kind, x.Status, x.ItemName, x.Unit, x.Quantity, x.Before, x.EmployeeId, x.EmployeeName,
        x.ToEmployeeId, x.ToEmployeeName, x.LocationName, x.Note, x.AtUtc, x.AnsweredByName, x.AnsweredUtc);

    private static string Name(Employee x) => $"{x.FirstName} {x.LastName}".Trim();
}
