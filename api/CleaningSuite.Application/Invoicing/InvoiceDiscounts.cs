using System.Globalization;
using CleaningSuite.Domain.Invoicing;
using static CleaningSuite.Application.Invoicing.ShiftBillingSettingsService;

namespace CleaningSuite.Application.Invoicing;

/// <summary>A discount the admin enters: a percentage or a euro amount before VAT, with an optional label for the invoice.</summary>
public record DiscountInput(string Type, decimal Value, string? Label = null);
/// <summary>A discount on one invoice line, matched by the line's key in the preview.</summary>
public record LineDiscountInput(string LineKey, string Type, decimal Value, string? Label = null);

/// <summary>
/// Line discounts come off each line first, then the invoice discount is spread over the lines in proportion to their
/// net, to the cent. VAT is then worked out per line on its discounted net, so each VAT rate is charged on what is paid.
/// </summary>
public static class InvoiceDiscounts
{
    public const string Percent = "Percent";
    public const string Amount = "Amount";

    public static DiscountInput Normalize(DiscountInput discount, string what)
    {
        if (discount is null || discount.Type is not (Percent or Amount)) Invalid($"Choose a percentage or a euro amount for the {what}.");
        if (discount!.Type == Percent && (discount.Value <= 0 || discount.Value > 100 || discount.Value != Round(discount.Value)))
            Invalid($"Enter a {what} from 0.01 to 100 %, with at most two decimals.");
        if (discount.Type == Amount && (discount.Value <= 0 || discount.Value > 1_000_000 || discount.Value != Round(discount.Value)))
            Invalid($"Enter a {what} from 0.01 to 1,000,000 €, with at most two decimals.");
        var label = string.IsNullOrWhiteSpace(discount.Label) ? null : discount.Label.Trim();
        if (label?.Length > 200) Invalid($"The {what} label can be at most 200 characters.");
        return discount with { Value = Canonical(discount.Value), Label = label };
    }

    /// <summary>
    /// Applies the discounts to the lines in place and returns the invoice discount as stored on the invoice.
    /// A line discount whose line is gone is skipped and its key returned in <paramref name="dropped"/> unless
    /// <paramref name="strict"/> is set, when it is refused instead.
    /// </summary>
    public static InvoiceDiscount? Apply(List<InvoiceLine> lines, IReadOnlyList<LineDiscountInput>? lineDiscounts, DiscountInput? invoiceDiscount,
        bool strict, out List<string> dropped)
    {
        dropped = [];
        var requested = lineDiscounts?.ToArray() ?? [];
        if (requested.Length > 500) Invalid("Add at most 500 line discounts.");
        if (requested.Any(d => d is null || string.IsNullOrWhiteSpace(d.LineKey))) Invalid("Each line discount must name its invoice line.");
        if (requested.GroupBy(d => d.LineKey).Any(g => g.Count() > 1)) Invalid("A line can have only one discount.");
        foreach (var request in requested)
        {
            var matches = lines.Where(l => l.LineKey == request.LineKey).ToArray();
            if (matches.Length == 0)
            {
                if (strict) Invalid("A discounted line is no longer on this invoice. Load a new preview and check the discounts.");
                dropped.Add(request.LineKey);
                continue;
            }
            if (matches.Length > 1) Invalid("This invoice line cannot be discounted on its own. Use a discount on the whole invoice instead.");
            var discount = Normalize(new DiscountInput(request.Type, request.Value, request.Label), "line discount");
            var line = matches[0];
            var before = line.NetAmount ?? Round(line.Quantity * line.UnitPriceNet);
            var off = discount.Type == Percent ? Round(before * discount.Value / 100m) : discount.Value;
            if (off > before)
                Invalid(string.Create(CultureInfo.InvariantCulture, $"The discount on \"{Name(line)}\" is larger than the line. Enter at most {before:0.00} €."));
            line.NetBeforeDiscount = before;
            line.DiscountType = discount.Type; line.DiscountValue = discount.Value; line.DiscountLabel = discount.Label;
            line.DiscountAmount = off;
            line.NetAmount = before - off;
        }

        InvoiceDiscount? result = null;
        if (invoiceDiscount is not null)
        {
            var discount = Normalize(invoiceDiscount, "invoice discount");
            var subtotal = lines.Sum(l => l.NetAmount ?? Round(l.Quantity * l.UnitPriceNet));
            if (subtotal <= 0) Invalid("There is nothing to discount on this invoice.");
            var off = discount.Type == Percent ? Round(subtotal * discount.Value / 100m) : discount.Value;
            if (off > subtotal)
                Invalid(string.Create(CultureInfo.InvariantCulture, $"The invoice discount is larger than the invoice. Enter at most {subtotal:0.00} €."));
            var nets = lines.Select(l => l.NetAmount ?? Round(l.Quantity * l.UnitPriceNet)).ToArray();
            var shares = nets.Select(net => net <= 0 ? 0m : decimal.Floor(off * net / subtotal * 100m) / 100m).ToArray();
            // Leftover cents go to the largest lines, one cent each, never past a line's own net.
            var order = Enumerable.Range(0, lines.Count).OrderByDescending(i => nets[i]).ThenBy(i => i).ToArray();
            var left = off - shares.Sum();
            while (left > 0)
            {
                var given = false;
                foreach (var i in order)
                {
                    if (left <= 0) break;
                    if (shares[i] + 0.01m > nets[i]) continue;
                    shares[i] += 0.01m; left -= 0.01m; given = true;
                }
                if (!given) break;
            }
            for (var i = 0; i < lines.Count; i++)
            {
                if (shares[i] == 0) continue;
                var line = lines[i];
                line.NetBeforeDiscount ??= nets[i];
                line.InvoiceDiscountShare = shares[i];
                line.NetAmount = nets[i] - shares[i];
            }
            result = new InvoiceDiscount { Type = discount.Type, Value = discount.Value, Label = discount.Label, Amount = off };
        }

        foreach (var line in lines.Where(l => l.NetBeforeDiscount.HasValue))
            line.VatAmount = Round(line.NetAmount!.Value * line.VatRatePercent / 100m);
        return result;
    }

    private static string Name(InvoiceLine line) => string.IsNullOrWhiteSpace(line.ShiftName) ? line.Description : line.ShiftName;
    private static decimal Canonical(decimal value) => decimal.Parse(value.ToString("G29", CultureInfo.InvariantCulture), CultureInfo.InvariantCulture);
}
