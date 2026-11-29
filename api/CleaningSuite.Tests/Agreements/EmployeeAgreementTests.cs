using CleaningSuite.Application.Agreements;
using CleaningSuite.Application.Agreements.Commands;
using CleaningSuite.Application.Agreements.Queries;
using CleaningSuite.Application.Common;
using CleaningSuite.Application.Companies;
using CleaningSuite.Application.Employees;
using CleaningSuite.Application.Tenants;
using CleaningSuite.Domain.Agreements;
using CleaningSuite.Domain.Companies;
using CleaningSuite.Domain.Employees;
using Moq;

namespace CleaningSuite.Tests.Agreements;

// Employee agreements, such as freelancer contracts, work exactly like company agreements: the same PDF, signers,
// signing links and lifecycle. They are linked to an employee instead of a company, and are listed apart.
public class EmployeeAgreementTests
{
    private static readonly Employee Aino = new() { Id = Guid.NewGuid(), FirstName = "Aino", LastName = "Korhonen", Email = "aino@example.fi" };
    private static readonly Company CompanyA = new() { Id = Guid.NewGuid(), Name = "Company A Oy" };

    private static ITenantContext Tenant()
    {
        var tenant = new Mock<ITenantContext>(); tenant.SetupGet(x => x.TenantId).Returns("tenant-a"); return tenant.Object;
    }

    private static Agreement Stored(string title, Guid companyId, Guid? employeeId) =>
        new() { Id = Guid.NewGuid(), Slug = "tenant-a", Title = title, CompanyId = companyId, EmployeeId = employeeId,
            Signers = [new Signer { Name = "A", Email = "a@example.fi", Token = Guid.NewGuid().ToString("N") }] };

    [Fact]
    public async Task An_employee_agreement_is_stored_with_the_employee_and_no_company()
    {
        var repo = new Mock<IAgreementRepository>();
        var store = new Mock<IAgreementFileStore>();
        store.Setup(s => s.SaveOriginalAsync("tenant-a", It.IsAny<Guid>(), It.IsAny<Stream>(), It.IsAny<CancellationToken>())).ReturnsAsync("/uploads/a.pdf");
        var companies = new Mock<ICompanyRepository>(MockBehavior.Strict);
        var employees = new Mock<IEmployeeRepository>();
        employees.Setup(x => x.GetByIdAsync(Aino.Id, It.IsAny<CancellationToken>())).ReturnsAsync(Aino);
        var handler = new CreateAgreementHandler(Tenant(), repo.Object, store.Object, companies.Object, new Mock<IUploadContentValidator>().Object, employees.Object);

        var dto = await handler.Handle(new CreateAgreementCommand("Freelancer contract", Guid.Empty, Stream.Null, "c.pdf",
            [new SignerInput("Aino Korhonen", "aino@example.fi")], Aino.Id), default);

        Assert.Equal("Draft", dto.Status);
        Assert.NotEmpty(Assert.Single(dto.Signers).Token);
        repo.Verify(r => r.SaveAsync("tenant-a", It.Is<Agreement>(a => a.EmployeeId == Aino.Id && a.CompanyId == Guid.Empty && a.Title == "Freelancer contract"),
            It.IsAny<CancellationToken>()), Times.Once);
    }

    [Fact]
    public async Task An_unknown_employee_stores_neither_the_pdf_nor_the_agreement()
    {
        var repo = new Mock<IAgreementRepository>();
        var store = new Mock<IAgreementFileStore>();
        var handler = new CreateAgreementHandler(Tenant(), repo.Object, store.Object, new Mock<ICompanyRepository>().Object,
            new Mock<IUploadContentValidator>().Object, new Mock<IEmployeeRepository>().Object);

        await Assert.ThrowsAsync<NotFoundException>(() => handler.Handle(new CreateAgreementCommand("Contract", Guid.Empty, Stream.Null, "c.pdf",
            [new SignerInput("Aino", "aino@example.fi")], Guid.NewGuid()), default));

        store.VerifyNoOtherCalls(); repo.VerifyNoOtherCalls();
    }

    [Theory]
    [InlineData(true, false, true)]   // a company only
    [InlineData(false, true, true)]   // an employee only
    [InlineData(true, true, false)]   // both: refused
    [InlineData(false, false, false)] // neither: refused
    public void An_agreement_is_with_a_company_or_an_employee_never_both(bool company, bool employee, bool valid)
    {
        var command = new CreateAgreementCommand("Contract", company ? Guid.NewGuid() : Guid.Empty, Stream.Null, "c.pdf",
            [new SignerInput("Aino", "aino@example.fi")], employee ? Guid.NewGuid() : null);

        Assert.Equal(valid, new CreateAgreementValidator().Validate(command).IsValid);
    }

    [Fact]
    public async Task Company_lists_never_show_employee_agreements_and_the_employee_list_names_each_employee()
    {
        var company = Stored("Service agreement", CompanyA.Id, null);
        var aino = Stored("Freelancer contract", Guid.Empty, Aino.Id);
        var removedId = Guid.NewGuid();
        var removed = Stored("Old contract", Guid.Empty, removedId);
        var repo = new Mock<IAgreementRepository>();
        repo.Setup(x => x.ListAsync("tenant-a", It.IsAny<CancellationToken>())).ReturnsAsync([company, aino, removed]);
        var companies = new Mock<ICompanyRepository>();
        companies.Setup(x => x.GetAsync(CompanyA.Id, It.IsAny<CancellationToken>())).ReturnsAsync(CompanyA);
        var employees = new Mock<IEmployeeRepository>();
        employees.Setup(x => x.GetByIdAsync(Aino.Id, It.IsAny<CancellationToken>())).ReturnsAsync(Aino);
        var handler = new ListAgreementSummariesHandler(Tenant(), repo.Object, companies.Object, employees.Object);

        var companyList = await handler.Handle(new ListAgreementSummariesQuery(), default);
        var oneCompany = await handler.Handle(new ListAgreementSummariesQuery(CompanyA.Id), default);
        var employeeList = await handler.Handle(new ListAgreementSummariesQuery(Employees: true), default);
        var oneEmployee = await handler.Handle(new ListAgreementSummariesQuery(EmployeeId: Aino.Id), default);

        Assert.Equal([company.Id], companyList.Select(x => x.Id));
        Assert.Equal([company.Id], oneCompany.Select(x => x.Id));
        Assert.Equal("Company A Oy", companyList[0].CompanyName); Assert.Null(companyList[0].EmployeeId);
        Assert.Equal([aino.Id, removed.Id], employeeList.Select(x => x.Id));
        Assert.Equal(["Aino Korhonen", "Removed employee"], employeeList.Select(x => x.EmployeeName));
        Assert.All(employeeList, x => { Assert.Null(x.CompanyName); Assert.Equal(Guid.Empty, x.CompanyId); });
        Assert.Equal([aino.Id], oneEmployee.Select(x => x.Id));
    }

    [Fact]
    public async Task An_employee_agreement_is_never_offered_or_accepted_as_a_legacy_company_repair()
    {
        var employeeAgreement = Stored("Freelancer contract", Guid.Empty, Aino.Id);
        var legacy = Stored("Legacy service agreement", Guid.Empty, null);
        var repo = new Mock<IAgreementRepository>();
        repo.Setup(x => x.ListMissingCompanyAssociationsAsync("tenant-a", It.IsAny<CancellationToken>())).ReturnsAsync([employeeAgreement, legacy]);
        repo.Setup(x => x.GetAsync("tenant-a", employeeAgreement.Id, It.IsAny<CancellationToken>())).ReturnsAsync(employeeAgreement);
        var companies = new Mock<ICompanyRepository>();
        companies.Setup(x => x.ListAsync(null, 0, 200, It.IsAny<CancellationToken>())).ReturnsAsync(((IReadOnlyList<Company>)[CompanyA], 1));
        companies.Setup(x => x.GetAsync(CompanyA.Id, It.IsAny<CancellationToken>())).ReturnsAsync(CompanyA);

        var preview = await new PreviewLegacyAgreementRepairsHandler(Tenant(), repo.Object, companies.Object).Handle(new PreviewLegacyAgreementRepairsQuery(), default);
        Assert.Equal([legacy.Id], preview.Agreements.Select(x => x.AgreementId));

        await Assert.ThrowsAsync<AgreementConflictException>(() => new RepairLegacyAgreementAssociationHandler(Tenant(), repo.Object, companies.Object)
            .Handle(new(employeeAgreement.Id, CompanyA.Id, employeeAgreement.Version, "admin-1"), default));
        Assert.Equal(Guid.Empty, employeeAgreement.CompanyId);
        repo.Verify(x => x.SaveAssociationRepairAsync(It.IsAny<string>(), It.IsAny<Agreement>(), It.IsAny<AgreementAssociationRepairAudit>(), It.IsAny<CancellationToken>()), Times.Never);
    }
}
