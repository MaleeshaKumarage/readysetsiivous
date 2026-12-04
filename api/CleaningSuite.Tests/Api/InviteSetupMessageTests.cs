using System.IO;
using System.Text;
using System.Threading.Tasks;
using CleaningSuite.Application.Employees;
using Microsoft.AspNetCore.Http;
using Xunit;

namespace CleaningSuite.Tests.Api;

// U8: an invitation that fails on identity setup tells the office user what to do, not which Keycloak setting is wrong.
public class InviteSetupMessageTests
{
    [Fact]
    public async Task An_invitation_setup_problem_gives_a_next_step_without_keycloak_details()
    {
        var http = new DefaultHttpContext();
        http.Response.Body = new MemoryStream();
        var handled = await new DefaultExceptionHandler(Microsoft.Extensions.Logging.Abstractions.NullLogger<DefaultExceptionHandler>.Instance)
            .TryHandleAsync(http, new EmployeeInviteConfigurationException("Keycloak invitation configuration could not be verified. Check realm roles, client and mail settings."), default);
        Assert.True(handled);
        Assert.Equal(503, http.Response.StatusCode);
        http.Response.Body.Position = 0;
        var text = await new StreamReader(http.Response.Body, Encoding.UTF8).ReadToEndAsync();
        Assert.Contains(DefaultExceptionHandler.InviteSetupMessage, text);
        Assert.DoesNotContain("Keycloak", text);
        Assert.DoesNotContain("()", text);
    }
}
