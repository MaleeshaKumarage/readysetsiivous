using CleaningSuite.Application.Access;
using CleaningSuite.Application.Common;
using CleaningSuite.Application.Companies;
using CleaningSuite.Application.Employees;
using CleaningSuite.Application.QualityCycle;
using CleaningSuite.Application.Shifts;
using CleaningSuite.Domain.Companies;
using CleaningSuite.Domain.Shifts;
using MediatR;
using Moq;

namespace CleaningSuite.Tests.Access;

public class ManagerVisitCancelTests
{
    [Fact]
    public async Task Manager_cancels_an_added_visit_on_a_shift_of_a_valid_company()
    {
        var f = new Fixture();
        var result = await f.Operations.CancelVisit(f.Shift.Id, f.VisitId, ShiftOccurrenceExceptionStatus.CompanyCancelled, "Customer away", default);
        Assert.Same(f.Cancelled, result);
        f.Mediator.Verify(m => m.Send(new CancelManualVisitCommand(f.Shift.Id, f.VisitId, ShiftOccurrenceExceptionStatus.CompanyCancelled, "Customer away"), It.IsAny<CancellationToken>()), Times.Once);
    }

    [Fact]
    public async Task Manager_cannot_cancel_a_visit_on_an_unknown_shift()
    {
        var f = new Fixture();
        await Assert.ThrowsAsync<NotFoundException>(() => f.Operations.CancelVisit(Guid.NewGuid(), f.VisitId, ShiftOccurrenceExceptionStatus.CompanyCancelled, "x", default));
        f.Mediator.Verify(m => m.Send(It.IsAny<CancelManualVisitCommand>(), It.IsAny<CancellationToken>()), Times.Never);
    }

    private sealed class Fixture
    {
        public readonly Company Company = new() { Id = Guid.NewGuid(), Name = "Company A Oy", IsActive = true };
        public readonly Branch Branch;
        public readonly Shift Shift;
        public readonly Guid VisitId = Guid.NewGuid();
        public readonly ShiftOccurrenceDto Cancelled = new(new DateTime(2026, 12, 1, 8, 0, 0, DateTimeKind.Utc), new DateTime(2026, 12, 1, 10, 0, 0, DateTimeKind.Utc), null, null, ShiftOccurrenceExceptionStatus.CompanyCancelled, "Customer away", null);
        public readonly Mock<IMediator> Mediator = new();
        public readonly ManagerOperations Operations;
        public Fixture()
        {
            Branch = new Branch { Id = Guid.NewGuid(), CompanyId = Company.Id, Name = "Location A1", IsActive = true };
            Shift = new Shift { Id = Guid.NewGuid(), CompanyId = Company.Id, BranchId = Branch.Id, Name = "Main", IsActive = true };
            var shifts = new Mock<IShiftRepository>(); shifts.Setup(s => s.GetAsync(Shift.Id, It.IsAny<CancellationToken>())).ReturnsAsync(Shift);
            var companies = new Mock<ICompanyRepository>(); companies.Setup(c => c.GetAsync(Company.Id, It.IsAny<CancellationToken>())).ReturnsAsync(Company);
            var branches = new Mock<IBranchRepository>(); branches.Setup(b => b.GetAsync(Branch.Id, It.IsAny<CancellationToken>())).ReturnsAsync(Branch);
            Mediator.Setup(m => m.Send(It.IsAny<CancelManualVisitCommand>(), It.IsAny<CancellationToken>())).ReturnsAsync(Cancelled);
            Operations = new ManagerOperations(shifts.Object, Mock.Of<IEmployeeRepository>(), companies.Object, branches.Object, Mock.Of<IQualityCycleDispatcher>(), Mediator.Object);
        }
    }
}
