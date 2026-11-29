using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using CleaningSuite.Api;
using CleaningSuite.Application.Employees;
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

    private static WebApplicationFactory<Program> Factory(FinanceLedgerServiceTests.Fixture f)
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
                services.AddAuthentication(options => { options.DefaultAuthenticateScheme = "qc-test"; options.DefaultChallengeScheme = "qc-test"; options.DefaultForbidScheme = "qc-test"; })
                    .AddScheme<AuthenticationSchemeOptions, QualityCycleAuthorizationTests.TestAuthentication>("qc-test", _ => { });
            });
        });
    }
}
