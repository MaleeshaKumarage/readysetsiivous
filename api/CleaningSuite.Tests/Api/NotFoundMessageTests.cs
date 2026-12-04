using System;
using System.IO;
using System.Text;
using System.Threading.Tasks;
using CleaningSuite.Application.Common;
using Microsoft.AspNetCore.Http;
using Xunit;

namespace CleaningSuite.Tests.Api;

public class NotFoundMessageTests
{
    [Fact]
    public async Task A_missing_record_names_what_was_not_found_and_does_not_echo_the_id()
    {
        var id = Guid.NewGuid();
        var http = new DefaultHttpContext();
        http.Response.Body = new MemoryStream();
        var handled = await new DefaultExceptionHandler(Microsoft.Extensions.Logging.Abstractions.NullLogger<DefaultExceptionHandler>.Instance)
            .TryHandleAsync(http, new NotFoundException("Company", id), default);
        Assert.True(handled);
        Assert.Equal(404, http.Response.StatusCode);
        http.Response.Body.Position = 0;
        var text = await new StreamReader(http.Response.Body, Encoding.UTF8).ReadToEndAsync();
        Assert.Contains("That company could not be found. Refresh the page and try again.", text);
        Assert.DoesNotContain(id.ToString(), text);
    }

    // U10: type names never reach the user, and missing workspace details say where to enter them instead of "refresh".
    [Theory]
    [InlineData("QualityCycleTemplate", "That quality cycle template could not be found. Refresh the page and try again.")]
    [InlineData("ShiftOccurrenceException", "That shift occurrence exception could not be found. Refresh the page and try again.")]
    [InlineData("TenantProfile", "This workspace's company and payment details have not been saved yet. On Invoices, open Company and payment details, save them, then try again.")]
    public void A_missing_record_is_named_in_words(string entity, string expected) =>
        Assert.Equal(expected, DefaultExceptionHandler.NotFoundMessage(entity));
}
