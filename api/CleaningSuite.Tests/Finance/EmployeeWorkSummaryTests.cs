using CleaningSuite.Application.Common;
using CleaningSuite.Application.Employees;
using CleaningSuite.Application.Tenants;
using CleaningSuite.Domain.Employees;
using CleaningSuite.Infrastructure.Finance;
using Microsoft.Extensions.Logging.Abstractions;
using Moq;
using UglyToad.PdfPig;

namespace CleaningSuite.Tests.Finance;

// The employee's own copy of their month: where they worked, when, the hours and the pay with VAT. Never the customer's name.
public class EmployeeWorkSummaryTests
{
    private sealed class Clock : TimeProvider { public override DateTimeOffset GetUtcNow() => new(2026, 11, 2, 9, 30, 0, TimeSpan.Zero); }

    private sealed record Setup(FinanceLedgerServiceTests.Fixture F, EmployeeWorkSummaryService Service, Mock<IEmailSender> Email);

    private static Setup Make(Action<FinanceLedgerServiceTests.Fixture>? arrange = null, Mock<IEmailSender>? email = null)
    {
        var f = new FinanceLedgerServiceTests.Fixture();
        f.Profile.CompanyName = "ReadySet Siivous Oy";
        f.Branch.Name = "Niemenkatu 7 A 28, 15500 Lahti";
        f.Aino.Email = "aino@example.test";
        arrange?.Invoke(f);
        if (f.Forms.Count == 0) { f.Done(2, f.Aino); f.Done(9, f.Aino); f.Done(30, f.Aino); f.Done(30, f.Mika); }
        var employees = new Mock<IEmployeeRepository>();
        employees.Setup(x => x.GetByIdAsync(It.IsAny<Guid>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync((Guid id, CancellationToken _) => new[] { f.Aino, f.Mika, f.Sara, f.Lea }.FirstOrDefault(e => e.Id == id));
        var profiles = new Mock<ITenantProfileRepository>(); profiles.Setup(x => x.GetAsync("test", It.IsAny<CancellationToken>())).ReturnsAsync(f.Profile);
        var tenant = new Mock<ITenantContext>(); tenant.SetupGet(x => x.TenantId).Returns("test");
        email ??= new Mock<IEmailSender>();
        return new(f, new EmployeeWorkSummaryService(f.Service, employees.Object, profiles.Object, tenant.Object, email.Object, new Clock(),
            NullLogger<EmployeeWorkSummaryService>.Instance), email);
    }

    private static string Text(byte[] bytes)
    {
        using var pdf = PdfDocument.Open(bytes);
        return string.Join(" ", pdf.GetPages().SelectMany(p => p.GetWords()).Select(w => w.Text));
    }

    [Fact]
    public async Task Summary_lists_address_date_time_hours_and_pay_with_vat_without_the_customer_name()
    {
        var s = Make();

        var file = await s.Service.RenderAsync(2026, 10, s.F.Aino.Id, default);

        Assert.NotNull(file);
        Assert.Equal("work-summary-2026-10-aino-korhonen.pdf", file!.FileName);
        var text = Text(file.Content);
        Assert.Contains("Aino Korhonen", text); Assert.Contains("Work summary · October 2026 · from ReadySet Siivous Oy", text);
        Assert.Contains("Niemenkatu 7 A 28, 15500 Lahti", text);
        // 13:00 UTC on 2 Oct and 14:00 UTC on 30 Oct are both 16:00 in Helsinki.
        Assert.Contains("Fri 2 Oct", text); Assert.Contains("Fri 30 Oct", text); Assert.Contains("16:00–", text); Assert.Contains("18:00", text); // the narrow column wraps after the dash
        // 2 + 2 + 1 h (the 30 Oct visit is shared with Mika) at €16.50 = €82.50, VAT 25% €20.63, to pay €103.13.
        Assert.Contains("2 h × €16.50", text); Assert.Contains("1 h × €16.50", text);
        Assert.Contains("€82.50", text); Assert.Contains("€20.63", text); Assert.Contains("€103.13", text); Assert.Contains("VAT 25%", text);
        Assert.Contains("3 shifts", text); Assert.Contains("5 h", text);
        Assert.DoesNotContain("Company A Oy", text);
        Assert.DoesNotContain("Mika", text); Assert.DoesNotContain("Income", text); Assert.DoesNotContain("Profit", text);
    }

    [Fact]
    public async Task A_person_without_work_in_the_month_has_no_summary()
    {
        var s = Make();

        Assert.Null(await s.Service.RenderAsync(2026, 10, s.F.Sara.Id, default));
        Assert.Null(await s.Service.RenderAsync(2026, 10, Guid.NewGuid(), default));
        Assert.Null(await s.Service.SendAsync(2026, 10, Guid.NewGuid(), default));
    }

    [Fact]
    public async Task Send_emails_the_pdf_to_the_address_on_the_employee_profile()
    {
        var s = Make();
        string? to = null, subject = null, html = null; IReadOnlyList<EmailAttachment>? files = null;
        s.Email.Setup(x => x.SendAsync(It.IsAny<string>(), It.IsAny<string>(), It.IsAny<string>(), It.IsAny<IReadOnlyList<EmailAttachment>>(), It.IsAny<CancellationToken>()))
            .Callback((string t, string sub, string h, IReadOnlyList<EmailAttachment> a, CancellationToken _) => { to = t; subject = sub; html = h; files = a; })
            .Returns(Task.CompletedTask);

        var sent = await s.Service.SendAsync(2026, 10, s.F.Aino.Id, default);

        Assert.Equal(new EmployeeWorkSummarySent("aino@example.test", "work-summary-2026-10-aino-korhonen.pdf"), sent);
        Assert.Equal("aino@example.test", to); Assert.Equal("Your work summary for October 2026", subject);
        Assert.Contains("Hello Aino", html); Assert.DoesNotContain("Company A Oy", html);
        var file = Assert.Single(files!);
        Assert.Equal("work-summary-2026-10-aino-korhonen.pdf", file.FileName);
        Assert.Contains("Niemenkatu 7 A 28", Text(file.Content));
    }

    [Theory]
    [InlineData("")] [InlineData("not-an-email")]
    public async Task Send_refuses_an_employee_without_a_valid_email_and_sends_nothing(string address)
    {
        var s = Make(f => f.Aino.Email = address);

        var error = await Assert.ThrowsAsync<EmployeeWorkSummaryEmailException>(() => s.Service.SendAsync(2026, 10, s.F.Aino.Id, default));

        Assert.Equal("Aino Korhonen has no valid email on their profile. Add one, then send again.", error.Message);
        s.Email.Verify(x => x.SendAsync(It.IsAny<string>(), It.IsAny<string>(), It.IsAny<string>(), It.IsAny<IReadOnlyList<EmailAttachment>>(), It.IsAny<CancellationToken>()), Times.Never);
    }

    [Fact]
    public async Task A_failed_send_says_so_without_provider_details()
    {
        var s = Make();
        s.Email.Setup(x => x.SendAsync(It.IsAny<string>(), It.IsAny<string>(), It.IsAny<string>(), It.IsAny<IReadOnlyList<EmailAttachment>>(), It.IsAny<CancellationToken>()))
            .ThrowsAsync(new InvalidOperationException("PRIVATE PROVIDER DETAIL"));

        var error = await Assert.ThrowsAsync<EmployeeWorkSummaryEmailException>(() => s.Service.SendAsync(2026, 10, s.F.Aino.Id, default));

        Assert.Equal("The email could not be sent. Check the email settings and try again.", error.Message);
    }

    [Fact]
    public async Task Reimbursements_owed_to_the_employee_are_in_to_pay_and_named()
    {
        var s = Make(f => { f.Expense(new(2026, 10, 14), 12.55m, 2.55m, 10m, paidBy: CleaningSuite.Domain.Expenses.ExpensePaidBy.Employee, who: f.Aino); });

        var text = Text((await s.Service.RenderAsync(2026, 10, s.F.Aino.Id, default))!.Content);

        Assert.Contains("Reimbursements: company expenses you paid this month", text); Assert.Contains("€12.55", text);
        Assert.Contains("€115.68", text); // €103.13 + €12.55
    }

    [Fact]
    public async Task Summary_lists_key_handling_and_leaves_it_out_when_there_is_none()
    {
        var s = Make(f => { f.Done(2, f.Aino); f.KeyJob(5, f.Aino, "Handover", ("4721-1", true)); });
        var text = Text((await s.Service.RenderAsync(2026, 10, s.F.Aino.Id, default))!.Content);
        Assert.Contains("Key handling", text); Assert.Contains("Key handover", text); Assert.Contains("4721-1", text);
        Assert.DoesNotContain("Company A Oy", text);
        var without = Make();
        Assert.DoesNotContain("Key handling", Text((await without.Service.RenderAsync(2026, 10, without.F.Aino.Id, default))!.Content));
    }
}
