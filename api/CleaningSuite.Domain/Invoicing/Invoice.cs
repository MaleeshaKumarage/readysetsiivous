using CleaningSuite.Domain.Bookings;
using CleaningSuite.Domain.Common;

namespace CleaningSuite.Domain.Invoicing;

/// <summary>Invoice with full snapshots. PDF is regenerable from this document alone.</summary>
public class Invoice : BaseDocument
{
    public const string StatusDraft = "Draft";
    public const string StatusIssued = "Issued";
    public const string StatusPaid = "Paid";
    public const string StatusVoided = "Voided";

    public string InvoiceNumber { get; set; } = "";
    public Guid BookingId { get; set; }
    public string BookingNumber { get; set; } = "";
    public Customer Customer { get; set; } = new();

    /// <summary>Copy of TenantProfile at issue time.</summary>
    public IssuerInfo Issuer { get; set; } = new();

    public List<InvoiceLine> Lines { get; set; } = [];
    public Money Total { get; set; } = new();
    public string Currency { get; set; } = "EUR";
    public DateTime IssueDate { get; set; }
    public DateTime DueDate { get; set; }
    public string Status { get; set; } = StatusIssued;
    public DateTime? PaidAtUtc { get; set; }
    public Guid? CompanyId { get; set; }
    public DateOnly? PeriodFrom { get; set; }
    public DateOnly? PeriodTo { get; set; }
    public string Language { get; set; } = "fi";
    public Address BillingAddress { get; set; } = new();
    public string CustomerBusinessId { get; set; } = "";
    public string PaymentReference { get; set; } = "";
    public bool IssuerIsSample { get; set; }
    public Guid? ManualSubmissionId { get; set; }
    public string? ManualRequestFingerprint { get; set; }
    /// <summary>Discount on the whole invoice, spread over the lines. Null on invoices without one, including all older invoices.</summary>
    public InvoiceDiscount? Discount { get; set; }
}

/// <summary>A whole-invoice discount as entered, with the euros it took off before VAT.</summary>
public class InvoiceDiscount
{
    /// <summary>"Percent" or "Amount".</summary>
    public string Type { get; set; } = "";
    public decimal Value { get; set; }
    public string? Label { get; set; }
    public decimal Amount { get; set; }
}

public class IssuerInfo
{
    public string CompanyName { get; set; } = "";
    public string BusinessId { get; set; } = "";
    public Address CompanyAddress { get; set; } = new();
    public string Email { get; set; } = "";
    public string Phone { get; set; } = "";
    public string BankAccountIBAN { get; set; } = "";
    public string BankBic { get; set; } = "";
}

public class InvoiceLine
{
    public string Description { get; set; } = "";
    public decimal Quantity { get; set; } = 1;
    public decimal UnitPriceNet { get; set; }
    public decimal VatRatePercent { get; set; }
    public decimal VatAmount { get; set; }
    public decimal? NetAmount { get; set; }
    public decimal Total => (NetAmount ?? Quantity * UnitPriceNet) + VatAmount;
    public Guid? ShiftId { get; set; }
    public string ShiftName { get; set; } = "";
    public string BranchName { get; set; } = "";
    public Guid? BranchId { get; set; }
    public DateTime? CompletedAtUtc { get; set; }
    public DateOnly? CompletedOn { get; set; }
    public decimal Hours { get; set; }
    public int Occurrences { get; set; }
    public string PricingMode { get; set; } = "";
    public DateOnly? PeriodFrom { get; set; }
    public DateOnly? PeriodTo { get; set; }
    public string LineKey { get; set; } = "";
    public string? Month { get; set; }
    public string? OverrideReason { get; set; }
    /// <summary>
    /// Start of each visit this line bills, for per-visit and hourly lines. A branch main shift is checked against
    /// these, so one invoiced visit does not block the shift's other visits in the same period.
    /// </summary>
    public List<DateTime> OccurrenceStartsUtc { get; set; } = [];
    /// <summary>The visit numbers this line bills on a branch main shift, so the customer can match visits to the invoice.</summary>
    public List<int> VisitNumbers { get; set; } = [];
    /// <summary>The key pickup or handover this line bills, so it is billed once while the invoice is issued or paid.</summary>
    public Guid? KeyRequestId { get; set; }
    /// <summary>Net before any discount. Null when the line has no discount; NetAmount is then the undiscounted net.</summary>
    public decimal? NetBeforeDiscount { get; set; }
    /// <summary>"Percent" or "Amount" when the line has its own discount.</summary>
    public string? DiscountType { get; set; }
    public decimal? DiscountValue { get; set; }
    public string? DiscountLabel { get; set; }
    /// <summary>Euros the line's own discount took off, before VAT.</summary>
    public decimal DiscountAmount { get; set; }
    /// <summary>Euros of the whole-invoice discount spread onto this line, before VAT.</summary>
    public decimal InvoiceDiscountShare { get; set; }
}
