using CleaningSuite.Application.Companies;
using CleaningSuite.Domain.Companies;
using FluentValidation;
using Moq;

namespace CleaningSuite.Tests.Companies;

// A company's own key pickup or handover fee; empty means the tenant default applies.
public sealed class CompanyKeyRequestFeeTests
{
    private readonly Company _company = Company.Create("1234567-8", "Synthetic customer");
    private readonly Mock<ICompanyRepository> _companies = new();

    private CompanyHandlers.SetCompanyKeyRequestFeeCommandHandler Handler()
    {
        _companies.Setup(x => x.GetAsync(_company.Id, It.IsAny<CancellationToken>())).ReturnsAsync(_company);
        return new(_companies.Object);
    }

    [Fact]
    public async Task Sets_and_clears_the_company_fee()
    {
        var handler = Handler();
        Assert.Equal(10.25m, (await handler.Handle(new(_company.Id, 10.254m), default)).KeyRequestFeeNet);
        Assert.Null((await handler.Handle(new(_company.Id, null), default)).KeyRequestFeeNet);
        _companies.Verify(x => x.SaveAsync(_company, It.IsAny<CancellationToken>()), Times.Exactly(2));
    }

    [Theory]
    [InlineData(-1)]
    [InlineData(10001)]
    public async Task Refuses_a_fee_out_of_range(decimal fee)
    {
        await Assert.ThrowsAsync<ValidationException>(() => Handler().Handle(new(_company.Id, fee), default));
        _companies.Verify(x => x.SaveAsync(It.IsAny<Company>(), It.IsAny<CancellationToken>()), Times.Never);
    }
}
