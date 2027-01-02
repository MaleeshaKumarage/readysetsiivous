using System.Globalization;
using CleaningSuite.Application.Finance;
using CleaningSuite.Infrastructure.QualityCycle;
using QuestPDF.Fluent;
using QuestPDF.Infrastructure;

namespace CleaningSuite.Infrastructure.Finance;

/// <summary>Which part of a month's ledger a statement covers. Empty means the whole month.</summary>
public record FinanceStatementScope(Guid? CompanyId = null, Guid? BranchId = null, Guid? PersonId = null);

/// <summary>
/// Prints the finance ledger as a PDF statement: the whole month, one company, one of its locations, or one person.
/// It renders only figures the ledger already holds, so the statement always matches the screen.
/// </summary>
public static class FinanceStatementPdfRenderer
{
    static FinanceStatementPdfRenderer() => QuestPDF.Settings.License = LicenseType.Community;

    private static readonly CultureInfo Culture = CultureInfo.GetCultureInfo("en-IE");
    private const string LossColor = "#a3261b";
    internal const string Rules = "Completed work orders only. Income is the agreed branch price, as invoicing calculates it. Pay is the scheduled hours "
        + "of each work order (split between the employees who did it) × the pay rate on the employee's profile in force at the time, or the special pay agreed with that employee for the work order or the visit "
        + "(its own hourly rate and/or an extra per visit, not split). "
        + "Amounts are excl. VAT unless marked. Key request fees are not included yet.";

    /// <summary>The file name for a statement, or null when the scope names nothing in this ledger.</summary>
    public static string? FileName(FinanceLedger ledger, FinanceStatementScope scope) => Resolve(ledger, scope) is { } r
        ? $"finance-{ledger.Month}{(r.Slug.Length > 0 ? "-" + r.Slug : "")}.pdf" : null;

    /// <summary>The statement, or null when the scope names a company, location or person this ledger does not have.</summary>
    public static byte[]? Render(FinanceLedger ledger, FinanceStatementScope scope, string timeZoneId, DateTime generatedUtc)
    {
        if (Resolve(ledger, scope) is not { } resolved) return null;
        var zone = Zone(timeZoneId);
        var monthText = DateTime.ParseExact(ledger.Month + "-01", "yyyy-MM-dd", CultureInfo.InvariantCulture).ToString("MMMM yyyy", CultureInfo.GetCultureInfo("en-GB"));
        return Document.Create(container => container.Page(page =>
        {
            ReportPdfTheme.Page(page);
            page.Header().Element(c => ReportPdfTheme.Header(c, resolved.Title, $"Finance statement · {monthText} · {resolved.Kind}"));
            page.Content().PaddingTop(14).Column(col =>
            {
                col.Spacing(12);
                if (resolved.Company is { } company && resolved.Branch is not null) col.Item().Text($"One branch of {company.Name}.");
                Summary(col, ledger, resolved);
                if (resolved.Missing > 0)
                    col.Item().Border(1).BorderColor(LossColor).Padding(8).Text($"Pay rate missing: {resolved.Missing} {(resolved.Missing == 1 ? "work order has" : "work orders have")} no pay rate, "
                        + "so pay and profit are incomplete. Set the rate on the employee's profile.").FontColor(LossColor).SemiBold();
                if (resolved.Person is { } person) PersonBody(col, person, zone);
                else if (resolved.Company is { } c) CompanyBody(col, resolved.Branch is { } b ? [b] : c.Branches, zone);
                else MonthBody(col, ledger);
                col.Item().PaddingTop(6).Text(Rules).FontSize(7.5f);
            });
            page.Footer().Element(c => ReportPdfTheme.Footer(c, generatedUtc));
        })).GeneratePdf();
    }

    private sealed record Resolved(string Title, string Kind, string Slug, LedgerCompany? Company, LedgerBranch? Branch, LedgerPerson? Person, int Missing);

    private static Resolved? Resolve(FinanceLedger ledger, FinanceStatementScope scope)
    {
        if (scope.PersonId is { } personId)
            return ledger.People.FirstOrDefault(p => p.EmployeeId == personId) is { } p ? new(p.Name, "Pay statement", "person-" + Slug(p.Name), null, null, p, p.MissingRates) : null;
        if (scope.CompanyId is not { } companyId) return scope.BranchId is null ? new("Finance ledger", "Whole month", "", null, null, null, ledger.Companies.Sum(c => c.MissingRates)) : null;
        if (ledger.Companies.FirstOrDefault(c => c.CompanyId == companyId) is not { } company) return null;
        if (scope.BranchId is not { } branchId) return new(company.Name, "Customer", Slug(company.Name), company, null, null, company.MissingRates);
        return company.Branches.FirstOrDefault(b => b.BranchId == branchId) is { } branch
            ? new(branch.Name, "Branch", Slug(company.Name) + "-" + Slug(branch.Name), company, branch, null, branch.MissingRates) : null;
    }

    private static string Slug(string name)
    {
        var chars = name.Normalize(System.Text.NormalizationForm.FormD).Where(ch => CharUnicodeInfo.GetUnicodeCategory(ch) != UnicodeCategory.NonSpacingMark)
            .Select(ch => char.IsLetterOrDigit(ch) && ch < 128 ? char.ToLowerInvariant(ch) : '-');
        var slug = string.Join('-', new string(chars.ToArray()).Split('-', StringSplitOptions.RemoveEmptyEntries));
        return slug.Length == 0 ? "statement" : slug.Length > 40 ? slug[..40].TrimEnd('-') : slug;
    }

    private static TimeZoneInfo Zone(string id)
    {
        try { return TimeZoneInfo.FindSystemTimeZoneById(string.IsNullOrWhiteSpace(id) ? "Europe/Helsinki" : id); }
        catch (Exception e) when (e is TimeZoneNotFoundException or InvalidTimeZoneException) { return TimeZoneInfo.FindSystemTimeZoneById("Europe/Helsinki"); }
    }

    internal static string Money(decimal value) => (value < 0 ? "−" : "") + Math.Abs(value).ToString("C", Culture);
    private static string Hours(decimal value) => Math.Round(value, 2).ToString("0.##", CultureInfo.InvariantCulture) + " h";
    private static string Margin(decimal profit, decimal income) => income > 0 ? Math.Round(profit / income * 100, MidpointRounding.AwayFromZero).ToString("0", CultureInfo.InvariantCulture) + "%" : "—";
    private static string Visits(int count) => count == 1 ? "1 completed visit" : $"{count} completed visits";
    private static string Rate(decimal? rate) => rate is { } r ? Money(r) + "/h" : "Not set";
    private static string Date(DateTime utc, TimeZoneInfo zone) => TimeZoneInfo.ConvertTimeFromUtc(DateTime.SpecifyKind(utc, DateTimeKind.Utc), zone).ToString("ddd d MMM", CultureInfo.GetCultureInfo("en-GB"));
    private static string Time(DateTime startUtc, DateTime endUtc, TimeZoneInfo zone)
    {
        string T(DateTime utc) => TimeZoneInfo.ConvertTimeFromUtc(DateTime.SpecifyKind(utc, DateTimeKind.Utc), zone).ToString("HH:mm", CultureInfo.InvariantCulture);
        return $"{T(startUtc)}–{T(endUtc)}";
    }

    private static void Summary(ColumnDescriptor col, FinanceLedger ledger, Resolved r)
    {
        var boxes = new List<(string Label, string Value, string Note, bool Loss)>();
        decimal special;
        if (r.Person is { } p)
        {
            boxes.Add(("Work orders worked", p.Shifts.ToString(CultureInfo.InvariantCulture), Hours(p.Hours) + " scheduled", false));
            boxes.Add(("Pay to employee", Money(p.PayNet), "excl. VAT", false));
            boxes.Add(($"To pay incl. {ledger.PayVatRatePercent:0.##}% VAT", Money(p.ToPay), "VAT " + Money(p.PayVat), false));
            boxes.Add(("Pay rate on profile", Rate(p.CurrentRate), "Paid on scheduled hours", false));
            special = p.SpecialPayNet;
        }
        else
        {
            var branches = r.Branch is { } b ? [b] : r.Company is { } c ? c.Branches : ledger.Companies.SelectMany(x => x.Branches).ToList();
            decimal income = branches.Sum(x => x.IncomeNet), pay = branches.Sum(x => x.PayNet), vat = branches.Sum(x => x.PayVat), profit = income - pay;
            var workers = branches.SelectMany(x => x.Visits).SelectMany(v => v.Workers).ToList();
            var hours = workers.Sum(w => w.PaidHours); special = workers.Sum(w => w.SpecialPayNet);
            boxes.Add(("Income", Money(income), $"excl. VAT · {Visits(branches.Sum(x => x.CompletedVisits))}", false));
            boxes.Add(("Pay to employees", Money(pay), Hours(hours) + " scheduled · excl. VAT", false));
            boxes.Add(($"To pay incl. {ledger.PayVatRatePercent:0.##}% VAT", Money(pay + vat), "VAT " + Money(vat), false));
            boxes.Add((profit < 0 ? "Loss" : "Profit", Money(profit), Margin(profit, income) + " margin · income − pay", profit < 0));
        }
        col.Item().Row(row =>
        {
            row.Spacing(8);
            foreach (var box in boxes)
                row.RelativeItem().Background(ReportPdfTheme.Pale).Border(0.5f).BorderColor(ReportPdfTheme.Line).Padding(8).Column(x =>
                {
                    x.Item().Text(box.Label).FontSize(8);
                    var value = x.Item().Text(box.Value).FontSize(13).Bold();
                    if (box.Loss) value.FontColor(LossColor);
                    x.Item().Text(box.Note).FontSize(7.5f);
                });
        });
        if (special != 0)
            col.Item().Text($"Pay includes {Money(special)} special pay agreed with {(r.Person is null ? "employees" : "this employee")} over the profile rate. Each work order with special pay shows how it was worked out.").FontSize(8);
    }

    private static void MonthBody(ColumnDescriptor col, FinanceLedger ledger)
    {
        if (ledger.Companies.Count == 0 && ledger.People.Count == 0) { col.Item().Text("No completed work in this month."); return; }
        foreach (var warning in ledger.Warnings.Where(w => w.Kind != FinanceLedgerService.WarningMissingRate))
            col.Item().Background(ReportPdfTheme.Pale).Padding(6).Text(warning.Message);

        col.Item().Element(c => ReportPdfTheme.Band(c, "Profit and loss by customer and branch"));
        col.Item().Table(table =>
        {
            table.ColumnsDefinition(x => { x.RelativeColumn(4); x.RelativeColumn(1); x.RelativeColumn(1.6f); x.RelativeColumn(1.6f); x.RelativeColumn(1.6f); x.RelativeColumn(1.1f); });
            table.Header(h => { foreach (var t in new[] { "Customer / branch", "Visits", "Income", "Pay", "Profit", "Margin" }) Head(h.Cell(), t, t != "Customer / branch"); });
            foreach (var c in ledger.Companies)
            {
                ProfitRow(table, c.Name, c.Branches.Sum(b => b.CompletedVisits), c.IncomeNet, c.PayNet, c.ProfitNet, bold: true);
                foreach (var b in c.Branches) ProfitRow(table, "   " + b.Name, b.CompletedVisits, b.IncomeNet, b.PayNet, b.ProfitNet, bold: false);
            }
            ProfitRow(table, "All customers", ledger.Companies.Sum(c => c.Branches.Sum(b => b.CompletedVisits)), ledger.IncomeNet, ledger.PayNet, ledger.ProfitNet, bold: true, total: true);
        });

        col.Item().Element(c => ReportPdfTheme.Band(c, "Pay by person"));
        col.Item().Table(table =>
        {
            table.ColumnsDefinition(x => { x.RelativeColumn(3.4f); x.RelativeColumn(1); x.RelativeColumn(1.1f); x.RelativeColumn(1.5f); x.RelativeColumn(1.5f); x.RelativeColumn(1.4f); x.RelativeColumn(1.5f); });
            table.Header(h => { foreach (var t in new[] { "Person", "Shifts", "Hours", "Rate", "Net pay", "VAT", "To pay" }) Head(h.Cell(), t, t != "Person"); });
            foreach (var p in ledger.People)
            {
                var noRate = p.Shifts > 0 && p.MissingRates == p.Shifts;
                table.Cell().Element(Cell).Column(x => { x.Item().Text(p.Name).SemiBold(); x.Item().Text(string.Join(", ", p.Lines.Select(l => l.BranchName).Distinct())).FontSize(7.5f); });
                Num(table, p.Shifts.ToString(CultureInfo.InvariantCulture)); Num(table, Hours(p.Hours)); Num(table, Rate(p.CurrentRate), p.CurrentRate is null);
                Num(table, noRate ? "No rate" : Money(p.PayNet), noRate); Num(table, noRate ? "—" : Money(p.PayVat)); Num(table, noRate ? "No rate" : Money(p.ToPay), noRate, bold: true);
            }
            Total(table, "All people"); Num(table, ledger.People.Sum(p => p.Shifts).ToString(CultureInfo.InvariantCulture), total: true);
            Num(table, Hours(ledger.People.Sum(p => p.Hours)), total: true); Num(table, "", total: true);
            Num(table, Money(ledger.PayNet), total: true); Num(table, Money(ledger.PayVat), total: true); Num(table, Money(ledger.ToPay), total: true, bold: true);
        });
    }

    private static void CompanyBody(ColumnDescriptor col, IReadOnlyList<LedgerBranch> branches, TimeZoneInfo zone)
    {
        foreach (var b in branches)
        {
            col.Item().Element(c => ReportPdfTheme.Band(c, $"{b.Name} · income {Money(b.IncomeNet)} · pay {Money(b.PayNet)} · {(b.ProfitNet < 0 ? "loss" : "profit")} {Money(b.ProfitNet)}"));
            var people = b.Visits.SelectMany(v => v.Workers).Select(w => w.Name).Distinct().ToList();
            var notes = new List<string>();
            var lines = string.Join(" · ", b.IncomeLines.Select(l => l.Description).Where(d => !string.IsNullOrWhiteSpace(d)));
            notes.Add(lines.Length > 0 ? lines : "No income line");
            if (b.OpenVisits > 0) notes.Add($"{b.OpenVisits} still scheduled or not completed");
            if (people.Count > 0) notes.Add("Cleaned by " + string.Join(", ", people));
            col.Item().Text(string.Join(" · ", notes)).FontSize(8);

            var done = b.Visits.Where(v => v.Completed || v.Workers.Count > 0).ToList();
            col.Item().Table(table =>
            {
                table.ColumnsDefinition(x => { x.RelativeColumn(1.4f); x.RelativeColumn(1.4f); x.RelativeColumn(0.9f); x.RelativeColumn(3); x.RelativeColumn(1.5f); x.RelativeColumn(1.4f); x.RelativeColumn(1.4f); });
                table.Header(h => { foreach (var t in new[] { "Date", "Scheduled", "Hours", "Cleaner", "Income", "Pay", "Profit" }) Head(h.Cell(), t, t is "Hours" or "Income" or "Pay" or "Profit"); });
                if (done.Count == 0) table.Cell().ColumnSpan(7).Element(Cell).Text("No completed work orders this month.");
                foreach (var v in done)
                {
                    var pay = v.Workers.Sum(w => w.PayNet ?? 0); var missing = v.Workers.Any(w => w.PayNet is null);
                    table.Cell().Element(Cell).Text(Date(v.StartUtc, zone)).SemiBold();
                    table.Cell().Element(Cell).Text(Time(v.StartUtc, v.EndUtc, zone));
                    Num(table, Hours(v.ScheduledHours));
                    table.Cell().Element(Cell).Text(v.Workers.Count == 0 ? "No checklist submitted"
                        : string.Join(", ", v.Workers.Select(w => (v.Workers.Count > 1 ? $"{w.Name} ({Hours(w.PaidHours)})" : w.Name) + (w.SpecialPay is null ? "" : " *"))));
                    Num(table, v.InMonthlyFee ? "In monthly fee" : v.IncomeNet is { } income ? Money(income) : "—");
                    Num(table, missing ? "No rate" : Money(pay), missing);
                    var profit = v.IncomeNet is { } i && !v.InMonthlyFee ? i - pay : (decimal?)null;
                    Num(table, profit is { } p ? Money(p) : "—", profit < 0);
                    foreach (var w in v.Workers.Where(w => w.SpecialPay is not null))
                        SpecialRow(table, 7, $"* {w.Name}: " + Special(w.SpecialPay!, w.PaidHours, w.Rate, w.ExtraNet, w.SpecialPayReason));
                }
                Total(table, $"{b.Name} total", 2); Num(table, Hours(done.Sum(v => v.ScheduledHours)), total: true);
                Total(table, $"{b.CompletedVisits} completed"); Num(table, Money(b.IncomeNet), total: true); Num(table, Money(b.PayNet), total: true);
                Num(table, Money(b.ProfitNet), b.ProfitNet < 0, total: true, bold: true);
            });
        }

        // What each cleaner earned in this company or location, so the statement links pay back to people.
        var cleaners = branches.SelectMany(b => b.Visits).SelectMany(v => v.Workers).GroupBy(w => w.EmployeeId)
            .Select(g => (Name: g.First().Name, Shifts: g.Count(), Hours: g.Sum(w => w.PaidHours), Net: g.Sum(w => w.PayNet ?? 0), Vat: g.Sum(w => w.PayVat ?? 0), Missing: g.Any(w => w.PayNet is null)))
            .OrderBy(x => x.Name, StringComparer.CurrentCulture).ToList();
        if (cleaners.Count == 0) return;
        col.Item().Element(c => ReportPdfTheme.Band(c, "Employees' pay for this work"));
        col.Item().Table(table =>
        {
            table.ColumnsDefinition(x => { x.RelativeColumn(3.4f); x.RelativeColumn(1); x.RelativeColumn(1.1f); x.RelativeColumn(1.5f); x.RelativeColumn(1.4f); x.RelativeColumn(1.5f); });
            table.Header(h => { foreach (var t in new[] { "Person", "Shifts", "Hours", "Net pay", "VAT", "To pay" }) Head(h.Cell(), t, t != "Person"); });
            foreach (var p in cleaners)
            {
                table.Cell().Element(Cell).Text(p.Name + (p.Missing ? " (rate missing)" : "")).SemiBold();
                Num(table, p.Shifts.ToString(CultureInfo.InvariantCulture)); Num(table, Hours(p.Hours));
                Num(table, Money(p.Net)); Num(table, Money(p.Vat)); Num(table, Money(p.Net + p.Vat), bold: true);
            }
        });
    }

    private static void PersonBody(ColumnDescriptor col, LedgerPerson person, TimeZoneInfo zone)
    {
        col.Item().Element(c => ReportPdfTheme.Band(c, "Where " + person.Name.Split(' ')[0] + " worked"));
        col.Item().Table(table =>
        {
            table.ColumnsDefinition(x => { x.RelativeColumn(4); x.RelativeColumn(1); x.RelativeColumn(1.1f); x.RelativeColumn(1.6f); });
            table.Header(h => { foreach (var t in new[] { "Customer › branch", "Shifts", "Hours", "Net pay" }) Head(h.Cell(), t, t != "Customer › branch"); });
            foreach (var g in person.Lines.GroupBy(l => l.BranchId))
            {
                var first = g.First(); var missing = g.Any(l => l.PayNet is null);
                table.Cell().Element(Cell).Text($"{first.CompanyName} › {first.BranchName}");
                Num(table, g.Count().ToString(CultureInfo.InvariantCulture)); Num(table, Hours(g.Sum(l => l.PaidHours)));
                Num(table, missing ? "Not set" : Money(g.Sum(l => l.PayNet ?? 0)), missing);
            }
        });
        col.Item().Element(c => ReportPdfTheme.Band(c, "Shifts"));
        col.Item().Table(table =>
        {
            table.ColumnsDefinition(x => { x.RelativeColumn(1.3f); x.RelativeColumn(3); x.RelativeColumn(1.3f); x.RelativeColumn(0.9f); x.RelativeColumn(1.3f); x.RelativeColumn(1.3f); x.RelativeColumn(1.2f); x.RelativeColumn(1.3f); });
            table.Header(h => { foreach (var t in new[] { "Date", "Customer › branch", "Scheduled", "Paid hours", "Rate", "Net", "VAT", "To pay" }) Head(h.Cell(), t, t is not ("Date" or "Customer › branch" or "Scheduled")); });
            foreach (var l in person.Lines)
            {
                table.Cell().Element(Cell).Text(Date(l.StartUtc, zone)).SemiBold();
                table.Cell().Element(Cell).Text($"{l.CompanyName} › {l.BranchName}");
                table.Cell().Element(Cell).Text(Time(l.StartUtc, l.EndUtc, zone));
                Num(table, Hours(l.PaidHours)); Num(table, Rate(l.Rate), l.Rate is null);
                Num(table, l.PayNet is { } net ? Money(net) : "No rate", l.PayNet is null); Num(table, l.PayVat is { } vat ? Money(vat) : "—");
                Num(table, l.PayNet is { } n && l.PayVat is { } v ? Money(n + v) : "—", bold: true);
                if (l.SpecialPay is not null) SpecialRow(table, 8, Special(l.SpecialPay, l.PaidHours, l.Rate, l.ExtraNet, l.SpecialPayReason));
            }
            Total(table, $"{person.Shifts} shifts", 3); Num(table, Hours(person.Hours), total: true); Num(table, "", total: true);
            Num(table, Money(person.PayNet), total: true); Num(table, Money(person.PayVat), total: true); Num(table, Money(person.ToPay), total: true, bold: true);
        });
        KeyJobsPdfTable.Add(col, person, zone);
    }

    /// <summary>How special pay worked out for one cleaner on one visit: the hours at the agreed rate, the extra (not split) and why.</summary>
    internal static string Special(string scope, decimal hours, decimal? rate, decimal extra, string? reason) =>
        $"Special pay, {(scope == "Visit" ? "this visit" : "work order")}: {Hours(hours)} × {Rate(rate)}{(extra != 0 ? $" + {Money(extra)} extra" : "")}"
        + (string.IsNullOrWhiteSpace(reason) ? "" : $" · {reason.Trim()}");

    private static void SpecialRow(TableDescriptor table, uint span, string text) =>
        table.Cell().ColumnSpan(span).BorderBottom(0.5f).BorderColor(ReportPdfTheme.Line).PaddingHorizontal(5).PaddingVertical(3).Text(text).FontSize(7.5f).Italic();

    private static IContainer Cell(IContainer c) => c.Border(0.5f).BorderColor(ReportPdfTheme.Line).Padding(5);
    private static IContainer TotalCell(IContainer c) => c.Background(ReportPdfTheme.Pale).BorderTop(1.5f).BorderColor(ReportPdfTheme.Navy).Padding(5);
    private static void Head(IContainer cell, string text, bool right)
    {
        var box = cell.Element(ReportPdfTheme.Head); (right ? box.AlignRight() : box).Text(text);
    }
    private static void Num(TableDescriptor table, string text, bool loss = false, bool total = false, bool bold = false)
    {
        var span = table.Cell().Element(total ? TotalCell : Cell).AlignRight().Text(text);
        if (bold || total) span.SemiBold();
        if (loss) span.FontColor(LossColor);
    }
    private static void Total(TableDescriptor table, string text, uint span = 1) => table.Cell().ColumnSpan(span).Element(TotalCell).Text(text).SemiBold();
    private static void ProfitRow(TableDescriptor table, string name, int visits, decimal income, decimal pay, decimal profit, bool bold, bool total = false)
    {
        var label = table.Cell().Element(total ? TotalCell : Cell).Text(name);
        if (bold) label.SemiBold();
        Num(table, visits.ToString(CultureInfo.InvariantCulture), total: total); Num(table, Money(income), total: total); Num(table, Money(pay), total: total);
        Num(table, Money(profit), profit < 0, total: total, bold: true); Num(table, Margin(profit, income), total: total);
    }
}
