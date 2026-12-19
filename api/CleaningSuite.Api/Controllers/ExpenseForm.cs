using System.Globalization;
using CleaningSuite.Application.Expenses;
using CleaningSuite.Domain.Expenses;
using FluentValidation;

namespace CleaningSuite.Api.Controllers;

/// <summary>Reads an expense from a multipart form: its fields and up to five receipt files named "Receipts".</summary>
internal static class ExpenseForm
{
    /// <summary>Room for the most receipts at the per-file limit, plus form overhead. Anything larger is refused before it is read.</summary>
    public const long MaxRequestBytes = ExpenseService.MaxReceipts * ExpenseService.MaxReceiptBytes + 1024 * 1024;

    public static ExpenseInput Input(IFormCollection form)
    {
        if (!DateOnly.TryParseExact(form["PaidOn"].ToString(), "yyyy-MM-dd", CultureInfo.InvariantCulture, DateTimeStyles.None, out var paidOn))
            throw new ValidationException("Enter the date the payment was made.");
        if (!decimal.TryParse(form["AmountGross"].ToString(), NumberStyles.Number, CultureInfo.InvariantCulture, out var amount))
            throw new ValidationException("Enter the amount paid.");
        if (!decimal.TryParse(form["VatRatePercent"].ToString(), NumberStyles.Number, CultureInfo.InvariantCulture, out var vat))
            throw new ValidationException("Enter the VAT rate.");
        if (!Enum.TryParse<ExpenseKind>(form["Kind"].ToString(), true, out var kind) || !Enum.IsDefined(kind))
            throw new ValidationException("Choose Company or Personal.");
        var paidByText = form["PaidBy"].ToString();
        var paidBy = ExpensePaidBy.Employee;
        if (paidByText.Length > 0 && (!Enum.TryParse(paidByText, true, out paidBy) || !Enum.IsDefined(paidBy)))
            throw new ValidationException("Choose who paid.");
        return new ExpenseInput(paidOn, amount, vat, form["Category"].ToString(), form["Description"].ToString(), kind, paidBy,
            OptionalGuid(form, "CompanyId"), OptionalGuid(form, "BranchId"));
    }

    public static Guid Version(IFormCollection form) => Guid.TryParse(form["Version"].ToString(), out var version)
        ? version : throw new ValidationException("Refresh the page and try again.");

    public static async Task<IReadOnlyList<ReceiptUpload>> ReceiptsAsync(IFormCollection form, CancellationToken ct)
    {
        var files = form.Files.GetFiles("Receipts");
        if (files.Count > ExpenseService.MaxReceipts) throw new ValidationException($"Attach up to {ExpenseService.MaxReceipts} receipt files.");
        var result = new List<ReceiptUpload>();
        foreach (var file in files)
        {
            if (file.Length == 0) throw new ValidationException("Choose a non-empty receipt file.");
            if (file.Length > ExpenseService.MaxReceiptBytes) throw new ValidationException("Each receipt must be 10 MiB or smaller.");
            await using var input = file.OpenReadStream();
            using var buffer = new MemoryStream();
            await input.CopyToAsync(buffer, ct);
            result.Add(new ReceiptUpload(buffer.ToArray(), file.FileName));
        }
        return result;
    }

    private static Guid? OptionalGuid(IFormCollection form, string name)
    {
        var text = form[name].ToString();
        if (text.Length == 0) return null;
        return Guid.TryParse(text, out var id) ? id : throw new ValidationException("Choose a valid customer and property.");
    }
}
