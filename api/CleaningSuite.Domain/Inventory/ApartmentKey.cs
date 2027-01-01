using CleaningSuite.Domain.Common;

namespace CleaningSuite.Domain.Inventory;

/// <summary>
/// One physical key to an apartment (a customer's branch). It always has one holder: the office, one employee, the
/// customer, or nobody known (missing). Keys are never deleted while in use; a key that is no longer used is retired.
/// </summary>
public sealed class ApartmentKey : BaseDocument
{
    public const string Office = "Office";
    public const string WithEmployee = "Employee";
    public const string WithCustomer = "Customer";
    public const string Missing = "Missing";
    public const string Retired = "Retired";
    public static readonly string[] Places = [Office, WithEmployee, WithCustomer, Missing, Retired];
    public static readonly string[] OpensChoices = ["Apartment", "Building", "Storage", "Mailbox", "Other"];

    public Guid CompanyId { get; set; }
    public Guid BranchId { get; set; }
    /// <summary>The running number on the key ring tag. Only the tag goes on the ring, so a lost ring does not tell which door it opens.</summary>
    public int TagNumber { get; set; }
    /// <summary>The number engraved on the key, unique among the apartment's keys in use.</summary>
    public string Number { get; set; } = "";
    public string Opens { get; set; } = OpensChoices[0];
    public string Notes { get; set; } = "";
    public string Place { get; set; } = Office;
    public Guid? EmployeeId { get; set; }
    public string? EmployeeName { get; set; }
    /// <summary>Who had the key when it was marked missing: an employee's name, "the office" or "the customer".</summary>
    public string? LastHolder { get; set; }
    /// <summary>Newest first.</summary>
    public List<KeyEvent> History { get; set; } = [];
    /// <summary>Stored for the unique index: apartment and number for a key in use, the key's own id once retired.</summary>
    public string UniqueNumber { get; set; } = "";

    public string Tag => $"K-{TagNumber:000}";
    public bool IsHeld => Place is Office or WithEmployee or Missing;

    public static string Normalize(string number) => number.Trim().ToUpperInvariant();

    public void SetNumber(string number)
    {
        Number = number.Trim();
        UniqueNumber = Place == Retired ? $"retired:{Id:N}" : $"{BranchId:N}:{Normalize(Number)}";
    }

    public void MoveTo(string place, Guid? employeeId, string? employeeName, KeyEvent entry)
    {
        LastHolder = place != Missing ? null : Place switch { WithEmployee => EmployeeName, WithCustomer => "the customer", _ => "the office" };
        Place = place;
        EmployeeId = place == WithEmployee ? employeeId : null;
        EmployeeName = place == WithEmployee ? employeeName : null;
        SetNumber(Number);
        Record(entry);
    }

    public void Record(KeyEvent entry)
    {
        History.Insert(0, entry);
        UpdatedUtc = entry.AtUtc;
    }
}

/// <summary>One line of a key's history: what happened, when and by whom.</summary>
public sealed record KeyEvent(DateTime AtUtc, string ByName, string What, string? Reason = null);
