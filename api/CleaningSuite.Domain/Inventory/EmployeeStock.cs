using CleaningSuite.Domain.Common;

namespace CleaningSuite.Domain.Inventory;

/// <summary>How many of one counted item an employee has.</summary>
public sealed record StockLine(Guid ItemId, int Quantity);

/// <summary>The counted items one employee has now, such as bed linen and towels. The id is the employee's own id. Every change is also a <see cref="StockMove"/>.</summary>
public class EmployeeStock : BaseDocument
{
    public List<StockLine> Lines { get; set; } = [];

    public int Of(Guid itemId) => Lines.FirstOrDefault(x => x.ItemId == itemId)?.Quantity ?? 0;

    public void Set(Guid itemId, int quantity)
    {
        if (quantity < 0) throw new ArgumentOutOfRangeException(nameof(quantity));
        Lines = [.. Lines.Where(x => x.ItemId != itemId), .. quantity == 0 ? [] : new[] { new StockLine(itemId, quantity) }];
    }
}

/// <summary>One change to what employees have: who, what, how many and when. Only a handover changes after it is written, when it is answered.</summary>
public class StockMove : BaseDocument
{
    public const string Taken = "Taken", Handover = "Handover", Used = "Used", Returned = "Returned", Corrected = "Corrected";
    public const string Done = "Done", Waiting = "Waiting", Declined = "Declined", Cancelled = "Cancelled";

    public string Kind { get; set; } = "";
    public string Status { get; set; } = Done;
    public Guid ItemId { get; set; }
    public string ItemName { get; set; } = "";
    public string Unit { get; set; } = "";
    /// <summary>How many moved. A correction holds the new count, with the old one in <see cref="Before"/>.</summary>
    public int Quantity { get; set; }
    public int? Before { get; set; }
    /// <summary>Whose count changes. On a handover, the giver.</summary>
    public Guid EmployeeId { get; set; }
    public string EmployeeName { get; set; } = "";
    public Guid? ToEmployeeId { get; set; }
    public string? ToEmployeeName { get; set; }
    /// <summary>The store it was taken from or returned to.</summary>
    public string? LocationName { get; set; }
    public string Note { get; set; } = "";
    public DateTime AtUtc { get; set; }
    public string? AnsweredByName { get; set; }
    public DateTime? AnsweredUtc { get; set; }
}
