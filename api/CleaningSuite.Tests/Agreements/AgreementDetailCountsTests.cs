using System.Text.Json;
using CleaningSuite.Application.Agreements.Queries;
using CleaningSuite.Domain.Agreements;

namespace CleaningSuite.Tests.Agreements;

// The office Signers dialog reads "signed/total" from the agreement detail, so the detail must carry both counts.
public class AgreementDetailCountsTests
{
    [Fact]
    public void The_detail_reports_how_many_signers_there_are_and_how_many_have_signed()
    {
        var agreement = new Agreement { Slug = "x", Title = "Service agreement" };
        agreement.Signers.Add(new Signer { Id = Guid.NewGuid(), Name = "A", Email = "a@x.fi", Status = Signer.StatusSigned });
        agreement.Signers.Add(new Signer { Id = Guid.NewGuid(), Name = "B", Email = "b@x.fi", Status = Signer.StatusPending });

        var json = JsonSerializer.SerializeToElement(AgreementDetailDto.From(agreement), new JsonSerializerOptions(JsonSerializerDefaults.Web));

        Assert.Equal(2, json.GetProperty("signerCount").GetInt32());
        Assert.Equal(1, json.GetProperty("signedCount").GetInt32());
    }
}
