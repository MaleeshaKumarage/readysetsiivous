using CleaningSuite.Application.Tenants;
using CleaningSuite.Application.Tenants.Commands;
using CleaningSuite.Domain.Tenants;
using Microsoft.Extensions.Logging.Abstractions;
using NSubstitute;
using Xunit;

namespace CleaningSuite.Tests.Tenants;

public class ProvisionTenantRedirectUriTests
{
    private static async Task<string[]> ProvisionAndCaptureRedirects(TenantClientRedirectUris? redirects)
    {
        var keycloak = Substitute.For<IKeycloakProvisioner>();
        string[]? captured = null;
        keycloak.ProvisionAsync(default!, default!, default!, default!, default!, Arg.Do<string[]>(r => captured = r), Arg.Any<CancellationToken>())
            .ReturnsForAnyArgs(new ProvisionedTenant("acme", "acme", "cleaning-suite-web", "owner@example.com", "temp"));
        var registry = Substitute.For<ITenantRegistry>();
        registry.GetBySlugAsync(default!, default).ReturnsForAnyArgs((TenantRegistration?)null);
        var handler = new ProvisionTenantHandler(keycloak, registry, Substitute.For<ITenantProfileRepository>(),
            NullLogger<ProvisionTenantHandler>.Instance, redirects);

        await handler.Handle(new ProvisionTenantCommand("acme", "Acme", "owner@example.com", "Ann", "Owner"), CancellationToken.None);

        return captured!;
    }

    [Fact]
    public async Task ByDefault_NewTenantClientAcceptsOnlyTheHttpsSite()
    {
        var redirects = await ProvisionAndCaptureRedirects(null);

        Assert.Equal(["https://readysetsiivous.fi/*"], redirects);
        Assert.DoesNotContain(redirects, r => r.StartsWith("http://", StringComparison.Ordinal));
    }

    [Fact]
    public async Task Production_NewTenantClientAcceptsOnlyTheHttpsSite()
    {
        var redirects = await ProvisionAndCaptureRedirects(TenantClientRedirectUris.Production);

        Assert.Equal(["https://readysetsiivous.fi/*"], redirects);
    }

    [Fact]
    public async Task Development_AlsoAcceptsTheLocalDevOrigin()
    {
        var redirects = await ProvisionAndCaptureRedirects(TenantClientRedirectUris.Development);

        Assert.Contains("http://localhost:3000/*", redirects);
        Assert.Contains("https://readysetsiivous.fi/*", redirects);
    }
}
