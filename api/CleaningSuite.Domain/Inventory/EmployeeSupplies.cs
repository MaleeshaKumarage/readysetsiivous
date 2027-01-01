using CleaningSuite.Domain.Common;

namespace CleaningSuite.Domain.Inventory;

/// <summary>One supply an employee uses, and how much they said they have left. The name and unit are copied from the catalogue.</summary>
public sealed record EmployeeSupply(Guid ItemId, string ItemName, string Unit, string Level = EmployeeSupply.Enough)
{
    public const string Enough = "Enough", Low = "Low", Out = "Out";
    public static readonly IReadOnlyList<string> Levels = [Enough, Low, Out];
    public bool IsNeeded => Level != Enough;
}

/// <summary>The supplies one employee uses, when the office tracks them. It has the employee's own id, so there is one per employee.</summary>
public class EmployeeSupplies : BaseDocument
{
    /// <summary>Off for someone who gets supplies elsewhere: no weekly check, and the office sees no warnings for them.</summary>
    public bool Tracked { get; set; }
    /// <summary>When tracking was switched on, so a first check is not late on day one.</summary>
    public DateTime? TrackedSinceUtc { get; set; }
    public List<EmployeeSupply> Items { get; set; } = [];
    /// <summary>When the employee last checked their supplies.</summary>
    public DateTime? CheckedUtc { get; set; }

    /// <summary>Marks delivered items as Enough again.</summary>
    public void Refill(IEnumerable<Guid> itemIds)
    {
        var delivered = itemIds.ToHashSet();
        Items = Items.Select(x => delivered.Contains(x.ItemId) ? x with { Level = EmployeeSupply.Enough } : x).ToList();
    }
}
