using System.Globalization;
using CleaningSuite.Application.Finance;
using CleaningSuite.Infrastructure.QualityCycle;
using QuestPDF.Fluent;
using QuestPDF.Infrastructure;

namespace CleaningSuite.Infrastructure.Finance;

/// <summary>
/// The copy of one employee's month that the employee may see: which address they worked at, when, the hours paid and the pay with VAT.
/// Customer names, branch profit and other people's pay never appear; the address is the location's name as the ledger shows it.
/// </summary>
public static class EmployeeWorkSummaryPdfRenderer
{
    static EmployeeWorkSummaryPdfRenderer() => QuestPDF.Settings.License = LicenseType.Community;

    private static readonly CultureInfo Culture = CultureInfo.GetCultureInfo("en-IE");

    public static string MonthText(string month) =>
        DateTime.ParseExact(month + "-01", "yyyy-MM-dd", CultureInfo.InvariantCulture).ToString("MMMM yyyy", CultureInfo.GetCultureInfo("en-GB"));

    public static string FileName(FinanceLedger ledger, LedgerPerson person) => $"work-summary-{ledger.Month}-{Slug(person.Name)}.pdf";

    /// <summary>The summary, or null when the month has no such person.</summary>
    public static byte[]? Render(FinanceLedger ledger, Guid personId, string issuer, string timeZoneId, DateTime generatedUtc)
    {
        if (ledger.People.FirstOrDefault(p => p.EmployeeId == personId) is not { } person) return null;
        var zone = Zone(timeZoneId);
        var vat = ledger.PayVatRatePercent.ToString("0.##", CultureInfo.InvariantCulture);
        return Document.Create(container => container.Page(page =>
        {
            ReportPdfTheme.Page(page);
            page.Header().Element(c => ReportPdfTheme.Header(c, person.Name,
                $"Work summary · {MonthText(ledger.Month)}{(string.IsNullOrWhiteSpace(issuer) ? "" : " · from " + issuer.Trim())}"));
            page.Content().PaddingTop(14).Column(col =>
            {
                col.Spacing(12);
                col.Item().Row(row =>
                {
                    row.Spacing(8);
                    Box(row, "Work orders", person.Shifts.ToString(CultureInfo.InvariantCulture), Hours(person.Hours) + " paid");
                    Box(row, "Net", Money(person.PayNet), "excl. VAT");
                    Box(row, $"VAT {vat}%", Money(person.PayVat), "on the net pay");
                    Box(row, "To pay", Money(person.ToPay), person.ReimbursementsGross != 0 ? $"incl. {Money(person.ReimbursementsGross)} reimbursements" : "incl. VAT");
                });
                if (person.MissingRates > 0)
                    col.Item().Text($"{person.MissingRates} {(person.MissingRates == 1 ? "work order has" : "work orders have")} no pay rate yet, so the totals leave {(person.MissingRates == 1 ? "it" : "them")} out.").SemiBold();
                col.Item().Element(c => ReportPdfTheme.Band(c, "Work orders"));
                col.Item().Table(table =>
                {
                    table.ColumnsDefinition(x => { x.RelativeColumn(1.2f); x.RelativeColumn(3.6f); x.RelativeColumn(1.2f); x.RelativeColumn(0.8f); x.RelativeColumn(1.5f); x.RelativeColumn(1.1f); x.RelativeColumn(1f); x.RelativeColumn(1.1f); });
                    table.Header(h => { foreach (var t in new[] { "Date", "Address", "Scheduled", "Paid hours", "Pay worked out", "Net", "VAT", "To pay" }) Head(h.Cell(), t, t is not ("Date" or "Address" or "Scheduled")); });
                    foreach (var l in person.Lines.OrderBy(l => l.StartUtc))
                    {
                        table.Cell().Element(Cell).Text(Date(l.StartUtc, zone)).SemiBold();
                        table.Cell().Element(Cell).Text(l.BranchName);
                        table.Cell().Element(Cell).Text(Time(l.StartUtc, l.EndUtc, zone));
                        Num(table, Hours(l.PaidHours));
                        Num(table, l.Rate is { } rate ? $"{Hours(l.PaidHours)} × {Money(rate)}{(l.ExtraNet != 0 ? " + " + Money(l.ExtraNet) : "")}" : "Not set");
                        Num(table, l.PayNet is { } net ? Money(net) : "—");
                        Num(table, l.PayVat is { } v ? Money(v) : "—");
                        Num(table, l.PayNet is { } n && l.PayVat is { } x ? Money(n + x) : "—", bold: true);
                    }
                    if (person.ReimbursementsGross != 0)
                    {
                        table.Cell().ColumnSpan(7).Element(Cell).Text("Reimbursements: company expenses you paid this month");
                        Num(table, Money(person.ReimbursementsGross), bold: true);
                    }
                    Total(table, person.Shifts == 1 ? "1 shift" : $"{person.Shifts} shifts", 3); Num(table, Hours(person.Hours), total: true); Num(table, "", total: true);
                    Num(table, Money(person.PayNet), total: true); Num(table, Money(person.PayVat), total: true); Num(table, Money(person.ToPay), total: true);
                });
                KeyJobsPdfTable.Add(col, person, zone);
                col.Item().PaddingTop(6).Text($"Completed work orders in {MonthText(ledger.Month)}. Pay is the scheduled hours of each work order × your pay rate for it, "
                    + $"plus any extra agreed with you. VAT {vat}% is added on the net pay.").FontSize(7.5f);
            });
            page.Footer().Element(c => ReportPdfTheme.Footer(c, generatedUtc));
        })).GeneratePdf();
    }

    private static void Box(RowDescriptor row, string label, string value, string note) =>
        row.RelativeItem().Background(ReportPdfTheme.Pale).Border(0.5f).BorderColor(ReportPdfTheme.Line).Padding(8).Column(x =>
        {
            x.Item().Text(label).FontSize(8);
            x.Item().Text(value).FontSize(13).Bold();
            x.Item().Text(note).FontSize(7.5f);
        });

    internal static string Slug(string name)
    {
        var chars = name.Normalize(System.Text.NormalizationForm.FormD).Where(ch => CharUnicodeInfo.GetUnicodeCategory(ch) != UnicodeCategory.NonSpacingMark)
            .Select(ch => char.IsLetterOrDigit(ch) && ch < 128 ? char.ToLowerInvariant(ch) : '-');
        var slug = string.Join('-', new string(chars.ToArray()).Split('-', StringSplitOptions.RemoveEmptyEntries));
        return slug.Length == 0 ? "employee" : slug.Length > 40 ? slug[..40].TrimEnd('-') : slug;
    }

    private static TimeZoneInfo Zone(string id)
    {
        try { return TimeZoneInfo.FindSystemTimeZoneById(string.IsNullOrWhiteSpace(id) ? "Europe/Helsinki" : id); }
        catch (Exception e) when (e is TimeZoneNotFoundException or InvalidTimeZoneException) { return TimeZoneInfo.FindSystemTimeZoneById("Europe/Helsinki"); }
    }

    private static string Money(decimal value) => (value < 0 ? "−" : "") + Math.Abs(value).ToString("C", Culture);
    private static string Hours(decimal value) => Math.Round(value, 2).ToString("0.##", CultureInfo.InvariantCulture) + " h";
    private static string Date(DateTime utc, TimeZoneInfo zone) => TimeZoneInfo.ConvertTimeFromUtc(DateTime.SpecifyKind(utc, DateTimeKind.Utc), zone).ToString("ddd d MMM", CultureInfo.GetCultureInfo("en-GB"));
    private static string Time(DateTime startUtc, DateTime endUtc, TimeZoneInfo zone)
    {
        string T(DateTime utc) => TimeZoneInfo.ConvertTimeFromUtc(DateTime.SpecifyKind(utc, DateTimeKind.Utc), zone).ToString("HH:mm", CultureInfo.InvariantCulture);
        return $"{T(startUtc)}–{T(endUtc)}";
    }

    private static IContainer Cell(IContainer c) => c.Border(0.5f).BorderColor(ReportPdfTheme.Line).Padding(5);
    private static IContainer TotalCell(IContainer c) => c.Background(ReportPdfTheme.Pale).BorderTop(1.5f).BorderColor(ReportPdfTheme.Navy).Padding(5);
    private static void Head(IContainer cell, string text, bool right)
    {
        var box = cell.Element(ReportPdfTheme.Head); (right ? box.AlignRight() : box).Text(text);
    }
    private static void Num(TableDescriptor table, string text, bool total = false, bool bold = false)
    {
        var span = table.Cell().Element(total ? TotalCell : Cell).AlignRight().Text(text);
        if (bold || total) span.SemiBold();
    }
    private static void Total(TableDescriptor table, string text, uint span = 1) => table.Cell().ColumnSpan(span).Element(TotalCell).Text(text).SemiBold();
}
