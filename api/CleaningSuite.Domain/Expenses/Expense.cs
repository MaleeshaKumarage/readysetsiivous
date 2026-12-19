using CleaningSuite.Domain.Common;

namespace CleaningSuite.Domain.Expenses;

/// <summary>Whose cost an expense is. Chosen by whoever adds it; an admin can correct it when approving.</summary>
public enum ExpenseKind
{
    /// <summary>A cost of the business. Counts against profit in the ledger.</summary>
    Company,
    /// <summary>The employee's own cost. Kept as a record only: not reimbursed and not in profit.</summary>
    Personal,
}

/// <summary>Who paid a company expense.</summary>
public enum ExpensePaidBy
{
    /// <summary>The employee paid out of their own pocket, so the company owes them a reimbursement.</summary>
    Employee,
    /// <summary>The company paid (company card or account). Nothing is owed to anyone.</summary>
    Company,
}

/// <summary>Where an expense is. Submitted → Approved → Reimbursed (employee-paid company expenses), or Submitted → Rejected.</summary>
public enum ExpenseStatus
{
    Submitted,
    Approved,
    Rejected,
    Reimbursed,
}

public static class ExpenseCategories
{
    public const string Supplies = "Supplies";
    public const string Travel = "Travel";
    public const string Parking = "Parking";
    public const string Tools = "Tools";
    public const string Phone = "Phone";
    public const string Other = "Other";
    public static readonly IReadOnlyList<string> All = [Supplies, Travel, Parking, Tools, Phone, Other];
}

/// <summary>A stored receipt file: a photo (.jpg, .png, .webp) or a PDF.</summary>
public sealed record ExpenseReceipt(Guid Id, string Extension, string FileName);

/// <summary>One recorded change to an expense: who did what, and when.</summary>
public sealed record ExpenseChange(DateTime AtUtc, string ByName, string What);

/// <summary>
/// One expense: a payment made for the business or by an employee. <see cref="PaidOn"/> is the day the payment was made, often
/// in an earlier month; the ledger counts the expense in that month. Amounts are frozen once approved.
/// </summary>
public class Expense : BaseDocument
{
    /// <summary>The employee the expense belongs to, or null for an expense of the company itself.</summary>
    public Guid? EmployeeId { get; set; }
    public string? EmployeeName { get; set; }
    /// <summary>The day the payment was made, in the tenant's local calendar.</summary>
    public DateOnly PaidOn { get; set; }
    /// <summary>The amount paid, VAT included.</summary>
    public decimal AmountGross { get; set; }
    public decimal VatRatePercent { get; set; }
    public decimal VatAmount { get; set; }
    public decimal NetAmount { get; set; }
    public string Category { get; set; } = ExpenseCategories.Other;
    public string Description { get; set; } = "";
    public ExpenseKind Kind { get; set; }
    public ExpensePaidBy PaidBy { get; set; }
    /// <summary>The customer and property the expense was for, when it was for one (for example parking at a site).</summary>
    public Guid? CompanyId { get; set; }
    public Guid? BranchId { get; set; }
    public List<ExpenseReceipt> Receipts { get; set; } = [];
    public ExpenseStatus Status { get; set; } = ExpenseStatus.Submitted;
    public string CreatedByName { get; set; } = "";
    public string? DecisionNote { get; set; }
    public string? DecidedByName { get; set; }
    public DateTime? DecidedUtc { get; set; }
    public DateOnly? ReimbursedOn { get; set; }
    public List<ExpenseChange> History { get; set; } = [];

    /// <summary>An approved company expense the employee paid themselves: the company owes them this amount.</summary>
    public bool IsReimbursable => Kind == ExpenseKind.Company && PaidBy == ExpensePaidBy.Employee && EmployeeId.HasValue;

    /// <summary>Counts in the ledger: approved (or already reimbursed).</summary>
    public bool IsApproved => Status is ExpenseStatus.Approved or ExpenseStatus.Reimbursed;
}
