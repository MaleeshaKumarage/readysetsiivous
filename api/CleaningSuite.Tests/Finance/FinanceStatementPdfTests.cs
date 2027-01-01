using CleaningSuite.Application.Finance;
using CleaningSuite.Infrastructure.Finance;
using UglyToad.PdfPig;

namespace CleaningSuite.Tests.Finance;

// The PDF statements print the same ledger the pages show: the whole month, one company, one location, or one person.
public class FinanceStatementPdfTests
{
    private static readonly DateTime Generated = new(2026, 11, 2, 9, 30, 0, DateTimeKind.Utc);

    private static async Task<(FinanceLedgerServiceTests.Fixture F, FinanceLedger Ledger)> Ledger(Action<FinanceLedgerServiceTests.Fixture>? arrange = null)
    {
        var f = new FinanceLedgerServiceTests.Fixture();
        arrange?.Invoke(f);
        if (f.Forms.Count == 0) { f.Done(2, f.Aino); f.Done(9, f.Aino); f.Done(30, f.Aino); f.Done(30, f.Mika); }
        return (f, await f.Service.MonthAsync(2026, 10, default));
    }

    private static string Text(FinanceLedger ledger, FinanceStatementScope scope, string zone = "Europe/Helsinki")
    {
        var bytes = FinanceStatementPdfRenderer.Render(ledger, scope, zone, Generated);
        Assert.NotNull(bytes);
        Save(FinanceStatementPdfRenderer.FileName(ledger, scope)!, bytes);
        using var pdf = PdfDocument.Open(bytes);
        return string.Join(" ", pdf.GetPages().SelectMany(p => p.GetWords()).Select(w => w.Text));
    }

    [Fact]
    public async Task Month_statement_has_profit_by_company_and_location_and_pay_by_person()
    {
        var (_, ledger) = await Ledger();

        var text = Text(ledger, new());

        Assert.Contains("Finance ledger", text); Assert.Contains("October 2026 · Whole month", text);
        Assert.Contains("Profit and loss by customer and branch", text); Assert.Contains("Company A Oy", text); Assert.Contains("Location A1", text);
        // Three visits at €80; Aino 2 + 2 + 1 h and Mika 1 h of the shared visit.
        Assert.Contains("€240.00", text); Assert.Contains("€97.50", text); Assert.Contains("€142.50", text); Assert.Contains("59%", text);
        Assert.Contains("Pay by person", text); Assert.Contains("Aino Korhonen", text); Assert.Contains("Mika Laine", text);
        Assert.Contains("€16.50/h", text); Assert.Contains("€82.50", text); Assert.Contains("€103.13", text);
        Assert.Contains("All customers", text); Assert.Contains("All people", text); Assert.Contains("€121.88", text);
        Assert.Contains("Key request fees are not included yet.", text);
        Assert.Equal("finance-2026-10.pdf", FinanceStatementPdfRenderer.FileName(ledger, new()));
    }

    [Fact]
    public async Task Company_statement_lists_each_shift_in_local_time_and_the_cleaners_pay()
    {
        var (f, ledger) = await Ledger();

        var text = Text(ledger, new(f.Company.Id));

        Assert.Contains("October 2026 · Customer", text);
        // 13:00 UTC on 2 Oct and 14:00 UTC on 30 Oct are both 16:00 in Helsinki, either side of the change to winter time.
        Assert.Contains("Fri 2 Oct", text); Assert.Contains("Fri 30 Oct", text); Assert.Contains("16:00–18:00", text);
        Assert.Contains("Aino Korhonen (1 h), Mika Laine", text); // the shared visit splits its 2 h
        Assert.Contains("Location A1 total", text); Assert.Contains("3 completed", text);
        Assert.Contains("Employees' pay for this work", text);
        Assert.DoesNotContain("Pay by person", text);
        Assert.Equal("finance-2026-10-company-a-oy.pdf", FinanceStatementPdfRenderer.FileName(ledger, new(f.Company.Id)));
    }

    [Fact]
    public async Task Location_statement_names_its_company()
    {
        var (f, ledger) = await Ledger();

        var text = Text(ledger, new(f.Company.Id, f.Branch.Id));

        Assert.Contains("October 2026 · Branch", text); Assert.Contains("One branch of Company A Oy.", text); Assert.Contains("Location A1 total", text);
        Assert.Equal("finance-2026-10-company-a-oy-location-a1.pdf", FinanceStatementPdfRenderer.FileName(ledger, new(f.Company.Id, f.Branch.Id)));
    }

    [Fact]
    public async Task Person_statement_is_a_pay_statement_with_rate_vat_and_to_pay_per_shift()
    {
        var (f, ledger) = await Ledger(x => { x.Done(2, x.Lea); x.Done(9, x.Lea); });

        var text = Text(ledger, new(PersonId: f.Lea.Id));

        Assert.Contains("Lea Mäki", text); Assert.Contains("October 2026 · Pay statement", text);
        Assert.Contains("Where Lea worked", text); Assert.Contains("Company A Oy › Location A1", text);
        Assert.Contains("2 shifts", text); Assert.Contains("€16.50/h", text); Assert.Contains("€33.00", text); Assert.Contains("€8.25", text); Assert.Contains("€41.25", text);
        Assert.Contains("€82.50", text);
        Assert.DoesNotContain("Aino", text); Assert.DoesNotContain("Profit and loss", text);
        Assert.Equal("finance-2026-10-person-lea-maki.pdf", FinanceStatementPdfRenderer.FileName(ledger, new(PersonId: f.Lea.Id)));
    }

    [Fact]
    public async Task Special_pay_is_broken_down_per_shift_with_its_reason_and_counted_in_the_totals()
    {
        var (f, ledger) = await Ledger(x =>
        {
            x.WorkOrderPay(x.Aino, new(2026, 10, 1), 18m, 10m); x.VisitPay(x.Aino, 9, null, 25m);
            x.Done(2, x.Aino); x.Done(9, x.Aino); x.Done(16, x.Mika);
        });

        var person = Text(ledger, new(PersonId: f.Aino.Id));
        var company = Text(ledger, new(f.Company.Id));
        var month = Text(ledger, new());

        // 2 Oct: 2 h × €18 + €10 = €46 (€13 over the profile rate); 9 Oct: 2 h × €16.50 + €25 = €58 (€25 over).
        Assert.Contains("Special pay, work order: 2 h × €18.00/h + €10.00 extra · Far location", person);
        Assert.Contains("Special pay, this visit: 2 h × €16.50/h + €25.00 extra · Covered at short notice", person);
        Assert.Contains("€46.00", person); Assert.Contains("€58.00", person); Assert.Contains("€104.00", person);
        Assert.Contains("Pay includes €38.00 special pay agreed with this employee over the profile rate.", person);
        Assert.Contains("Aino Korhonen *", company);
        Assert.Contains("* Aino Korhonen: Special pay, work order: 2 h × €18.00/h + €10.00 extra · Far location", company);
        Assert.DoesNotContain("Mika Laine *", company); // Mika is paid the profile rate
        Assert.Contains("Pay includes €38.00 special pay agreed with employees", month); Assert.Contains("or the special pay agreed with that employee", month);
    }

    [Fact]
    public async Task Without_special_pay_no_special_pay_note_is_printed()
    {
        var (f, ledger) = await Ledger();

        foreach (var text in new[] { Text(ledger, new(f.Company.Id)), Text(ledger, new(PersonId: f.Aino.Id)), Text(ledger, new()) })
        {
            Assert.DoesNotContain("Pay includes", text); Assert.DoesNotContain("Special pay,", text); Assert.DoesNotContain(" *", text);
        }
    }

    [Fact]
    public async Task A_missing_pay_rate_is_flagged_and_never_printed_as_zero()
    {
        var (f, ledger) = await Ledger(x => { x.Lea.PayRate = null; x.Done(2, x.Lea); x.Done(9, x.Aino); });

        var month = Text(ledger, new());
        var person = Text(ledger, new(PersonId: f.Lea.Id));

        Assert.Contains("Pay rate missing: 1 work order has no pay rate", month); Assert.Contains("Not set", month); Assert.Contains("No rate", month);
        Assert.Contains("Pay rate missing", person); Assert.DoesNotContain("€0.00/h", person);
    }

    [Fact]
    public async Task A_location_that_costs_more_than_it_earns_shows_a_loss()
    {
        var (f, ledger) = await Ledger(x => { x.Pricing.Plans = [new("PerOccurrence", 20, 25.5m, new(2026, 10, 1))]; x.Done(2, x.Aino); });

        var text = Text(ledger, new(f.Company.Id));

        Assert.Contains("Loss", text); Assert.Contains("−€13.00", text);
    }

    [Fact]
    public async Task A_scope_the_ledger_does_not_have_renders_nothing()
    {
        var (f, ledger) = await Ledger();

        Assert.Null(FinanceStatementPdfRenderer.Render(ledger, new(Guid.NewGuid()), "Europe/Helsinki", Generated));
        Assert.Null(FinanceStatementPdfRenderer.Render(ledger, new(f.Company.Id, Guid.NewGuid()), "Europe/Helsinki", Generated));
        Assert.Null(FinanceStatementPdfRenderer.Render(ledger, new(PersonId: Guid.NewGuid()), "Europe/Helsinki", Generated));
        Assert.Null(FinanceStatementPdfRenderer.Render(ledger, new(BranchId: f.Branch.Id), "Europe/Helsinki", Generated));
        Assert.Null(FinanceStatementPdfRenderer.FileName(ledger, new(Guid.NewGuid())));
    }

    [Fact]
    public async Task A_month_without_work_and_an_unknown_time_zone_still_render()
    {
        var (_, ledger) = await Ledger();
        Assert.Contains("Fri 2 Oct", Text(ledger, new(ledger.Companies[0].CompanyId), zone: "Not/AZone"));
        Assert.Contains("No completed work in this month.", Text(new FinanceLedger("2026-10", 25, 0, 0, 0, 0, 0, [], [], []), new()));
    }

    private static void Save(string name, byte[] bytes)
    {
        var dir = Environment.GetEnvironmentVariable("FINANCE_PDF_QA_OUTPUT"); if (string.IsNullOrWhiteSpace(dir)) return;
        Directory.CreateDirectory(dir); File.WriteAllBytes(Path.Combine(dir, name), bytes);
    }

    [Fact]
    public async Task Person_statement_lists_key_handling_with_key_numbers_and_the_month_shows_no_missing_rate_for_it()
    {
        var (f, ledger) = await Ledger(x => { x.Done(2, x.Aino); x.KeyJob(5, x.Aino, "Pickup", ("4721-1", true), ("F-208", false)); x.KeyJob(20, x.Mika, "Handover"); });

        var text = Text(ledger, new(PersonId: f.Aino.Id));
        Assert.Contains("Key handling", text); Assert.Contains("Mon 5 Oct", text); Assert.Contains("12:00–12:20", text);
        Assert.Contains("Key pickup", text); Assert.Contains("4721-1; not received: F-208", text); Assert.Contains("carries no pay", text);
        // Only key work: a statement without amounts, and no "No rate" in the month.
        Assert.Contains("Not recorded", Text(ledger, new(PersonId: f.Mika.Id)));
        Assert.DoesNotContain("No rate", Text(ledger, new()));
    }
}
