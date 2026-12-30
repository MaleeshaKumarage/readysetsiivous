using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using CleaningSuite.Api;
using CleaningSuite.Application.Employees;
using CleaningSuite.Application.Expenses;
using CleaningSuite.Domain.Expenses;
using CleaningSuite.Application.Finance;
using CleaningSuite.Application.Shifts;
using CleaningSuite.Application.Tenants;
using CleaningSuite.Domain.Tenants;
using CleaningSuite.Tests.QualityCycle;
using Microsoft.AspNetCore.Authentication;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.AspNetCore.TestHost;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.DependencyInjection.Extensions;
using Moq;

namespace CleaningSuite.Tests.Finance;

public class FinanceLedgerAuthorizationTests
{
    [Theory]
    [InlineData("", 401)] [InlineData("employee", 403)] [InlineData("manager", 403)] [InlineData("partner", 403)] [InlineData("admin", 200)]
    public async Task Ledger_with_pay_rates_is_admin_only(string role, int expected)
    {
        var f = new FinanceLedgerServiceTests.Fixture();
        f.Done(2, f.Aino);
        using var factory = Factory(f);
        using var client = factory.CreateClient(); if (role.Length > 0) client.DefaultRequestHeaders.Add("X-Test-Role", role);

        var response = await client.GetAsync("/api/v1/admin/finance/ledger?month=2026-10");

        Assert.Equal((HttpStatusCode)expected, response.StatusCode);
        if (role != "admin") { Assert.DoesNotContain("16.5", await response.Content.ReadAsStringAsync()); return; }
        var body = await response.Content.ReadFromJsonAsync<JsonElement>();
        Assert.Equal("2026-10", body.GetProperty("month").GetString());
        Assert.Equal(33m, body.GetProperty("payNet").GetDecimal());
        Assert.Equal(16.5m, body.GetProperty("people")[0].GetProperty("lines")[0].GetProperty("rate").GetDecimal());
    }

    // The employee work summary carries pay rates and can email them, so both routes are for the admin.
    [Theory]
    [InlineData("", 401)] [InlineData("employee", 403)] [InlineData("manager", 403)] [InlineData("partner", 403)] [InlineData("admin", 200)]
    public async Task Employee_work_summary_download_and_send_are_admin_only(string role, int expected)
    {
        var f = new FinanceLedgerServiceTests.Fixture();
        f.Done(2, f.Aino); f.Aino.Email = "aino@example.test";
        var email = new Mock<CleaningSuite.Application.Common.IEmailSender>();
        using var factory = Factory(f, services => {
            var employees = new Mock<IEmployeeRepository>();
            employees.Setup(x => x.GetByIdAsync(f.Aino.Id, It.IsAny<CancellationToken>())).ReturnsAsync(f.Aino);
            services.RemoveAll<IEmployeeRepository>(); services.AddSingleton(employees.Object);
            services.RemoveAll<CleaningSuite.Application.Common.IEmailSender>(); services.AddSingleton(email.Object);
        });
        using var client = factory.CreateClient(); if (role.Length > 0) client.DefaultRequestHeaders.Add("X-Test-Role", role);

        var pdf = await client.GetAsync($"/api/v1/admin/finance/people/{f.Aino.Id}/work-summary/pdf?month=2026-10");
        var send = await client.PostAsync($"/api/v1/admin/finance/people/{f.Aino.Id}/work-summary/send?month=2026-10", null);

        Assert.Equal((HttpStatusCode)expected, pdf.StatusCode); Assert.Equal((HttpStatusCode)expected, send.StatusCode);
        var times = role == "admin" ? Times.Once() : Times.Never();
        email.Verify(x => x.SendAsync("aino@example.test", It.IsAny<string>(), It.IsAny<string>(),
            It.IsAny<IReadOnlyList<CleaningSuite.Application.Common.EmailAttachment>>(), It.IsAny<CancellationToken>()), times);
        if (role != "admin") return;
        Assert.Equal("application/pdf", pdf.Content.Headers.ContentType?.MediaType);
        Assert.Equal("aino@example.test", (await send.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("sentTo").GetString());
        Assert.Equal(HttpStatusCode.NotFound, (await client.GetAsync($"/api/v1/admin/finance/people/{f.Mika.Id}/work-summary/pdf?month=2026-10")).StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest, (await client.GetAsync($"/api/v1/admin/finance/people/{f.Aino.Id}/work-summary/pdf?month=bad")).StatusCode);
    }

    // Everyone's expenses, receipts and reimbursements are for the admin; employees reach only their own under /me/expenses.
    [Theory]
    [InlineData("", 401)] [InlineData("employee", 403)] [InlineData("manager", 403)] [InlineData("partner", 403)] [InlineData("admin", 200)]
    public async Task Expense_review_is_admin_only(string role, int expected)
    {
        var f = new FinanceLedgerServiceTests.Fixture();
        var expense = new Expense { EmployeeId = f.Aino.Id, EmployeeName = "Aino Korhonen", PaidOn = new(2026, 10, 14), AmountGross = 12.55m,
            Category = ExpenseCategories.Supplies, Description = "Cloths" };
        using var factory = Factory(f, services => {
            var repo = new Mock<IExpenseRepository>();
            repo.Setup(x => x.ListAsync(It.IsAny<ExpenseQuery>(), It.IsAny<CancellationToken>())).ReturnsAsync([expense]);
            services.RemoveAll<IExpenseRepository>(); services.AddSingleton(repo.Object);
        });
        using var client = factory.CreateClient(); if (role.Length > 0) client.DefaultRequestHeaders.Add("X-Test-Role", role);

        var response = await client.GetAsync("/api/v1/admin/expenses?month=2026-10");

        Assert.Equal((HttpStatusCode)expected, response.StatusCode);
        if (role != "admin") { Assert.DoesNotContain("Cloths", await response.Content.ReadAsStringAsync()); return; }
        var body = await response.Content.ReadFromJsonAsync<JsonElement>();
        Assert.Equal("Cloths", body[0].GetProperty("description").GetString());
        Assert.Equal("2026-10-14", body[0].GetProperty("paidOn").GetString());
    }

    [Theory]
    [InlineData("", 401)] [InlineData("employee", 403)] [InlineData("manager", 403)] [InlineData("partner", 403)] [InlineData("admin", 200)]
    public async Task Special_pay_is_admin_only(string role, int expected)
    {
        var f = new FinanceLedgerServiceTests.Fixture();
        var agreement = f.WorkOrderPay(f.Aino, new(2026, 10, 1), 18.75m, 10m);
        using var factory = Factory(f, services => {
            var employees = new Mock<IEmployeeRepository>(); employees.Setup(x => x.GetByIdAsync(f.Aino.Id, It.IsAny<CancellationToken>())).ReturnsAsync(f.Aino);
            var repo = new Mock<ISpecialPayRepository>(); repo.Setup(x => x.ListForEmployeeAsync(f.Aino.Id, It.IsAny<CancellationToken>())).ReturnsAsync([agreement]);
            var shifts = new Mock<IShiftRepository>(); shifts.Setup(x => x.GetAsync(f.Shift.Id, It.IsAny<CancellationToken>())).ReturnsAsync(f.Shift);
            services.RemoveAll<IEmployeeRepository>(); services.AddSingleton(employees.Object);
            services.RemoveAll<ISpecialPayRepository>(); services.AddSingleton(repo.Object);
            services.RemoveAll<IShiftRepository>(); services.AddSingleton(shifts.Object);
        });
        using var client = factory.CreateClient(); if (role.Length > 0) client.DefaultRequestHeaders.Add("X-Test-Role", role);

        var response = await client.GetAsync($"/api/v1/admin/employees/{f.Aino.Id}/special-pay");

        Assert.Equal((HttpStatusCode)expected, response.StatusCode);
        var text = await response.Content.ReadAsStringAsync();
        if (role != "admin") { Assert.DoesNotContain("18.75", text); return; }
        var body = await response.Content.ReadFromJsonAsync<JsonElement>();
        Assert.Equal(18.75m, body[0].GetProperty("versions")[0].GetProperty("hourlyRateNet").GetDecimal());
        Assert.Equal("WorkOrder", body[0].GetProperty("scope").GetString());
    }

    [Theory]
    [InlineData("")] [InlineData("2026-1")] [InlineData("2026/10")] [InlineData("2026-13")] [InlineData("abcd-10")]
    public async Task Ledger_rejects_a_month_that_is_not_YYYY_MM(string month)
    {
        var f = new FinanceLedgerServiceTests.Fixture();
        using var factory = Factory(f);
        using var client = factory.CreateClient(); client.DefaultRequestHeaders.Add("X-Test-Role", "admin");

        var response = await client.GetAsync($"/api/v1/admin/finance/ledger?month={month}");

        Assert.Equal(HttpStatusCode.BadRequest, response.StatusCode);
    }

    [Theory]
    [InlineData("", 401)] [InlineData("employee", 403)] [InlineData("manager", 403)] [InlineData("partner", 403)] [InlineData("admin", 200)]
    public async Task Pdf_statement_is_admin_only(string role, int expected)
    {
        var f = new FinanceLedgerServiceTests.Fixture();
        f.Done(2, f.Aino);
        using var factory = Factory(f);
        using var client = factory.CreateClient(); if (role.Length > 0) client.DefaultRequestHeaders.Add("X-Test-Role", role);

        var response = await client.GetAsync($"/api/v1/admin/finance/ledger/pdf?month=2026-10&personId={f.Aino.Id}");

        Assert.Equal((HttpStatusCode)expected, response.StatusCode);
        var bytes = await response.Content.ReadAsByteArrayAsync();
        if (role != "admin") { Assert.False(bytes.Length > 4 && bytes[..4].SequenceEqual("%PDF"u8.ToArray())); return; }
        Assert.Equal("application/pdf", response.Content.Headers.ContentType?.MediaType);
        Assert.Equal("finance-2026-10-person-aino-korhonen.pdf", response.Content.Headers.ContentDisposition?.FileName);
        Assert.Contains("no-store", response.Headers.CacheControl?.ToString());
        Assert.True(bytes[..4].SequenceEqual("%PDF"u8.ToArray()));
    }

    [Fact]
    public async Task Pdf_statement_file_name_is_readable_by_the_portal_origin()
    {
        var f = new FinanceLedgerServiceTests.Fixture();
        f.Done(2, f.Aino);
        using var factory = Factory(f);
        using var client = factory.CreateClient(); client.DefaultRequestHeaders.Add("X-Test-Role", "admin");
        client.DefaultRequestHeaders.Add("Origin", "http://localhost:3000");

        var response = await client.GetAsync("/api/v1/admin/finance/ledger/pdf?month=2026-10");

        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        Assert.Contains("Content-Disposition", string.Join(",", response.Headers.GetValues("Access-Control-Expose-Headers")), StringComparison.OrdinalIgnoreCase);
    }

    [Fact]
    public async Task Pdf_statement_for_every_scope_and_404_for_one_the_month_does_not_have()
    {
        var f = new FinanceLedgerServiceTests.Fixture();
        f.Done(2, f.Aino);
        using var factory = Factory(f);
        using var client = factory.CreateClient(); client.DefaultRequestHeaders.Add("X-Test-Role", "admin");
        const string pdf = "/api/v1/admin/finance/ledger/pdf?month=2026-10";

        foreach (var (query, file) in new[] { ("", "finance-2026-10.pdf"), ($"&companyId={f.Company.Id}", "finance-2026-10-company-a-oy.pdf"),
            ($"&companyId={f.Company.Id}&branchId={f.Branch.Id}", "finance-2026-10-company-a-oy-location-a1.pdf") })
        {
            var response = await client.GetAsync(pdf + query);
            Assert.Equal(HttpStatusCode.OK, response.StatusCode);
            Assert.Equal(file, response.Content.Headers.ContentDisposition?.FileName);
        }
        Assert.Equal(HttpStatusCode.NotFound, (await client.GetAsync($"{pdf}&companyId={Guid.NewGuid()}")).StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, (await client.GetAsync($"{pdf}&personId={f.Mika.Id}")).StatusCode);
    }

    [Theory]
    [InlineData("month=2026-13")] [InlineData("month=")] [InlineData("month=2026-10&branchId=6f1c2a8e-0000-4000-8000-000000000001")]
    [InlineData("month=2026-10&personId=6f1c2a8e-0000-4000-8000-000000000001&companyId=6f1c2a8e-0000-4000-8000-000000000002")]
    public async Task Pdf_statement_rejects_a_bad_month_or_a_mixed_scope(string query)
    {
        var f = new FinanceLedgerServiceTests.Fixture();
        using var factory = Factory(f);
        using var client = factory.CreateClient(); client.DefaultRequestHeaders.Add("X-Test-Role", "admin");

        Assert.Equal(HttpStatusCode.BadRequest, (await client.GetAsync($"/api/v1/admin/finance/ledger/pdf?{query}")).StatusCode);
    }

    private static WebApplicationFactory<Program> Factory(FinanceLedgerServiceTests.Fixture f, Action<IServiceCollection>? extra = null)
    {
        var registry = new Mock<ITenantRegistry>();
        registry.Setup(x => x.GetBySlugAsync("tenant-a", It.IsAny<CancellationToken>())).ReturnsAsync(new TenantRegistration { Slug = "tenant-a", Status = TenantRegistration.StatusActive });
        return new WebApplicationFactory<Program>().WithWebHostBuilder(builder => {
            builder.ConfigureAppConfiguration((_, config) => config.AddInMemoryCollection(new Dictionary<string, string?> { ["Auth:Keycloak:ServerUrl"] = "https://auth.test" }));
            builder.ConfigureTestServices(services => {
                foreach (var descriptor in services.Where(x => x.ImplementationType == typeof(MartenSchemaInitializer) || x.ImplementationType == typeof(QualityCycleWorker)).ToList()) services.Remove(descriptor);
                services.RemoveAll<IEmployeeRepository>(); services.AddSingleton(new Mock<IEmployeeRepository>().Object);
                services.RemoveAll<ITenantRegistry>(); services.AddSingleton(registry.Object);
                services.RemoveAll<FinanceLedgerService>(); services.AddSingleton(f.Service);
                var profiles = new Mock<ITenantProfileRepository>(); profiles.Setup(x => x.GetAsync(It.IsAny<string>(), It.IsAny<CancellationToken>())).ReturnsAsync(f.Profile);
                services.RemoveAll<ITenantProfileRepository>(); services.AddSingleton(profiles.Object);
                services.AddAuthentication(options => { options.DefaultAuthenticateScheme = "qc-test"; options.DefaultChallengeScheme = "qc-test"; options.DefaultForbidScheme = "qc-test"; })
                    .AddScheme<AuthenticationSchemeOptions, QualityCycleAuthorizationTests.TestAuthentication>("qc-test", _ => { });
                extra?.Invoke(services);
            });
        });
    }
}
