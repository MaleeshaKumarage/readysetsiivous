using CleaningSuite.Application.Invoicing;
using CleaningSuite.Domain.Invoicing;
using FluentValidation;

namespace CleaningSuite.Tests.Invoicing;

public class InvoiceDiscountsTests
{
    private static InvoiceLine Line(string key, decimal net, decimal vat = 25.5m) => new()
    {
        LineKey = key, Description = key, Quantity = 1, UnitPriceNet = net, NetAmount = net, VatRatePercent = vat,
        VatAmount = decimal.Round(net * vat / 100m, 2, MidpointRounding.AwayFromZero),
    };

    [Fact]
    public void Worked_example_from_the_design_takes_line_discount_first_then_spreads_the_invoice_discount()
    {
        var lines = new List<InvoiceLine> { Line("visits", 320), Line("deep", 45), Line("supplies", 25) };
        var invoice = InvoiceDiscounts.Apply(lines, [new("visits", "Percent", 10, " Regular customer ")], new("Percent", 5), true, out var dropped);

        Assert.Empty(dropped);
        Assert.Equal(new[] { 273.60m, 42.75m, 23.75m }, lines.Select(l => l.NetAmount!.Value));
        Assert.Equal(new[] { 69.77m, 10.90m, 6.06m }, lines.Select(l => l.VatAmount));
        Assert.Equal(new[] { 14.40m, 2.25m, 1.25m }, lines.Select(l => l.InvoiceDiscountShare));
        Assert.Equal(new[] { 320m, 45m, 25m }, lines.Select(l => l.NetBeforeDiscount!.Value));
        Assert.Equal((32m, "Percent", 10m, "Regular customer"), (lines[0].DiscountAmount, lines[0].DiscountType, lines[0].DiscountValue!.Value, lines[0].DiscountLabel));
        Assert.Null(lines[1].DiscountType);
        Assert.Equal(("Percent", 5m, 17.90m), (invoice!.Type, invoice.Value, invoice.Amount));
        Assert.Equal(340.10m, lines.Sum(l => l.NetAmount!.Value)); Assert.Equal(86.73m, lines.Sum(l => l.VatAmount));
    }

    [Fact]
    public void Invoice_amount_discount_adds_up_to_the_cent_and_keeps_vat_per_rate()
    {
        var lines = new List<InvoiceLine> { Line("a", 10), Line("b", 10), Line("c", 10, 14) };
        var invoice = InvoiceDiscounts.Apply(lines, null, new("Amount", 10), true, out _);
        Assert.Equal(10m, lines.Sum(l => l.InvoiceDiscountShare));
        Assert.Equal(20m, lines.Sum(l => l.NetAmount!.Value));
        Assert.All(lines, l => Assert.Equal(decimal.Round(l.NetAmount!.Value * l.VatRatePercent / 100m, 2, MidpointRounding.AwayFromZero), l.VatAmount));
        Assert.Equal(10m, invoice!.Amount);
    }

    [Fact]
    public void Amount_line_discount_and_full_discount_of_one_line()
    {
        var lines = new List<InvoiceLine> { Line("a", 100), Line("b", 50) };
        InvoiceDiscounts.Apply(lines, [new("a", "Amount", 12.5m), new("b", "Percent", 100)], null, true, out _);
        Assert.Equal((87.5m, 12.5m), (lines[0].NetAmount!.Value, lines[0].DiscountAmount));
        Assert.Equal((0m, 0m), (lines[1].NetAmount!.Value, lines[1].VatAmount));
    }

    [Fact]
    public void Lines_without_discounts_are_left_exactly_as_they_were()
    {
        var lines = new List<InvoiceLine> { Line("a", 100) };
        var invoice = InvoiceDiscounts.Apply(lines, [], null, true, out _);
        Assert.Null(invoice); Assert.Null(lines[0].NetBeforeDiscount); Assert.Equal((100m, 25.5m), (lines[0].NetAmount!.Value, lines[0].VatAmount));
    }

    [Fact]
    public void A_missing_line_is_dropped_in_preview_and_refused_on_issue()
    {
        var lines = new List<InvoiceLine> { Line("a", 100) };
        InvoiceDiscounts.Apply(lines, [new("gone", "Percent", 10)], null, false, out var dropped);
        Assert.Equal(["gone"], dropped); Assert.Equal(100m, lines[0].NetAmount);
        Assert.Throws<ValidationException>(() => InvoiceDiscounts.Apply([Line("a", 100)], [new("gone", "Percent", 10)], null, true, out _));
    }

    public static TheoryData<string, decimal, string?, decimal?> Bad => new()
    {
        { "Percent", 0, null, null }, { "Percent", 100.01m, null, null }, { "Percent", 5.555m, null, null },
        { "Amount", 0, null, null }, { "Amount", 100.01m, null, null }, { "Fixed", 5, null, null },
        { "Percent", 5, new string('x', 201), null }, { "Percent", 5, null, 150.01m }, { "Amount", 150.01m, "whole", null },
    };

    [Theory]
    [MemberData(nameof(Bad))]
    public void Out_of_range_discounts_are_refused(string type, decimal value, string? label, decimal? invoiceAmount)
    {
        var lines = new List<InvoiceLine> { Line("a", 100), Line("b", 50) };
        if (invoiceAmount is { } amount)
            Assert.Throws<ValidationException>(() => InvoiceDiscounts.Apply(lines, null, new("Amount", amount), true, out _));
        else if (label == "whole")
            Assert.Throws<ValidationException>(() => InvoiceDiscounts.Apply(lines, null, new(type, value), true, out _));
        else
            Assert.Throws<ValidationException>(() => InvoiceDiscounts.Apply(lines, [new("a", type, value, label)], null, true, out _));
    }

    [Fact]
    public void Duplicate_line_keys_cannot_be_discounted_on_their_own()
    {
        var lines = new List<InvoiceLine> { Line("same", 10), Line("same", 20) };
        Assert.Throws<ValidationException>(() => InvoiceDiscounts.Apply(lines, [new("same", "Percent", 10)], null, true, out _));
        Assert.Throws<ValidationException>(() => InvoiceDiscounts.Apply([Line("a", 10)], [new("a", "Percent", 10), new("a", "Percent", 5)], null, true, out _));
    }
}
