using CleaningSuite.Application.Common;
using CleaningSuite.Application.Companies;
using CleaningSuite.Application.Employees;
using CleaningSuite.Application.Expenses;
using CleaningSuite.Application.Notifications;
using CleaningSuite.Application.Tenants;
using CleaningSuite.Domain.Companies;
using CleaningSuite.Domain.Employees;
using CleaningSuite.Domain.Expenses;
using CleaningSuite.Domain.Tenants;
using FluentValidation;
using Moq;
using Xunit;

namespace CleaningSuite.Tests.Expenses;

public sealed class ExpenseServiceTests
{
    private sealed class Clock(DateTime now) : TimeProvider { public override DateTimeOffset GetUtcNow() => new(now); }
    // Saturday 19 December 2026, 12:00 in Helsinki.
    private static readonly DateTime Now = new(2026, 12, 19, 10, 0, 0, DateTimeKind.Utc);
    private static readonly ExpenseActor Aino = new(Guid.NewGuid(), "Aino Korhonen");
    private static readonly ExpenseActor Mika = new(Guid.NewGuid(), "Mika Laine");
    private static readonly byte[] Photo = [0xFF, 0xD8, 0xFF, 1, 2, 3];
    private static readonly byte[] Pdf = "%PDF-1.7 receipt"u8.ToArray();

    private readonly InMemoryExpenses store = new();
    private readonly FakeReceipts files = new();
    private readonly Mock<IUploadContentValidator> uploads = new();
    private readonly Mock<IEmployeeRepository> employees = new();
    private readonly Mock<ICompanyRepository> companies = new();
    private readonly Mock<IBranchRepository> branches = new();
    private readonly Mock<IStaffAlerts> staffAlerts = new();
    private readonly Mock<IEmployeeAlerts> employeeAlerts = new();

    public ExpenseServiceTests()
    {
        uploads.Setup(x => x.ValidateServiceImage(It.IsAny<ReadOnlyMemory<byte>>())).Returns(".jpg");
        employees.Setup(x => x.GetByIdAsync(Mika.EmployeeId, It.IsAny<CancellationToken>()))
            .ReturnsAsync(new Employee { Id = Mika.EmployeeId, FirstName = "Mika", LastName = "Laine" });
    }

    private ExpenseService Service()
    {
        var profiles = new Mock<ITenantProfileRepository>();
        profiles.Setup(x => x.GetAsync("t", It.IsAny<CancellationToken>())).ReturnsAsync(new TenantProfile { TimeZoneId = "Europe/Helsinki" });
        var tenant = new Mock<ITenantContext>(); tenant.SetupGet(x => x.TenantId).Returns("t");
        return new(store, files, uploads.Object, employees.Object, companies.Object, branches.Object, profiles.Object, tenant.Object, new Clock(Now),
            staffAlerts.Object, employeeAlerts.Object);
    }

    private static ExpenseInput Input(DateOnly? paidOn = null, decimal amount = 12.55m, decimal vat = 25.5m, ExpenseKind kind = ExpenseKind.Company,
        ExpensePaidBy paidBy = ExpensePaidBy.Employee, string description = "Microfibre cloths") =>
        new(paidOn ?? new(2026, 10, 14), amount, vat, ExpenseCategories.Supplies, description, kind, paidBy);

    private static IReadOnlyList<ReceiptUpload> Receipt(byte[]? content = null) => [new(content ?? Photo, "IMG_0042.jpg")];

    private Task<ExpenseDto> Submit(ExpenseInput? input = null, ExpenseActor? who = null) =>
        Service().SubmitOwnAsync(who ?? Aino, input ?? Input(), Receipt(), default);

    // ---- Submitting ----

    [Fact]
    public async Task An_employee_submits_a_receipt_from_an_earlier_month_and_the_vat_is_taken_out_of_the_amount()
    {
        var dto = await Submit();

        Assert.Equal("Submitted", dto.Status);
        Assert.Equal(new DateOnly(2026, 10, 14), dto.PaidOn);
        Assert.Equal(2.55m, dto.VatAmount); Assert.Equal(10.00m, dto.NetAmount);
        Assert.Equal("Company", dto.Kind); Assert.Equal("Employee", dto.PaidBy); Assert.True(dto.Reimbursable);
        var receipt = Assert.Single(dto.Receipts);
        Assert.Equal(".jpg", receipt.Extension); Assert.Equal("IMG_0042.jpg", receipt.FileName);
        Assert.True(files.Has(dto.Id, receipt.Id));
    }

    [Fact]
    public async Task A_pdf_receipt_is_kept_as_a_pdf()
    {
        var dto = await Service().SubmitOwnAsync(Aino, Input(), [new(Pdf, "invoice.pdf")], default);
        Assert.Equal(".pdf", Assert.Single(dto.Receipts).Extension);
        uploads.Verify(x => x.ValidateAgreementPdf(It.IsAny<ReadOnlyMemory<byte>>()), Times.Once);
    }

    [Fact]
    public async Task An_employee_expense_needs_a_receipt()
    {
        await Assert.ThrowsAsync<ValidationException>(() => Service().SubmitOwnAsync(Aino, Input(), [], default));
    }

    [Fact]
    public async Task The_payment_date_cannot_be_in_the_future_or_more_than_two_years_back()
    {
        await Assert.ThrowsAsync<ValidationException>(() => Submit(Input(new DateOnly(2026, 12, 20))));
        await Assert.ThrowsAsync<ValidationException>(() => Submit(Input(new DateOnly(2024, 12, 18))));
        Assert.Equal("Submitted", (await Submit(Input(new DateOnly(2024, 12, 19)))).Status);
        Assert.Equal("Submitted", (await Submit(Input(new DateOnly(2026, 12, 19)))).Status);
    }

    [Theory]
    [InlineData(0)]
    [InlineData(-1)]
    [InlineData(100_000.01)]
    [InlineData(10.005)]
    public async Task The_amount_must_be_positive_in_euros_and_cents(double amount)
    {
        await Assert.ThrowsAsync<ValidationException>(() => Submit(Input(amount: (decimal)amount)));
    }

    [Fact]
    public async Task A_personal_expense_is_not_reimbursable_whoever_is_said_to_have_paid()
    {
        var dto = await Submit(Input(kind: ExpenseKind.Personal, paidBy: ExpensePaidBy.Company));
        Assert.Equal("Personal", dto.Kind); Assert.Equal("Employee", dto.PaidBy); Assert.False(dto.Reimbursable);
    }

    // ---- Own expenses ----

    [Fact]
    public async Task An_employee_sees_changes_and_withdraws_only_their_own_waiting_expenses()
    {
        var mine = await Submit();
        await Submit(who: Mika);

        Assert.Equal(mine.Id, Assert.Single(await Service().ListOwnAsync(Aino, default)).Id);
        await Assert.ThrowsAsync<NotFoundException>(() => Service().WithdrawOwnAsync(Mika, mine.Id, mine.Version, default));
        await Assert.ThrowsAsync<NotFoundException>(() => Service().ReadReceiptAsync(mine.Id, mine.Receipts[0].Id, Mika.EmployeeId, default));

        var changed = await Service().UpdateOwnAsync(Aino, mine.Id, mine.Version, Input(amount: 20m), Receipt(Pdf), default);
        Assert.Equal(20m, changed.AmountGross); Assert.Equal(2, changed.Receipts.Count);

        await Service().WithdrawOwnAsync(Aino, changed.Id, changed.Version, default);
        Assert.Empty(await Service().ListOwnAsync(Aino, default));
        Assert.False(files.Has(changed.Id, changed.Receipts[0].Id));
    }

    [Fact]
    public async Task A_decided_expense_cannot_be_changed_or_withdrawn_by_the_employee()
    {
        var mine = await Submit();
        var approved = await Service().ApproveAsync("Office", mine.Id, mine.Version, null, null, null, default);

        await Assert.ThrowsAsync<ExpenseConflictException>(() => Service().UpdateOwnAsync(Aino, approved.Id, approved.Version, Input(), [], default));
        await Assert.ThrowsAsync<ExpenseConflictException>(() => Service().WithdrawOwnAsync(Aino, approved.Id, approved.Version, default));
    }

    // ---- Decisions ----

    [Fact]
    public async Task The_admin_can_correct_company_or_personal_when_approving_and_the_change_is_recorded()
    {
        var mine = await Submit();

        var approved = await Service().ApproveAsync("Office", mine.Id, mine.Version, ExpenseKind.Personal, null, "Own phone bill", default);

        Assert.Equal("Approved", approved.Status); Assert.Equal("Personal", approved.Kind); Assert.False(approved.Reimbursable);
        Assert.Equal("Own phone bill", approved.DecisionNote);
        Assert.Contains(approved.History, h => h.What == "Changed from a company expense paid by the employee to a personal expense" && h.ByName == "Office");
    }

    [Fact]
    public async Task A_rejection_needs_a_reason()
    {
        var mine = await Submit();
        await Assert.ThrowsAsync<ValidationException>(() => Service().RejectAsync("Office", mine.Id, mine.Version, "  ", default));
        var rejected = await Service().RejectAsync("Office", mine.Id, mine.Version, "No receipt date", default);
        Assert.Equal("Rejected", rejected.Status); Assert.Equal("No receipt date", rejected.DecisionNote);
    }

    [Fact]
    public async Task A_stale_version_is_refused_so_two_admins_cannot_both_decide()
    {
        var mine = await Submit();
        await Service().ApproveAsync("Office", mine.Id, mine.Version, null, null, null, default);
        await Assert.ThrowsAsync<ExpenseConflictException>(() => Service().RejectAsync("Office 2", mine.Id, mine.Version, "No", default));
    }

    [Fact]
    public async Task Only_an_approved_company_expense_the_employee_paid_is_marked_reimbursed_and_not_before_it_was_paid()
    {
        var owed = await Submit();
        await Assert.ThrowsAsync<ExpenseConflictException>(() => Service().MarkReimbursedAsync("Office", owed.Id, owed.Version, new(2026, 12, 1), default));
        owed = await Service().ApproveAsync("Office", owed.Id, owed.Version, null, null, null, default);
        await Assert.ThrowsAsync<ValidationException>(() => Service().MarkReimbursedAsync("Office", owed.Id, owed.Version, new(2026, 10, 13), default));
        await Assert.ThrowsAsync<ValidationException>(() => Service().MarkReimbursedAsync("Office", owed.Id, owed.Version, new(2026, 12, 20), default));
        var paid = await Service().MarkReimbursedAsync("Office", owed.Id, owed.Version, new(2026, 12, 1), default);
        Assert.Equal("Reimbursed", paid.Status); Assert.Equal(new DateOnly(2026, 12, 1), paid.ReimbursedOn);

        var companyPaid = await Submit(Input(paidBy: ExpensePaidBy.Company));
        companyPaid = await Service().ApproveAsync("Office", companyPaid.Id, companyPaid.Version, null, null, null, default);
        await Assert.ThrowsAsync<ExpenseConflictException>(() => Service().MarkReimbursedAsync("Office", companyPaid.Id, companyPaid.Version, new(2026, 12, 1), default));
    }

    [Fact]
    public async Task A_decision_can_be_reopened_with_a_reason_but_a_reimbursed_expense_stays_paid()
    {
        var mine = await Submit();
        var approved = await Service().ApproveAsync("Office", mine.Id, mine.Version, null, null, null, default);
        await Assert.ThrowsAsync<ValidationException>(() => Service().ReopenAsync("Office", approved.Id, approved.Version, null, default));
        var reopened = await Service().ReopenAsync("Office", approved.Id, approved.Version, "Wrong amount", default);
        Assert.Equal("Submitted", reopened.Status); Assert.Null(reopened.DecidedByName);
        var fixedUp = await Service().UpdateAsync("Office", reopened.Id, reopened.Version, Input(amount: 11m), [], default);
        Assert.Equal(11m, fixedUp.AmountGross);

        var again = await Service().ApproveAsync("Office", fixedUp.Id, fixedUp.Version, null, null, null, default);
        var paid = await Service().MarkReimbursedAsync("Office", again.Id, again.Version, new(2026, 12, 1), default);
        await Assert.ThrowsAsync<ExpenseConflictException>(() => Service().ReopenAsync("Office", paid.Id, paid.Version, "Typo", default));
    }

    // ---- Admin-added ----

    [Fact]
    public async Task An_admin_adds_an_approved_expense_for_an_employee_or_for_the_company_itself()
    {
        var forMika = await Service().CreateAsync("Office", Mika.EmployeeId, Input(), [], default);
        Assert.Equal("Approved", forMika.Status); Assert.Equal("Mika Laine", forMika.EmployeeName); Assert.True(forMika.Reimbursable);

        var company = await Service().CreateAsync("Office", null, Input(paidBy: ExpensePaidBy.Employee), [], default);
        Assert.Null(company.EmployeeId); Assert.Equal("Company", company.PaidBy); Assert.False(company.Reimbursable);

        await Assert.ThrowsAsync<ValidationException>(() => Service().CreateAsync("Office", null, Input(kind: ExpenseKind.Personal), [], default));
    }

    [Fact]
    public async Task A_linked_property_must_belong_to_the_chosen_customer()
    {
        var customer = new Company { Id = Guid.NewGuid(), Name = "Metehe Oy" };
        var other = new Branch { Id = Guid.NewGuid(), CompanyId = Guid.NewGuid(), Name = "Elsewhere" };
        var own = new Branch { Id = Guid.NewGuid(), CompanyId = customer.Id, Name = "Järvenpää" };
        companies.Setup(x => x.GetAsync(customer.Id, It.IsAny<CancellationToken>())).ReturnsAsync(customer);
        branches.Setup(x => x.GetAsync(other.Id, It.IsAny<CancellationToken>())).ReturnsAsync(other);
        branches.Setup(x => x.GetAsync(own.Id, It.IsAny<CancellationToken>())).ReturnsAsync(own);

        await Assert.ThrowsAsync<ValidationException>(() => Submit(Input() with { CompanyId = customer.Id, BranchId = other.Id }));
        var linked = await Submit(Input() with { CompanyId = customer.Id, BranchId = own.Id });
        Assert.Equal(own.Id, linked.BranchId);
    }

    // ---- Alerts ----

    [Fact]
    public async Task A_submitted_expense_tells_the_admins_who_spent_what_and_when()
    {
        var dto = await Submit();
        staffAlerts.Verify(x => x.SendAsync(OfficeAlerts.ExpenseSubmitted, dto.Id.ToString("N"),
            "Aino Korhonen: Microfibre cloths, 12.55 € paid 14 Oct 2026.", It.IsAny<CancellationToken>()), Times.Once);
        employeeAlerts.VerifyNoOtherCalls();
    }

    [Fact]
    public async Task The_employee_hears_each_decision_including_a_correction_and_a_rejection_reason()
    {
        var mine = await Submit();
        var approved = await Service().ApproveAsync("Office", mine.Id, mine.Version, ExpenseKind.Personal, null, null, default);
        employeeAlerts.Verify(x => x.SendAsync(Aino.EmployeeId, ExpenseService.DecidedAlert, It.IsAny<string>(),
            "Approved as a personal expense. Microfibre cloths, 12.55 € paid 14 Oct 2026.", It.IsAny<CancellationToken>()), Times.Once);

        var reopened = await Service().ReopenAsync("Office", approved.Id, approved.Version, "Check", default);
        await Service().RejectAsync("Office", reopened.Id, reopened.Version, "Not a work cost", default);
        employeeAlerts.Verify(x => x.SendAsync(Aino.EmployeeId, ExpenseService.DecidedAlert, It.IsAny<string>(),
            "Rejected: Not a work cost. Microfibre cloths, 12.55 € paid 14 Oct 2026.", It.IsAny<CancellationToken>()), Times.Once);
        // Two decisions, two events: their keys differ so the second is not taken for a repeat of the first.
        var keys = employeeAlerts.Invocations.Select(i => (string)i.Arguments[2]).ToArray();
        Assert.Equal(2, keys.Distinct().Count());
    }

    [Fact]
    public async Task An_expense_of_the_company_itself_alerts_no_employee()
    {
        await Service().CreateAsync("Office", null, Input(), [], default);
        employeeAlerts.VerifyNoOtherCalls();
        staffAlerts.VerifyNoOtherCalls();
    }

    private sealed class InMemoryExpenses : IExpenseRepository
    {
        private readonly Dictionary<Guid, Expense> rows = new();
        public Task<Expense?> GetAsync(Guid id, CancellationToken ct) => Task.FromResult(rows.TryGetValue(id, out var row) ? row : null);
        public Task<IReadOnlyList<Expense>> ListAsync(ExpenseQuery query, CancellationToken ct)
        {
            IEnumerable<Expense> q = rows.Values;
            if (query.EmployeeId is { } employee) q = q.Where(x => x.EmployeeId == employee);
            if (query.Status is { } status) q = q.Where(x => x.Status == status);
            IReadOnlyList<Expense> page = q.OrderByDescending(x => x.PaidOn).Skip(query.Skip).Take(query.Take).ToList();
            return Task.FromResult(page);
        }
        public Task SaveAsync(Expense expense, CancellationToken ct) { expense.Version = Guid.NewGuid(); rows[expense.Id] = expense; return Task.CompletedTask; }
        public Task DeleteAsync(Guid id, CancellationToken ct) { rows.Remove(id); return Task.CompletedTask; }
    }

    private sealed class FakeReceipts : IExpenseReceiptStore
    {
        private readonly Dictionary<(Guid, Guid), byte[]> stored = new();
        public bool Has(Guid expenseId, Guid receiptId) => stored.ContainsKey((expenseId, receiptId));
        public Task SaveAsync(Guid expenseId, ExpenseReceipt receipt, byte[] content, CancellationToken ct) { stored[(expenseId, receipt.Id)] = content; return Task.CompletedTask; }
        public Task<byte[]?> ReadAsync(Guid expenseId, ExpenseReceipt receipt, CancellationToken ct) =>
            Task.FromResult(stored.TryGetValue((expenseId, receipt.Id), out var bytes) ? bytes : null);
        public Task DeleteAsync(Guid expenseId, ExpenseReceipt receipt) { stored.Remove((expenseId, receipt.Id)); return Task.CompletedTask; }
    }
}
