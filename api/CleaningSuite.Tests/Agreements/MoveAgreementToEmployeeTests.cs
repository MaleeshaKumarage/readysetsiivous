using CleaningSuite.Application.Agreements;
using CleaningSuite.Application.Agreements.Commands;
using CleaningSuite.Application.Common;
using CleaningSuite.Application.Employees;
using CleaningSuite.Application.Tenants;
using CleaningSuite.Domain.Agreements;
using CleaningSuite.Domain.Employees;
using FluentValidation;
using Moq;

namespace CleaningSuite.Tests.Agreements;

// A signed company agreement can be moved to the employee it really belongs to; the signed record is kept as it is.
public sealed class MoveAgreementToEmployeeTests
{
    private static readonly Guid CompanyId = Guid.NewGuid();
    private readonly Employee _niro = new() { Id = Guid.NewGuid(), FirstName = "Niro", LastName = "Nanayakkara", Email = "niro@example.fi", Role = Employee.RoleEmployee };
    private readonly Mock<IAgreementRepository> _agreements = new();
    private readonly Mock<IEmployeeRepository> _employees = new();

    private MoveAgreementToEmployeeHandler Handler()
    {
        var tenant = new Mock<ITenantContext>(); tenant.SetupGet(x => x.TenantId).Returns("tenant-a");
        _employees.Setup(x => x.GetByEmailAsync("niro@example.fi", It.IsAny<CancellationToken>())).ReturnsAsync(_niro);
        return new MoveAgreementToEmployeeHandler(tenant.Object, _agreements.Object, _employees.Object);
    }

    private Agreement Signed(Guid companyId, Guid? employeeId = null)
    {
        var agreement = new Agreement
        {
            Id = Guid.NewGuid(), Title = "Service Agreement", CompanyId = companyId, EmployeeId = employeeId,
            Status = Agreement.StatusCompleted, SignedPdfPath = "/private/signed.pdf", CompletedUtc = DateTime.UtcNow,
            Signers = [new Signer { Name = "Niro", Email = "niro@example.fi", Token = "tok-1", Status = Signer.StatusSigned,
                SignatureImagePath = "/private/sig.png", TypedName = "Niro", SignedAtUtc = DateTime.UtcNow }],
        };
        _agreements.Setup(x => x.GetAsync("tenant-a", agreement.Id, It.IsAny<CancellationToken>())).ReturnsAsync(agreement);
        return agreement;
    }

    [Fact]
    public async Task Moves_a_signed_company_agreement_keeping_the_signed_record_and_audits_who_moved_it()
    {
        var agreement = Signed(CompanyId);
        var handler = Handler();

        var result = await handler.Handle(new(agreement.Id, "niro@example.fi", "admin-7"), CancellationToken.None);

        Assert.Equal(Guid.Empty, agreement.CompanyId);
        Assert.Equal(_niro.Id, agreement.EmployeeId);
        Assert.Equal((Agreement.StatusCompleted, "/private/signed.pdf", "tok-1", "/private/sig.png"),
            (agreement.Status, agreement.SignedPdfPath, agreement.Signers[0].Token, agreement.Signers[0].SignatureImagePath));
        Assert.Equal((CompanyId, _niro.Id, "Niro Nanayakkara"), (result.PreviousCompanyId, result.EmployeeId, result.EmployeeName));
        _agreements.Verify(x => x.SaveEmployeeMoveAsync("tenant-a", agreement,
            It.Is<AgreementEmployeeMoveAudit>(a => a.Id == agreement.Id && a.PreviousCompanyId == CompanyId && a.EmployeeId == _niro.Id && a.ActorId == "admin-7"),
            It.IsAny<CancellationToken>()), Times.Once);
    }

    [Fact]
    public async Task Refuses_an_agreement_that_is_not_with_a_company()
    {
        var employeeAgreement = Signed(Guid.Empty, Guid.NewGuid());
        var handler = Handler();

        await Assert.ThrowsAsync<AgreementConflictException>(() => handler.Handle(new(employeeAgreement.Id, "niro@example.fi", "admin-7"), CancellationToken.None));
        _agreements.Verify(x => x.SaveEmployeeMoveAsync(It.IsAny<string>(), It.IsAny<Agreement>(), It.IsAny<AgreementEmployeeMoveAudit>(), It.IsAny<CancellationToken>()), Times.Never);
    }

    [Theory]
    [InlineData("missing")]
    [InlineData("inactive")]
    [InlineData("partner")]
    public async Task Refuses_an_email_that_is_not_an_active_employee(string kind)
    {
        var agreement = Signed(CompanyId);
        var handler = Handler();
        if (kind == "missing") _employees.Setup(x => x.GetByEmailAsync("niro@example.fi", It.IsAny<CancellationToken>())).ReturnsAsync((Employee?)null);
        if (kind == "inactive") _niro.IsActive = false;
        if (kind == "partner") _niro.Role = Employee.RolePartner;

        await Assert.ThrowsAsync<ValidationException>(() => handler.Handle(new(agreement.Id, "niro@example.fi", "admin-7"), CancellationToken.None));
        Assert.Equal(CompanyId, agreement.CompanyId);
        _agreements.Verify(x => x.SaveEmployeeMoveAsync(It.IsAny<string>(), It.IsAny<Agreement>(), It.IsAny<AgreementEmployeeMoveAudit>(), It.IsAny<CancellationToken>()), Times.Never);
    }

    [Fact]
    public async Task A_retry_after_the_move_succeeds_but_moving_to_another_employee_is_refused()
    {
        var agreement = Signed(Guid.Empty, _niro.Id);
        var handler = Handler();
        _agreements.Setup(x => x.GetEmployeeMoveAuditAsync("tenant-a", agreement.Id, It.IsAny<CancellationToken>()))
            .ReturnsAsync(new AgreementEmployeeMoveAudit { Id = agreement.Id, AgreementId = agreement.Id, PreviousCompanyId = CompanyId, EmployeeId = _niro.Id });

        var retry = await handler.Handle(new(agreement.Id, "niro@example.fi", "admin-7"), CancellationToken.None);
        Assert.Equal(CompanyId, retry.PreviousCompanyId);

        var other = new Employee { Id = Guid.NewGuid(), FirstName = "Other", Email = "other@example.fi", Role = Employee.RoleEmployee };
        _employees.Setup(x => x.GetByEmailAsync("other@example.fi", It.IsAny<CancellationToken>())).ReturnsAsync(other);
        await Assert.ThrowsAsync<AgreementConflictException>(() => handler.Handle(new(agreement.Id, "other@example.fi", "admin-7"), CancellationToken.None));
        _agreements.Verify(x => x.SaveEmployeeMoveAsync(It.IsAny<string>(), It.IsAny<Agreement>(), It.IsAny<AgreementEmployeeMoveAudit>(), It.IsAny<CancellationToken>()), Times.Never);
    }

    [Fact]
    public async Task Unknown_agreement_is_not_found()
    {
        await Assert.ThrowsAsync<NotFoundException>(() => Handler().Handle(new(Guid.NewGuid(), "niro@example.fi", "admin-7"), CancellationToken.None));
    }
}
