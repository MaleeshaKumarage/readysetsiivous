using System;
using System.Collections.Generic;
using System.Threading;
using System.Threading.Tasks;
using CleaningSuite.Application.Common;
using CleaningSuite.Application.Companies;
using CleaningSuite.Application.Invoicing;
using CleaningSuite.Application.Shifts;
using CleaningSuite.Application.Tenants;
using CleaningSuite.Domain.Companies;
using CleaningSuite.Domain.Invoicing;
using CleaningSuite.Domain.Shifts;
using CleaningSuite.Domain.Tenants;
using Moq;
using Xunit;

namespace CleaningSuite.Tests.Shifts;

/// <summary>The visit price dialog starts from the price the visit is billed at, not from zero.</summary>
public class VisitPriceTests
{
    private readonly Guid _shiftId = Guid.NewGuid();
    private readonly Guid _branchId = Guid.NewGuid();
    private readonly Mock<IShiftRepository> _shifts = new();
    private readonly Mock<IShiftBillingRepository> _billing = new();
    private readonly Mock<IInvoiceRepository> _invoices = new();
    private readonly Mock<ITenantProfileRepository> _profiles = new();
    private readonly Mock<ITenantContext> _tenant = new();
    private readonly Mock<IShiftWorkReservation> _reservation = new();
    private readonly Mock<IBranchRepository> _branches = new();
    // 21:30 UTC on 31 Dec is already 1 Jan in Helsinki, so the visit's local date decides the price version.
    private static readonly DateTime Visit = new(2026, 12, 31, 22, 30, 0, DateTimeKind.Utc);

    public VisitPriceTests()
    {
        _billing.Setup(b => b.GetAsync(_shiftId, It.IsAny<CancellationToken>())).ReturnsAsync((ShiftBillingProfile?)null);
        _tenant.SetupGet(t => t.TenantId).Returns("readysetsiivous");
        _profiles.Setup(p => p.GetAsync("readysetsiivous", It.IsAny<CancellationToken>()))
            .ReturnsAsync(new TenantProfile { TimeZoneId = "Europe/Helsinki" });
        _branches.Setup(b => b.GetAsync(_branchId, It.IsAny<CancellationToken>())).ReturnsAsync(new Branch
        {
            Id = _branchId,
            PriceVersions =
            [
                new(new DateOnly(2026, 1, 1), "PerOccurrence", 80m, 25.5m, 120),
                new(new DateOnly(2027, 1, 1), "PerOccurrence", 95m, 25.5m, 120),
            ],
        });
    }

    private Shift Shift(Action<Shift>? setup = null)
    {
        var shift = new Shift
        {
            Id = _shiftId, BranchId = _branchId, Name = "Cleaning", IsActive = true,
            Schedule = new ShiftSchedule { Type = ShiftScheduleType.OneTime, OneTimeDate = new DateTime(2027, 1, 1), OneTimeStart = new TimeSpan(0, 30, 0), OneTimeEnd = new TimeSpan(2, 30, 0) },
        };
        setup?.Invoke(shift);
        _shifts.Setup(s => s.GetAsync(_shiftId, It.IsAny<CancellationToken>())).ReturnsAsync(shift);
        return shift;
    }

    private ShiftBillingSettingsService Service() => new(_shifts.Object, _billing.Object, _invoices.Object,
        _profiles.Object, _tenant.Object, _reservation.Object, _branches.Object);

    [Fact]
    public async Task Work_order_with_its_own_per_visit_price_returns_that_price()
    {
        Shift(s => s.SetContractPrice(ShiftPricingMode.PerVisit, 120m, 25.5m));

        var result = await Service().GetAsync(_shiftId, CancellationToken.None, Visit);

        Assert.Equal(new VisitPrice("PerOccurrence", 120m, 25.5m, false), result.VisitPrice);
        Assert.Empty(result.Plans);
    }

    [Fact]
    public async Task Work_order_with_a_monthly_fee_returns_the_monthly_mode()
    {
        Shift(s => s.SetContractPrice(ShiftPricingMode.Monthly, 900m, 25.5m));

        var result = await Service().GetAsync(_shiftId, CancellationToken.None, Visit);

        Assert.Equal("Monthly", result.VisitPrice!.Mode);
    }

    [Fact]
    public async Task Visit_priced_from_property_history_uses_the_version_on_its_local_date()
    {
        Shift();

        var result = await Service().GetAsync(_shiftId, CancellationToken.None, Visit);

        Assert.Equal(new VisitPrice("PerOccurrence", 95m, 25.5m, false), result.VisitPrice);
    }

    [Fact]
    public async Task Pinned_branch_price_version_is_the_visit_price()
    {
        Shift();
        _billing.Setup(b => b.GetAsync(_shiftId, It.IsAny<CancellationToken>()))
            .ReturnsAsync(new ShiftBillingProfile { Id = _shiftId, ShiftId = _shiftId, BranchPriceEffectiveFrom = new DateOnly(2026, 1, 1) });

        var result = await Service().GetAsync(_shiftId, CancellationToken.None, Visit);

        Assert.Equal(80m, result.VisitPrice!.RateNet);
    }

    [Fact]
    public async Task Saved_visit_override_wins_over_the_plan()
    {
        Shift(s => s.SetContractPrice(ShiftPricingMode.PerVisit, 120m, 25.5m));
        _billing.Setup(b => b.GetAsync(_shiftId, It.IsAny<CancellationToken>()))
            .ReturnsAsync(new ShiftBillingProfile { Id = _shiftId, ShiftId = _shiftId, Overrides = [new(Visit, 140m, "Extra rooms")] });

        var result = await Service().GetAsync(_shiftId, CancellationToken.None, Visit);

        Assert.Equal(new VisitPrice("PerOccurrence", 140m, 25.5m, true), result.VisitPrice);
    }

    [Fact]
    public async Task Missing_pinned_version_leaves_no_visit_price_instead_of_failing()
    {
        Shift();
        _billing.Setup(b => b.GetAsync(_shiftId, It.IsAny<CancellationToken>()))
            .ReturnsAsync(new ShiftBillingProfile { Id = _shiftId, ShiftId = _shiftId, BranchPriceEffectiveFrom = new DateOnly(2025, 6, 1) });

        var result = await Service().GetAsync(_shiftId, CancellationToken.None, Visit);

        Assert.Null(result.VisitPrice);
    }

    [Fact]
    public async Task Partner_visit_and_request_without_a_visit_have_no_visit_price()
    {
        Shift(s => s.PartnerRequestId = Guid.NewGuid());
        Assert.Null((await Service().GetAsync(_shiftId, CancellationToken.None, Visit)).VisitPrice);

        Shift(s => s.SetContractPrice(ShiftPricingMode.PerVisit, 120m, 25.5m));
        Assert.Null((await Service().GetAsync(_shiftId, CancellationToken.None)).VisitPrice);
    }
}
