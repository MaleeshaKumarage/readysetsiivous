using CleaningSuite.Application.Inventory;
using CleaningSuite.Domain.Employees;
using CleaningSuite.Domain.Inventory;
using CleaningSuite.Domain.Partners;
using FluentValidation;
using Marten;

namespace CleaningSuite.Application.Partners;

/// <summary>What a key pickup or handover does to the apartment's registered keys. Runs inside the request's own save.</summary>
internal static class KeyHandling
{
    /// <summary>A pickup concerns keys the customer has; a handover, keys we have.</summary>
    private static bool Concerns(PartnerKeyRequest request, ApartmentKey key) => request.Kind == PartnerKeyRequest.KindHandover
        ? key.Place is ApartmentKey.Office or ApartmentKey.WithEmployee
        : key.Place == ApartmentKey.WithCustomer;

    public static IReadOnlyList<KeyChoiceDto> Choices(PartnerKeyRequest request, IEnumerable<ApartmentKey> keys) =>
        keys.Where(k => Concerns(request, k)).OrderBy(k => k.Number, StringComparer.OrdinalIgnoreCase)
            .Select(k => new KeyChoiceDto(k.Id, k.Tag, k.Number, k.Opens, k.Place, k.EmployeeName)).ToList();

    public static async Task<List<KeyRequestKey>> ApplyAsync(IDocumentSession db, PartnerKeyRequest request, IReadOnlyList<Guid> keyIds,
        IReadOnlyList<string> newNumbers, DateTime now, CancellationToken ct)
    {
        var handover = request.Kind == PartnerKeyRequest.KindHandover;
        var inUse = (await db.Query<ApartmentKey>().Where(x => x.BranchId == request.BranchId && x.Place != ApartmentKey.Retired).ToListAsync(ct)).ToList();
        var choices = inUse.Where(k => Concerns(request, k)).OrderBy(k => k.Number, StringComparer.OrdinalIgnoreCase).ToList();
        var chosen = keyIds.ToHashSet();
        if (chosen.Any(id => choices.All(k => k.Id != id)))
            throw new InventoryConflictException("One of the chosen keys has moved since this page was loaded. Refresh and choose again.");

        var numbers = newNumbers.Select(x => (x ?? "").Trim()).Where(x => x.Length > 0).ToList();
        if (numbers.Count > ApartmentKeyService.MaxNumbers) throw new ValidationException($"Add up to {ApartmentKeyService.MaxNumbers} keys at a time.");
        numbers.ForEach(ApartmentKeyService.CheckNumber);
        if (numbers.GroupBy(ApartmentKey.Normalize).FirstOrDefault(g => g.Count() > 1) is { } twice) throw ApartmentKeyService.InUse(twice.First());
        foreach (var number in numbers)
            if (inUse.FirstOrDefault(k => ApartmentKey.Normalize(k.Number) == ApartmentKey.Normalize(number)) is { } known)
                throw new InventoryConflictException(choices.Contains(known)
                    ? $"Key {known.Number} is already in the list. Tick it instead of typing it."
                    : $"Key {known.Number} is already registered for this apartment: {Where(known)}. Ask the office to correct it.");

        if (chosen.Count == 0 && numbers.Count == 0)
        {
            if (!handover) throw new ValidationException("Tick the keys you received, or type the number of a key that is not in the list.");
            // Keys handed over before they were ever registered: nothing to choose from.
            if (choices.Count > 0) throw new ValidationException("Tick the keys you gave back.");
        }

        var employee = await db.LoadAsync<Employee>(request.AssignedEmployeeId!.Value, ct);
        var name = employee is null ? "the employee" : $"{employee.FirstName} {employee.LastName}".Trim();
        var (place, what) = handover ? (ApartmentKey.WithCustomer, $"Given back to the customer by {name}") : (ApartmentKey.WithEmployee, $"Picked up from the customer by {name}");
        var result = new List<KeyRequestKey>();
        foreach (var key in choices)
        {
            var moved = chosen.Contains(key.Id);
            // A handover lists every key we have, so only one the employee carries was expected to go back.
            if (!moved && handover && key.EmployeeId != request.AssignedEmployeeId) continue;
            if (moved) key.MoveTo(place, request.AssignedEmployeeId, name, ApartmentKeyService.Event(now, what));
            else key.Record(ApartmentKeyService.Event(now, handover ? "Not given back at the handover" : "Not received at the pickup"));
            db.Store(key);
            result.Add(new(key.Id, key.Number, key.Opens, moved));
        }
        var tag = numbers.Count == 0 ? 0 : await ApartmentKeyService.LastTagAsync(db, ct);
        foreach (var number in numbers)
        {
            var key = new ApartmentKey { CompanyId = request.CompanyId, BranchId = request.BranchId, TagNumber = ++tag, Place = ApartmentKey.WithCustomer, CreatedUtc = now };
            key.SetNumber(number);
            key.Record(ApartmentKeyService.Event(now, handover ? "Registered at the handover" : "Registered at the pickup"));
            key.MoveTo(place, request.AssignedEmployeeId, name, ApartmentKeyService.Event(now, what));
            db.Store(key);
            result.Add(new(key.Id, key.Number, key.Opens, true));
        }
        return result;
    }

    private static string Where(ApartmentKey key) => key.Place switch
    {
        ApartmentKey.Office => "in the office", ApartmentKey.WithEmployee => $"with {key.EmployeeName}", ApartmentKey.WithCustomer => "with the customer", _ => "missing",
    };
}
