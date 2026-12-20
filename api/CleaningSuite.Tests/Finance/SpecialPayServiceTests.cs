using CleaningSuite.Application.Common;
using CleaningSuite.Application.Employees;
using CleaningSuite.Application.Shifts;
using CleaningSuite.Application.Tenants;
using CleaningSuite.Domain.Employees;
using CleaningSuite.Domain.Shifts;
using CleaningSuite.Domain.Tenants;
using FluentValidation;
using Moq;

namespace CleaningSuite.Tests.Finance;

public class SpecialPayServiceTests
{
    private readonly Employee _aino = new() { Id = Guid.NewGuid(), FirstName = "Aino", PayRate = 16.5m };
    private readonly Employee _mika = new() { Id = Guid.NewGuid(), FirstName = "Mika", PayRate = 15m };
    private readonly Shift _shift = new() { Id = Guid.NewGuid(), Name = "Cleaning - Niemenkatu 7 A 28", IsActive = true };
    private readonly List<SpecialPayAgreement> _stored = [];
    private readonly List<ShiftOccurrenceException> _exceptions = [];
    private readonly SpecialPayService _service;

    public SpecialPayServiceTests()
    {
        var repo = new Mock<ISpecialPayRepository>();
        repo.Setup(x => x.ListForEmployeeAsync(It.IsAny<Guid>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync((Guid id, CancellationToken _) => _stored.Where(a => a.EmployeeId == id).ToList());
        repo.Setup(x => x.GetAsync(It.IsAny<Guid>(), It.IsAny<CancellationToken>())).ReturnsAsync((Guid id, CancellationToken _) => _stored.FirstOrDefault(a => a.Id == id));
        repo.Setup(x => x.SaveAsync(It.IsAny<SpecialPayAgreement>(), It.IsAny<CancellationToken>()))
            .Callback((SpecialPayAgreement a, CancellationToken _) => { if (!_stored.Contains(a)) _stored.Add(a); }).Returns(Task.CompletedTask);
        var employees = new Mock<IEmployeeRepository>();
        employees.Setup(x => x.GetByIdAsync(_aino.Id, It.IsAny<CancellationToken>())).ReturnsAsync(_aino);
        employees.Setup(x => x.GetByIdAsync(_mika.Id, It.IsAny<CancellationToken>())).ReturnsAsync(_mika);
        var shifts = new Mock<IShiftRepository>();
        shifts.Setup(x => x.GetAsync(_shift.Id, It.IsAny<CancellationToken>())).ReturnsAsync(_shift);
        shifts.Setup(x => x.ListOccurrenceExceptionsAsync(_shift.Id, It.IsAny<DateTime>(), It.IsAny<DateTime>(), It.IsAny<CancellationToken>())).ReturnsAsync(() => _exceptions);
        var profiles = new Mock<ITenantProfileRepository>();
        profiles.Setup(x => x.GetAsync("t", It.IsAny<CancellationToken>())).ReturnsAsync(new TenantProfile { TimeZoneId = "Europe/Helsinki" });
        var tenant = new Mock<ITenantContext>(); tenant.SetupGet(x => x.TenantId).Returns("t");
        _service = new(repo.Object, employees.Object, shifts.Object, profiles.Object, tenant.Object);
    }

    private Task<SpecialPayResponse> WorkOrder(DateOnly from, decimal? rate = 18m, decimal? extra = 10m, DateOnly? endsOn = null, Guid? employee = null) =>
        _service.CreateAsync(employee ?? _aino.Id, new(_shift.Id, null, from, endsOn, rate, extra, "Far location"), default);

    private static async Task<string> Refused(Func<Task> act) => (await Assert.ThrowsAsync<ValidationException>(act)).Errors.Single().ErrorMessage;

    [Fact]
    public async Task Work_order_agreement_is_saved_with_its_first_version_and_listed_with_the_work_order_name()
    {
        var created = await WorkOrder(new(2026, 12, 1));

        Assert.Equal(SpecialPayAgreement.ScopeWorkOrder, created.Scope);
        var version = Assert.Single(created.Versions);
        Assert.Equal((new DateOnly(2026, 12, 1), 18m, 10m, "Far location"), (version.EffectiveFrom, version.HourlyRateNet, version.ExtraPerVisitNet, version.Reason));
        var listed = Assert.Single(await _service.ListAsync(_aino.Id, default));
        Assert.Equal("Cleaning - Niemenkatu 7 A 28", listed.ShiftName);
        Assert.Empty(await _service.ListAsync(_mika.Id, default));
    }

    [Theory]
    [InlineData(null, null, "Far", "Enter an hourly rate, an extra per visit, or both.")]
    [InlineData(0, null, "Far", "The hourly rate must be more than zero.")]
    [InlineData(null, -1, "Far", "The extra per visit cannot be negative.")]
    [InlineData(null, 0, "Far", "An extra of zero changes nothing. Enter an amount or an hourly rate.")]
    [InlineData(18, null, "  ", "Give the reason for the special pay.")]
    public async Task Terms_without_a_rate_or_extra_or_reason_are_refused(int? rate, int? extra, string reason, string message)
    {
        var error = await Refused(() => _service.CreateAsync(_aino.Id, new(_shift.Id, null, new(2026, 12, 1), null, rate, extra, reason), default));
        Assert.Equal(message, error);
        Assert.Empty(_stored);
    }

    [Fact]
    public async Task Second_open_work_order_agreement_for_the_same_cleaner_is_refused_but_one_after_the_first_ended_is_allowed()
    {
        await WorkOrder(new(2026, 12, 1), endsOn: new(2026, 12, 31));

        Assert.Equal("This employee already has special pay for this work order. Change it from a date instead.",
            await Refused(() => WorkOrder(new(2026, 12, 15))));
        await WorkOrder(new(2027, 1, 1));
        await WorkOrder(new(2026, 12, 15), employee: _mika.Id);
        Assert.Equal(3, _stored.Count);
    }

    [Fact]
    public async Task Change_adds_a_version_from_its_date_and_never_rewrites_an_earlier_one()
    {
        var created = await WorkOrder(new(2026, 12, 1));

        var changed = await _service.ChangeAsync(_aino.Id, created.Id, new(new(2027, 1, 1), 20m, null, "Raised in January"), default);
        Assert.Equal([18m, 20m], changed.Versions.Select(v => v.HourlyRateNet!.Value).ToArray());
        Assert.Equal("A change starts on or after the latest one (2027-01-01).",
            await Refused(() => _service.ChangeAsync(_aino.Id, created.Id, new(new(2026, 12, 15), 19m, null, "Back-dated"), default)));
        var corrected = await _service.ChangeAsync(_aino.Id, created.Id, new(new(2027, 1, 1), 21m, null, "Typo"), default);
        Assert.Equal([18m, 21m], corrected.Versions.Select(v => v.HourlyRateNet!.Value).ToArray());
    }

    [Fact]
    public async Task End_date_closes_the_agreement_but_cannot_come_before_it_starts_or_before_its_latest_change()
    {
        var created = await WorkOrder(new(2026, 12, 1));
        await _service.ChangeAsync(_aino.Id, created.Id, new(new(2026, 12, 15), 20m, null, "Raised"), default);

        Assert.Equal("The end date cannot be before the latest change.",
            await Refused(() => _service.EndAsync(_aino.Id, created.Id, new(new(2026, 12, 10)), default)));
        var ended = await _service.EndAsync(_aino.Id, created.Id, new(new(2026, 12, 31)), default);
        Assert.Equal(new DateOnly(2026, 12, 31), ended.EndsOn);
        Assert.Equal("This agreement ended on 2026-12-31. Add a new one instead.",
            await Refused(() => _service.ChangeAsync(_aino.Id, created.Id, new(new(2027, 1, 5), 22m, null, "Late"), default)));
    }

    [Fact]
    public async Task Another_cleaners_agreement_reads_as_not_found()
    {
        var created = await WorkOrder(new(2026, 12, 1));

        await Assert.ThrowsAsync<NotFoundException>(() => _service.ChangeAsync(_mika.Id, created.Id, new(new(2027, 1, 1), 30m, null, "x"), default));
        await Assert.ThrowsAsync<NotFoundException>(() => _service.EndAsync(_mika.Id, created.Id, new(new(2027, 1, 1)), default));
        Assert.Equal(18m, _stored.Single().Versions.Single().HourlyRateNet);
    }

    [Fact]
    public async Task One_visit_agreement_keys_a_moved_visit_by_its_generated_start_and_reports_its_current_start()
    {
        var generated = new DateTime(2026, 12, 12, 14, 0, 0, DateTimeKind.Utc);
        var moved = new DateTime(2026, 12, 13, 9, 0, 0, DateTimeKind.Utc);
        _exceptions.Add(new ShiftOccurrenceException { ShiftId = _shift.Id, Status = ShiftOccurrenceExceptionStatus.Moved, OriginalStartUtc = generated, StartUtc = moved, EndUtc = moved.AddHours(2) });

        var created = await _service.CreateAsync(_aino.Id, new(_shift.Id, moved, null, null, null, 25m, "Covered at short notice"), default);

        var stored = _stored.Single();
        Assert.Equal(SpecialPayAgreement.ScopeVisit, stored.Scope);
        Assert.Equal(generated, stored.VisitOriginalStartUtc); Assert.Null(stored.VisitExceptionId);
        Assert.Equal(moved, created.VisitStartUtc);
        Assert.Equal(new DateOnly(2026, 12, 13), created.Versions.Single().EffectiveFrom);
        Assert.Equal("This visit already has special pay for this employee. Change it instead.",
            await Refused(() => _service.CreateAsync(_aino.Id, new(_shift.Id, moved, null, null, 18m, null, "Again"), default)));
        Assert.Equal("A one-visit agreement has no end date. Change it instead.",
            await Refused(() => _service.EndAsync(_aino.Id, created.Id, new(new(2026, 12, 31)), default)));
        var changed = await _service.ChangeAsync(_aino.Id, created.Id, new(null, null, 30m, "More"), default);
        Assert.Equal(30m, Assert.Single(changed.Versions).ExtraPerVisitNet);
    }

    [Fact]
    public void Visit_key_finds_an_extra_visit_by_its_record_and_a_generated_one_by_its_start()
    {
        var extraStart = new DateTime(2026, 12, 20, 8, 0, 0, DateTimeKind.Utc);
        var extra = new ShiftOccurrenceException { Status = ShiftOccurrenceExceptionStatus.Extra, StartUtc = extraStart, EndUtc = extraStart.AddHours(2) };
        var keyOf = VisitKey.Resolver([extra]);

        var extraKey = keyOf(extraStart);
        Assert.Equal(extra.Id, extraKey.ExceptionId);
        var plain = keyOf(new DateTime(2026, 12, 5, 8, 0, 0, DateTimeKind.Utc));
        Assert.Equal(new DateTime(2026, 12, 5, 8, 0, 0, DateTimeKind.Utc), plain.OriginalStartUtc);
        Assert.True(extraKey.Matches(new SpecialPayAgreement { Scope = SpecialPayAgreement.ScopeVisit, VisitExceptionId = extra.Id }));
        Assert.False(plain.Matches(new SpecialPayAgreement { Scope = SpecialPayAgreement.ScopeVisit, VisitExceptionId = extra.Id }));
    }
}
