using CleaningSuite.Domain.Partners;
using CleaningSuite.Application.Companies;
using CleaningSuite.Application.Employees;
using CleaningSuite.Application.Expenses;
using CleaningSuite.Application.Finance;
using CleaningSuite.Application.Invoicing;
using CleaningSuite.Application.QualityCycle;
using CleaningSuite.Application.Shifts;
using CleaningSuite.Application.Tenants;
using CleaningSuite.Domain.Companies;
using CleaningSuite.Domain.Employees;
using CleaningSuite.Domain.Expenses;
using CleaningSuite.Domain.Invoicing;
using CleaningSuite.Domain.QualityCycle;
using CleaningSuite.Domain.Shifts;
using CleaningSuite.Domain.Tenants;
using FluentValidation;
using Moq;

namespace CleaningSuite.Tests.Finance;

public class FinanceLedgerServiceTests
{
    // Fridays in October 2026, 16:00–18:00 Helsinki: 13:00 UTC until the 25 Oct change to standard time, 14:00 UTC after it.
    private static readonly int[] Fridays = [2, 9, 16, 23, 30];

    [Fact]
    public async Task Pay_is_scheduled_hours_times_profile_rate_whatever_time_was_actually_recorded()
    {
        var f = new Fixture();
        f.Pricing.Plans = [new("PerOccurrence", 80, 25.5m, new(2026, 10, 1))];
        foreach (var day in Fridays) f.Done(day, f.Aino, actualMinutes: 30);

        var ledger = await f.Service.MonthAsync(2026, 10, default);

        var branch = Assert.Single(Assert.Single(ledger.Companies).Branches);
        Assert.Equal(5, branch.Visits.Count);
        Assert.All(branch.Visits, v => { Assert.Equal(2, v.ScheduledHours); Assert.Equal(80, v.IncomeNet); });
        var worker = Assert.Single(branch.Visits[0].Workers);
        Assert.Equal(2, worker.PaidHours); Assert.Equal(16.5m, worker.Rate); Assert.Equal(33, worker.PayNet); Assert.Equal(8.25m, worker.PayVat);
        Assert.Equal(400, branch.IncomeNet); Assert.Equal(165, branch.PayNet); Assert.Equal(235, branch.ProfitNet);
        var person = Assert.Single(ledger.People);
        Assert.Equal("Aino Korhonen", person.Name); Assert.Equal(10, person.Hours); Assert.Equal(165, person.PayNet); Assert.Equal(206.25m, person.ToPay);
        Assert.Equal(400, ledger.IncomeNet); Assert.Equal(235, ledger.ProfitNet); Assert.Empty(ledger.Warnings);
    }

    // Expenses count in the month the payment was made. A receipt from September entered and approved in October stays in September.
    [Fact]
    public async Task Company_expenses_paid_in_the_month_come_off_profit_by_their_payment_date()
    {
        var f = new Fixture();
        foreach (var day in Fridays) f.Done(day, f.Aino);
        f.Expense(new(2026, 10, 14), 125.50m, 25.50m, 100m);
        f.Expense(new(2026, 9, 28), 62.75m, 12.75m, 50m);
        f.Expense(new(2026, 10, 3), 30m, 0, 30m, ExpenseKind.Personal, ExpensePaidBy.Employee, f.Mika);
        f.Expense(new(2026, 10, 5), 40m, 0, 40m, who: f.Mika, status: ExpenseStatus.Submitted);
        f.Expense(new(2026, 10, 6), 45m, 0, 45m, who: f.Mika, status: ExpenseStatus.Rejected);

        var october = await f.Service.MonthAsync(2026, 10, default);
        var september = await f.Service.MonthAsync(2026, 9, default);

        Assert.Equal(100m, october.ExpensesNet);
        Assert.Equal(october.ProfitNet - 100m, october.ProfitAfterExpensesNet);
        Assert.Equal(125.50m, Assert.Single(october.Expenses!).AmountGross);
        Assert.Equal(0m, october.ReimbursementsGross);
        Assert.Equal(50m, september.ExpensesNet);
        Assert.Equal(-50m, september.ProfitAfterExpensesNet);
    }

    [Fact]
    public async Task A_company_expense_the_employee_paid_is_owed_back_in_their_to_pay_even_without_work_that_month()
    {
        var f = new Fixture();
        f.Done(2, f.Aino);
        f.Expense(new(2026, 10, 7), 25.10m, 5.10m, 20m, ExpenseKind.Company, ExpensePaidBy.Employee, f.Aino);
        f.Expense(new(2026, 10, 8), 12.55m, 2.55m, 10m, ExpenseKind.Company, ExpensePaidBy.Employee, f.Mika, ExpenseStatus.Reimbursed);

        var ledger = await f.Service.MonthAsync(2026, 10, default);

        var aino = ledger.People.Single(p => p.EmployeeId == f.Aino.Id);
        Assert.Equal(25.10m, aino.ReimbursementsGross);
        Assert.Equal(aino.PayNet + aino.PayVat + 25.10m, aino.ToPay);
        var mika = ledger.People.Single(p => p.EmployeeId == f.Mika.Id);
        Assert.Equal(0, mika.Shifts); Assert.Equal(12.55m, mika.ReimbursementsGross); Assert.Equal(12.55m, mika.ToPay);
        Assert.Equal(37.65m, ledger.ReimbursementsGross);
        Assert.Equal(ledger.PayNet + ledger.PayVat + 37.65m, ledger.ToPay);
        Assert.Equal(30m, ledger.ExpensesNet);
    }

    [Fact]
    public async Task Two_cleaners_on_one_visit_split_its_scheduled_hours_at_their_own_rates()
    {
        var f = new Fixture();
        f.Done(2, f.Aino); f.Done(2, f.Mika);

        var ledger = await f.Service.MonthAsync(2026, 10, default);

        var visit = Assert.Single(Assert.Single(ledger.Companies[0].Branches).Visits, v => v.Workers.Count > 0);
        Assert.Equal(2, visit.Workers.Count);
        var aino = visit.Workers.Single(w => w.EmployeeId == f.Aino.Id); var mika = visit.Workers.Single(w => w.EmployeeId == f.Mika.Id);
        Assert.Equal(1, aino.PaidHours); Assert.Equal(16.5m, aino.PayNet);
        Assert.Equal(1, mika.PaidHours); Assert.Equal(15, mika.PayNet);
        Assert.Equal(31.5m, ledger.PayNet);
    }

    [Fact]
    public async Task Missing_pay_rate_is_flagged_and_never_counted_as_a_zero_rate()
    {
        var f = new Fixture();
        f.Lea.PayRate = null;
        f.Done(2, f.Lea); f.Done(9, f.Aino);

        var ledger = await f.Service.MonthAsync(2026, 10, default);

        var branch = Assert.Single(ledger.Companies[0].Branches);
        var lea = branch.Visits.SelectMany(v => v.Workers).Single(w => w.EmployeeId == f.Lea.Id);
        Assert.Null(lea.Rate); Assert.Null(lea.PayNet); Assert.Null(lea.PayVat);
        Assert.Equal(1, branch.MissingRates); Assert.Equal(1, ledger.Companies[0].MissingRates);
        Assert.Equal(1, ledger.People.Single(p => p.EmployeeId == f.Lea.Id).MissingRates);
        var warning = Assert.Single(ledger.Warnings);
        Assert.Equal(FinanceLedgerService.WarningMissingRate, warning.Kind); Assert.Equal(f.Lea.Id, warning.EmployeeId);
        Assert.Equal(33, ledger.PayNet);
    }

    [Theory]
    [InlineData(5, 150)]
    [InlineData(4, 120)]
    public async Task Monthly_fee_is_location_income_as_invoiced_and_visits_carry_no_income_of_their_own(int completed, decimal income)
    {
        var f = new Fixture();
        f.Pricing.Plans = [new("Monthly", 150, 25.5m, new(2026, 10, 1))];
        foreach (var day in Fridays.Take(completed)) f.Done(day, f.Sara);

        var ledger = await f.Service.MonthAsync(2026, 10, default);

        var branch = Assert.Single(ledger.Companies[0].Branches);
        Assert.Equal(income, branch.IncomeNet);
        Assert.Equal("Monthly", Assert.Single(branch.IncomeLines).PricingMode);
        Assert.All(branch.Visits.Where(v => v.Completed), v => { Assert.True(v.InMonthlyFee); Assert.Null(v.IncomeNet); });
        Assert.Equal(completed * 34m, branch.PayNet);
        Assert.Equal(income - completed * 34m, branch.ProfitNet);
    }

    [Theory]
    [InlineData(ShiftOccurrenceExceptionStatus.CompanyCancelled)]
    [InlineData(ShiftOccurrenceExceptionStatus.CustomerCancelled)]
    public async Task A_cancelled_visit_still_counts_as_scheduled_so_the_monthly_fee_is_shared_with_it(ShiftOccurrenceExceptionStatus status)
    {
        // Five Fridays, one cancelled and four done: 150 x 4/5 = 120, not 150 x 4/4.
        var f = new Fixture();
        f.Pricing.Plans = [new("Monthly", 150, 25.5m, new(2026, 10, 1))];
        f.Cancel(Fridays[4], status);
        foreach (var day in Fridays.Take(4)) f.Done(day, f.Sara);

        var ledger = await f.Service.MonthAsync(2026, 10, default);

        var branch = Assert.Single(ledger.Companies[0].Branches);
        Assert.Equal(120, branch.IncomeNet);
        Assert.Contains("4/5 completed visits", Assert.Single(branch.IncomeLines).Description);
        Assert.Equal(4, branch.Visits.Count);
        Assert.Equal(4 * 34m, branch.PayNet);
    }

    [Fact]
    public async Task A_cancelled_visit_earns_nothing_and_changes_nothing_for_per_visit_pricing()
    {
        var f = new Fixture();
        f.Cancel(Fridays[4], ShiftOccurrenceExceptionStatus.CompanyCancelled);
        foreach (var day in Fridays.Take(4)) f.Done(day, f.Sara);

        var ledger = await f.Service.MonthAsync(2026, 10, default);

        Assert.Equal(4 * 80m, Assert.Single(ledger.Companies[0].Branches).IncomeNet);
    }

    [Fact]
    public async Task Pay_rate_change_applies_only_to_work_completed_after_it()
    {
        var f = new Fixture();
        foreach (var day in Fridays) f.Done(day, f.Aino);
        f.Aino.SetPayRate(20, new DateTime(2026, 10, 20, 0, 0, 0, DateTimeKind.Utc));

        var ledger = await f.Service.MonthAsync(2026, 10, default);

        var rates = ledger.People.Single().Lines.Select(l => l.Rate).ToArray();
        Assert.Equal([16.5m, 16.5m, 16.5m, 20m, 20m], rates);
        Assert.Equal(3 * 33 + 2 * 40, ledger.PayNet);
    }

    [Fact]
    public async Task Pay_vat_comes_from_the_tenant_setting()
    {
        var f = new Fixture();
        f.Profile.PayVatRatePercent = 0;
        f.Done(2, f.Aino);

        var ledger = await f.Service.MonthAsync(2026, 10, default);

        Assert.Equal(0, ledger.PayVatRatePercent); Assert.Equal(0, ledger.PayVat); Assert.Equal(33, ledger.ToPay);
    }

    [Fact]
    public async Task Visit_without_a_submitted_checklist_is_open_and_earns_and_pays_nothing()
    {
        var f = new Fixture();
        f.Pricing.Plans = [new("PerOccurrence", 80, 25.5m, new(2026, 10, 1))];
        foreach (var day in Fridays.Take(4)) f.Done(day, f.Aino);
        f.Forms.Add(new QualityCycleForm { ShiftId = f.Shift.Id, EmployeeId = f.Aino.Id, EmployeeName = "Aino", IsSubmitted = false,
            ShiftOccurrenceUtc = Fixture.Start(30), StartedAtUtc = Fixture.Start(30) });

        var ledger = await f.Service.MonthAsync(2026, 10, default);

        var branch = Assert.Single(ledger.Companies[0].Branches);
        Assert.Equal(4, branch.CompletedVisits); Assert.Equal(1, branch.OpenVisits);
        var open = branch.Visits.Single(v => !v.Completed);
        Assert.Empty(open.Workers); Assert.Null(open.IncomeNet);
        Assert.Equal(320, branch.IncomeNet); Assert.Equal(132, branch.PayNet);
    }

    [Fact]
    public async Task Location_without_a_price_still_shows_pay_and_warns_that_income_is_missing()
    {
        var f = new Fixture();
        f.Pricing.Plans = [];
        f.Done(2, f.Aino);

        var ledger = await f.Service.MonthAsync(2026, 10, default);

        var branch = Assert.Single(ledger.Companies[0].Branches);
        Assert.Equal(0, branch.IncomeNet); Assert.Equal(33, branch.PayNet); Assert.Equal(-33, branch.ProfitNet);
        Assert.Contains(ledger.Warnings, w => w.Kind == FinanceLedgerService.WarningMissingPrice && w.ShiftId == f.Shift.Id);
    }

    [Fact]
    public async Task Work_on_a_deleted_shift_is_ignored()
    {
        var f = new Fixture();
        f.Done(2, f.Aino);
        f.Forms[0].ShiftDeletedUtc = new DateTime(2026, 10, 5, 0, 0, 0, DateTimeKind.Utc);

        var ledger = await f.Service.MonthAsync(2026, 10, default);

        Assert.Empty(ledger.People); Assert.Equal(0, ledger.PayNet);
    }

    [Fact]
    public async Task Completed_deep_visit_earns_its_frozen_deep_price_on_top_of_the_visit_price_as_invoiced()
    {
        var f = new Fixture();
        f.Pricing.Plans = [new("PerOccurrence", 65, 25.5m, new(2026, 10, 1))];
        f.Done(2, f.Aino); f.Done(9, f.Aino);
        f.Cleaning.Add(new VisitCleaningChoice { ShiftId = f.Shift.Id, OriginalStartUtc = Fixture.Start(9), CleaningType = "Deep", DeepSurchargeNet = 40 });

        var ledger = await f.Service.MonthAsync(2026, 10, default);

        var branch = Assert.Single(ledger.Companies[0].Branches);
        Assert.Equal(65, branch.Visits.Single(v => v.StartUtc == Fixture.Start(2)).IncomeNet);
        Assert.Equal(105, branch.Visits.Single(v => v.StartUtc == Fixture.Start(9)).IncomeNet);
        var deep = Assert.Single(branch.IncomeLines, l => l.PricingMode == "DeepCleaning");
        Assert.Equal(40, deep.NetAmount);
        Assert.Equal(170, branch.IncomeNet);
    }

    [Fact]
    public async Task Completed_super_deep_visit_earns_its_frozen_super_deep_price_on_top_of_the_visit_price_as_invoiced()
    {
        var f = new Fixture();
        f.Pricing.Plans = [new("PerOccurrence", 65, 25.5m, new(2026, 10, 1))];
        f.Done(2, f.Aino); f.Done(9, f.Aino);
        f.Cleaning.Add(new VisitCleaningChoice { ShiftId = f.Shift.Id, OriginalStartUtc = Fixture.Start(9), CleaningType = "SuperDeep", DeepSurchargeNet = 70 });

        var ledger = await f.Service.MonthAsync(2026, 10, default);

        var branch = Assert.Single(ledger.Companies[0].Branches);
        Assert.Equal(135, branch.Visits.Single(v => v.StartUtc == Fixture.Start(9)).IncomeNet);
        var superDeep = Assert.Single(branch.IncomeLines, l => l.PricingMode == "SuperDeepCleaning");
        Assert.Equal(70, superDeep.NetAmount);
        Assert.DoesNotContain(branch.IncomeLines, l => l.PricingMode == "DeepCleaning");
        Assert.Equal(200, branch.IncomeNet);
    }

    [Fact]
    public async Task Deep_visit_that_is_not_completed_earns_no_deep_price()
    {
        var f = new Fixture();
        f.Pricing.Plans = [new("PerOccurrence", 65, 25.5m, new(2026, 10, 1))];
        f.Done(2, f.Aino);
        f.Cleaning.Add(new VisitCleaningChoice { ShiftId = f.Shift.Id, OriginalStartUtc = Fixture.Start(9), CleaningType = "Deep", DeepSurchargeNet = 40 });

        var ledger = await f.Service.MonthAsync(2026, 10, default);

        var branch = Assert.Single(ledger.Companies[0].Branches);
        Assert.DoesNotContain(branch.IncomeLines, l => l.PricingMode == "DeepCleaning");
        Assert.Equal(65, branch.IncomeNet);
    }

    [Fact]
    public async Task Work_order_special_pay_replaces_the_profile_rate_and_adds_its_extra_per_visit()
    {
        var f = new Fixture();
        f.Done(2, f.Aino);
        f.WorkOrderPay(f.Aino, new(2026, 10, 1), 18m, 10m);

        var ledger = await f.Service.MonthAsync(2026, 10, default);

        var worker = Assert.Single(ledger.Companies[0].Branches[0].Visits.SelectMany(v => v.Workers));
        Assert.Equal(18m, worker.Rate); Assert.Equal(16.5m, worker.ProfileRate); Assert.Equal(10m, worker.ExtraNet);
        Assert.Equal(46m, worker.PayNet); Assert.Equal(11.5m, worker.PayVat);
        Assert.Equal(13m, worker.SpecialPayNet); Assert.Equal(SpecialPayAgreement.ScopeWorkOrder, worker.SpecialPay); Assert.Equal("Far location", worker.SpecialPayReason);
        var line = Assert.Single(ledger.People[0].Lines);
        Assert.Equal(10m, line.ExtraNet); Assert.Equal(46m, line.PayNet); Assert.Equal(SpecialPayAgreement.ScopeWorkOrder, line.SpecialPay);
        Assert.Equal(13m, ledger.People[0].SpecialPayNet); Assert.Equal(13m, ledger.SpecialPayNet);
        Assert.Equal(46m, ledger.PayNet); Assert.Equal(80m - 46m, ledger.ProfitNet);
    }

    [Fact]
    public async Task One_visit_special_pay_wins_over_the_work_order_agreement_for_that_visit_only()
    {
        var f = new Fixture();
        f.Done(2, f.Aino); f.Done(9, f.Aino);
        f.WorkOrderPay(f.Aino, new(2026, 10, 1), 18m, 10m);
        f.VisitPay(f.Aino, 9, null, 25m);

        var ledger = await f.Service.MonthAsync(2026, 10, default);

        var lines = ledger.People[0].Lines;
        Assert.Equal(46m, lines.Single(l => l.StartUtc == Fixture.Start(2)).PayNet);
        var visit = lines.Single(l => l.StartUtc == Fixture.Start(9));
        Assert.Equal(16.5m, visit.Rate); Assert.Equal(58m, visit.PayNet); Assert.Equal(SpecialPayAgreement.ScopeVisit, visit.SpecialPay);
        Assert.Equal(25m, visit.SpecialPayNet);
    }

    [Fact]
    public async Task Extra_per_visit_goes_whole_to_its_cleaner_while_the_hours_are_split()
    {
        var f = new Fixture();
        f.Done(2, f.Aino); f.Done(2, f.Mika);
        f.WorkOrderPay(f.Aino, new(2026, 10, 1), null, 10m);

        var ledger = await f.Service.MonthAsync(2026, 10, default);

        var workers = Assert.Single(ledger.Companies[0].Branches[0].Visits, v => v.Workers.Count > 0).Workers;
        var aino = workers.Single(w => w.EmployeeId == f.Aino.Id); var mika = workers.Single(w => w.EmployeeId == f.Mika.Id);
        Assert.Equal(1m, aino.PaidHours); Assert.Equal(16.5m + 10m, aino.PayNet); Assert.Equal(10m, aino.SpecialPayNet);
        Assert.Equal(1m, mika.PaidHours); Assert.Equal(15m, mika.PayNet); Assert.Null(mika.SpecialPay); Assert.Equal(0m, mika.SpecialPayNet);
    }

    [Fact]
    public async Task Special_pay_applies_only_between_its_dates_and_a_change_keeps_earlier_visits_pay()
    {
        var f = new Fixture();
        foreach (var day in Fridays) f.Done(day, f.Aino);
        var agreement = f.WorkOrderPay(f.Aino, new(2026, 10, 5), 18m, null, endsOn: new(2026, 10, 25));
        agreement.Versions.Add(new(new(2026, 10, 15), 20m, null, "Raised", DateTime.UtcNow));

        var ledger = await f.Service.MonthAsync(2026, 10, default);

        // 2 Oct: before it starts; 9 Oct: first version; 16 and 23 Oct: the change; 30 Oct: after it ended.
        Assert.Equal([16.5m, 18m, 20m, 20m, 16.5m], ledger.People[0].Lines.Select(l => l.Rate!.Value).ToArray());
        Assert.Equal([null, "WorkOrder", "WorkOrder", "WorkOrder", null], ledger.People[0].Lines.Select(l => l.SpecialPay).ToArray());
    }

    [Fact]
    public async Task Special_pay_rate_covers_a_cleaner_without_a_profile_rate_and_another_cleaners_agreement_never_applies()
    {
        var f = new Fixture();
        f.Lea.PayRate = null;
        f.Done(2, f.Lea); f.Done(9, f.Aino);
        f.WorkOrderPay(f.Lea, new(2026, 10, 1), 19m, null);
        f.WorkOrderPay(f.Mika, new(2026, 10, 1), 30m, 50m);

        var ledger = await f.Service.MonthAsync(2026, 10, default);

        var lea = ledger.People.Single(p => p.EmployeeId == f.Lea.Id).Lines.Single();
        Assert.Equal(19m, lea.Rate); Assert.Equal(38m, lea.PayNet); Assert.Equal(19m * 2, lea.SpecialPayNet);
        Assert.DoesNotContain(ledger.Warnings, w => w.Kind == FinanceLedgerService.WarningMissingRate);
        var aino = ledger.People.Single(p => p.EmployeeId == f.Aino.Id).Lines.Single();
        Assert.Equal(33m, aino.PayNet); Assert.Null(aino.SpecialPay);
    }

    [Theory]
    [InlineData(1999, 12)] [InlineData(2026, 0)] [InlineData(2026, 13)]
    public async Task Month_outside_the_supported_range_is_rejected(int year, int month)
    {
        var f = new Fixture();
        await Assert.ThrowsAsync<ValidationException>(() => f.Service.MonthAsync(year, month, default));
    }

    [Fact]
    public async Task Key_jobs_are_listed_with_their_keys_and_change_no_total()
    {
        var f = new Fixture(); f.Done(2, f.Aino);
        var before = await f.Service.MonthAsync(2026, 10, default); f.KeyJob(5, f.Aino, "Pickup", ("4721-1", true), ("F-208", false));
        f.KeyJob(20, f.Mika, "Handover");
        f.KeyJobs.Add(new PartnerKeyRequest { CompanyId = f.Company.Id, BranchId = f.Branch.Id, Date = new(2026, 11, 1), AssignedEmployeeId = f.Aino.Id });

        var after = await f.Service.MonthAsync(2026, 10, default);
        var aino = after.People.Single(p => p.EmployeeId == f.Aino.Id); var job = Assert.Single(aino.KeyJobs!);
        Assert.Equal(("Company A Oy", "Location A1", "Pickup", new DateOnly(2026, 10, 5)), (job.CompanyName, job.BranchName, job.Kind, job.Date));
        Assert.Equal(["4721-1"], job.Keys); Assert.Equal(["F-208"], job.KeysNotMoved);
        Assert.Equal((1, 2m, 33m), (aino.Shifts, aino.Hours, aino.PayNet));
        // Mika only handled keys: listed, with nothing to pay and no missing-rate warning.
        var mika = after.People.Single(p => p.EmployeeId == f.Mika.Id);
        Assert.Equal((0, 0m, 0m, 0), (mika.Shifts, mika.PayNet, mika.ToPay, mika.MissingRates)); Assert.Single(mika.KeyJobs!);
        Assert.Equal((before.IncomeNet, before.PayNet, before.PayVat, before.ToPay, before.ProfitNet), (after.IncomeNet, after.PayNet, after.PayVat, after.ToPay, after.ProfitNet));
        Assert.Equal(before.Warnings, after.Warnings);
    }

    internal sealed class Fixture
    {
        public readonly Company Company = new() { Id = Guid.NewGuid(), Name = "Company A Oy" };
        public readonly Branch Branch;
        public readonly Shift Shift = new() { Id = Guid.NewGuid(), Name = "Weekly clean", IsActive = true, ValidFrom = new(2026, 10, 1),
            CreatedUtc = new(2026, 10, 1, 0, 0, 0, DateTimeKind.Utc),
            Schedule = new() { Type = ShiftScheduleType.Weekly, WeeklyDay = DayOfWeek.Friday, WeeklyStart = TimeSpan.FromHours(16), WeeklyEnd = TimeSpan.FromHours(18) } };
        public readonly ShiftBillingProfile Pricing = new() { Plans = [new("PerOccurrence", 80, 25.5m, new(2026, 10, 1))] };
        public readonly TenantProfile Profile = new() { TimeZoneId = "Europe/Helsinki" };
        public readonly Employee Aino = new() { Id = Guid.NewGuid(), FirstName = "Aino", LastName = "Korhonen", PayRate = 16.5m };
        public readonly Employee Mika = new() { Id = Guid.NewGuid(), FirstName = "Mika", LastName = "Laine", PayRate = 15m };
        public readonly Employee Sara = new() { Id = Guid.NewGuid(), FirstName = "Sara", LastName = "Niemi", PayRate = 17m };
        public readonly Employee Lea = new() { Id = Guid.NewGuid(), FirstName = "Lea", LastName = "Mäki", PayRate = 16.5m };
        public readonly List<QualityCycleForm> Forms = [];
        public readonly List<VisitCleaningChoice> Cleaning = [];
        public readonly List<SpecialPayAgreement> SpecialPay = [];
        public readonly List<Expense> Expenses = [];
        public readonly List<PartnerKeyRequest> KeyJobs = [];
        public readonly List<ShiftOccurrenceException> Exceptions = [];

        public void KeyJob(int day, Employee who, string kind, params (string Number, bool Moved)[] keys) => KeyJobs.Add(new PartnerKeyRequest
        {
            CompanyId = Company.Id, BranchId = Branch.Id, Kind = kind, Date = new(2026, 10, day), AssignedEmployeeId = who.Id, Status = PartnerKeyRequest.StatusCompleted,
            StartUtc = new(2026, 10, day, 9, 0, 0, DateTimeKind.Utc), EndUtc = new(2026, 10, day, 9, 20, 0, DateTimeKind.Utc),
            Keys = keys.Select(k => new KeyRequestKey(Guid.NewGuid(), k.Number, "Apartment", k.Moved)).ToList(),
        });

        public void Cancel(int day, ShiftOccurrenceExceptionStatus status) => Exceptions.Add(ShiftOccurrenceException.Create(Shift.Id, Start(day), Start(day),
            Start(day).AddHours(2), status, "Holiday"));

        public Expense Expense(DateOnly paidOn, decimal gross, decimal vat, decimal net, ExpenseKind kind = ExpenseKind.Company,
            ExpensePaidBy paidBy = ExpensePaidBy.Company, Employee? who = null, ExpenseStatus status = ExpenseStatus.Approved)
        {
            var expense = new Expense { PaidOn = paidOn, AmountGross = gross, VatAmount = vat, NetAmount = net, Kind = kind, PaidBy = paidBy,
                EmployeeId = who?.Id, EmployeeName = who is null ? null : $"{who.FirstName} {who.LastName}", Status = status,
                Category = ExpenseCategories.Supplies, Description = "Cloths" };
            Expenses.Add(expense); return expense;
        }

        public SpecialPayAgreement WorkOrderPay(Employee who, DateOnly from, decimal? rate, decimal? extra, DateOnly? endsOn = null)
        {
            var agreement = new SpecialPayAgreement { EmployeeId = who.Id, ShiftId = Shift.Id, EndsOn = endsOn,
                Versions = [new(from, rate, extra, "Far location", DateTime.UtcNow)] };
            SpecialPay.Add(agreement); return agreement;
        }

        public SpecialPayAgreement VisitPay(Employee who, int day, decimal? rate, decimal? extra)
        {
            var agreement = new SpecialPayAgreement { EmployeeId = who.Id, ShiftId = Shift.Id, Scope = SpecialPayAgreement.ScopeVisit,
                VisitOriginalStartUtc = Start(day), Versions = [new(new(2026, 10, day), rate, extra, "Covered at short notice", DateTime.UtcNow)] };
            SpecialPay.Add(agreement); return agreement;
        }
        public readonly FinanceLedgerService Service;

        public static DateTime Start(int day) => new(2026, 10, day, day > 25 ? 14 : 13, 0, 0, DateTimeKind.Utc);

        public void Done(int day, Employee employee, int actualMinutes = 120) => Forms.Add(new QualityCycleForm { ShiftId = Shift.Id,
            EmployeeId = employee.Id, EmployeeName = employee.FirstName, IsSubmitted = true, ShiftOccurrenceUtc = Start(day),
            StartedAtUtc = Start(day), EndedAtUtc = Start(day).AddMinutes(actualMinutes), SubmittedUtc = Start(day).AddMinutes(actualMinutes) });

        public Fixture()
        {
            Branch = new Branch { Id = Guid.NewGuid(), CompanyId = Company.Id, Name = "Location A1" };
            Shift.CompanyId = Company.Id; Shift.BranchId = Branch.Id; Pricing.Id = Shift.Id; Pricing.ShiftId = Shift.Id;
            var shifts = new Mock<IShiftRepository>();
            shifts.Setup(x => x.ListIncludingInactiveAsync(It.IsAny<CancellationToken>())).ReturnsAsync(() => new List<Shift> { Shift });
            shifts.Setup(x => x.ListOccurrenceExceptionsAsync(Shift.Id, It.IsAny<DateTime>(), It.IsAny<DateTime>(), It.IsAny<CancellationToken>())).ReturnsAsync(() => Exceptions.ToArray());
            shifts.Setup(x => x.ListVisitCleaningChoicesAsync(Shift.Id, It.IsAny<CancellationToken>())).ReturnsAsync(() => Cleaning);
            shifts.Setup(x => x.ListAssignmentHistoryAsync(Shift.Id, It.IsAny<CancellationToken>())).ReturnsAsync(Array.Empty<ShiftAssignment>());
            shifts.Setup(x => x.ListOccurrenceAssignmentsAsync(Shift.Id, It.IsAny<CancellationToken>())).ReturnsAsync(Array.Empty<ShiftOccurrenceAssignment>());
            var billing = new Mock<IShiftBillingRepository>(); billing.Setup(x => x.GetAsync(Shift.Id, It.IsAny<CancellationToken>())).ReturnsAsync(() => Pricing);
            var companies = new Mock<ICompanyRepository>(); companies.Setup(x => x.GetAsync(Company.Id, It.IsAny<CancellationToken>())).ReturnsAsync(Company);
            var branches = new Mock<IBranchRepository>(); branches.Setup(x => x.GetAsync(Branch.Id, It.IsAny<CancellationToken>())).ReturnsAsync(Branch);
            var forms = new Mock<IQualityCycleRepository>();
            forms.Setup(x => x.ListFormsAsync(Shift.Id, It.IsAny<DateTime?>(), It.IsAny<DateTime?>(), It.IsAny<CancellationToken>())).ReturnsAsync(() => Forms);
            var employees = new Mock<IEmployeeRepository>(); employees.Setup(x => x.ListAsync(true, It.IsAny<CancellationToken>())).ReturnsAsync(() => new List<Employee> { Aino, Mika, Sara, Lea });
            var profiles = new Mock<ITenantProfileRepository>(); profiles.Setup(x => x.GetAsync("test", It.IsAny<CancellationToken>())).ReturnsAsync(Profile);
            var tenant = new Mock<ITenantContext>(); tenant.SetupGet(x => x.TenantId).Returns("test");
            var specialPay = new Mock<ISpecialPayRepository>(); specialPay.Setup(x => x.ListAsync(It.IsAny<CancellationToken>())).ReturnsAsync(() => SpecialPay);
            var expenses = new Mock<IExpenseRepository>();
            expenses.Setup(x => x.ListAsync(It.IsAny<ExpenseQuery>(), It.IsAny<CancellationToken>())).ReturnsAsync((ExpenseQuery q, CancellationToken _) =>
                Expenses.Where(e => (q.PaidFrom is not { } from || e.PaidOn >= from) && (q.PaidTo is not { } to || e.PaidOn <= to)).ToList());
            var partners = new Mock<IPartnerInvoiceSource>();
            partners.Setup(x => x.ListCompanyAsync(It.IsAny<Guid>(), It.IsAny<CancellationToken>())).ReturnsAsync([]);
            partners.Setup(x => x.ListKeyJobsAsync(It.IsAny<DateOnly>(), It.IsAny<DateOnly>(), It.IsAny<CancellationToken>()))
                .ReturnsAsync((DateOnly a, DateOnly b, CancellationToken _) => KeyJobs.Where(k => k.Date >= a && k.Date <= b).ToList());
            Service = new(shifts.Object, billing.Object, companies.Object, branches.Object, forms.Object, employees.Object, profiles.Object, tenant.Object,
                partnerSource: partners.Object, specialPay: specialPay.Object, expenseRepository: expenses.Object);
        }
    }
}
