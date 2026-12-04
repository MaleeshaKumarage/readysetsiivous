using CleaningSuite.Application.Common;
using CleaningSuite.Application.Companies;
using CleaningSuite.Application.Shifts;
using CleaningSuite.Application.Tenants;
using CleaningSuite.Domain.Companies;
using CleaningSuite.Domain.Partners;
using CleaningSuite.Domain.Shifts;
using CleaningSuite.Infrastructure.Persistence;
using FluentValidation;
using Marten;
using Fixture = CleaningSuite.Tests.Partners.BranchMainShiftDatabaseTests.Fixture;

namespace CleaningSuite.Tests.Shifts;

// Each company sets its own deep cleaning price. A visit freezes it when it becomes Deep, so a later price change only
// affects visits made Deep afterwards.
public class DeepCleaningPriceDatabaseTests
{
    private static AddBranchVisit OnDay(Fixture f, string start = "08:00", string end = "10:00", string? cleaningType = null) =>
        new(f.Branch.Id, Fixture.Day, Fixture.Day, start, end, null, null, false, cleaningType);

    private static async Task<CompanyDto> SetPrice(Fixture f, decimal? price)
    {
        using var session = f.Session();
        var result = await new CompanyHandlers.SetCompanyDeepCleaningPriceCommandHandler(new CompanyRepository(session))
            .Handle(new(f.Company.Id, price), default);
        f.Company.DeepCleaningPriceNet = result.DeepCleaningPriceNet;
        return result;
    }

    private static async Task<ShiftOccurrenceException> Stored(Fixture f, Guid visitId)
    {
        using var reader = f.Reader();
        return (await reader.LoadAsync<ShiftOccurrenceException>(visitId))!;
    }

    [QualityCycle.QualityCycleDatabaseFact]
    public async Task The_company_price_is_rounded_to_cents_refused_outside_0_to_10000_and_can_be_cleared()
    {
        using var f = await Fixture.Create();
        Assert.Equal(12.35m, (await SetPrice(f, 12.345m)).DeepCleaningPriceNet);
        await Assert.ThrowsAsync<ValidationException>(() => SetPrice(f, -1m));
        await Assert.ThrowsAsync<ValidationException>(() => SetPrice(f, 10000.01m));
        Assert.Null((await SetPrice(f, null)).DeepCleaningPriceNet);
    }

    [QualityCycle.QualityCycleDatabaseFact]
    public async Task A_visit_cannot_be_made_Deep_until_the_company_has_a_deep_cleaning_price()
    {
        using var f = await Fixture.Create();
        using (var session = f.Session())
        {
            var refused = await Assert.ThrowsAsync<ShiftConflictException>(() => f.Visits(session).Add(OnDay(f, cleaningType: "Deep"), default));
            Assert.Equal("Owner company has no deep cleaning price yet. Set it on the company's page under Deep cleaning price, then mark the visit Deep.", refused.Message);
        }
        BranchVisitDto normal;
        using (var session = f.Session()) normal = await f.Visits(session).Add(OnDay(f), default);
        using (var session = f.Session())
            await Assert.ThrowsAsync<ShiftConflictException>(() => f.Visits(session).SetCleaningType(normal.ShiftId, normal.Id, new("Deep"), default));
        Assert.Equal(CleaningTypes.Normal, (await Stored(f, normal.Id)).CleaningType);
    }

    [QualityCycle.QualityCycleDatabaseFact]
    public async Task A_Deep_visit_keeps_the_price_it_froze_and_becoming_Deep_again_freezes_the_current_price()
    {
        using var f = await Fixture.Create();
        await SetPrice(f, 15m);
        BranchVisitDto deep;
        using (var session = f.Session()) deep = await f.Visits(session).Add(OnDay(f, cleaningType: "Deep"), default);
        Assert.Equal(15m, (await Stored(f, deep.Id)).DeepSurchargeNet);

        await SetPrice(f, 20m);
        using (var session = f.Session()) await f.Visits(session).SetCleaningType(deep.ShiftId, deep.Id, new("Deep"), default);
        Assert.Equal(15m, (await Stored(f, deep.Id)).DeepSurchargeNet);

        using (var session = f.Session()) await f.Visits(session).SetCleaningType(deep.ShiftId, deep.Id, new("Normal"), default);
        var normal = await Stored(f, deep.Id);
        Assert.Equal((CleaningTypes.Normal, (decimal?)null), (normal.CleaningType, normal.DeepSurchargeNet));

        using (var session = f.Session()) await f.Visits(session).SetCleaningType(deep.ShiftId, deep.Id, new("Deep"), default);
        Assert.Equal(20m, (await Stored(f, deep.Id)).DeepSurchargeNet);
    }

    [QualityCycle.QualityCycleDatabaseFact]
    public async Task A_visit_of_a_recurring_work_order_can_be_made_Deep_by_its_start_and_keeps_it_when_moved()
    {
        using var f = await Fixture.Create();
        await SetPrice(f, 15m);
        var shift = Shift.Create(f.Company.Id, f.Branch.Id, "Daily office clean",
            new ShiftSchedule { Type = ShiftScheduleType.DailySameTime, DailyStart = TimeSpan.FromHours(8), DailyEnd = TimeSpan.FromHours(10) },
            null, Fixture.Day.ToDateTime(TimeOnly.MinValue), Fixture.Day.AddDays(6).ToDateTime(TimeOnly.MinValue));
        using (var writer = f.Store.LightweightSession(f.Tenant)) { writer.Store(shift); await writer.SaveChangesAsync(); }
        DateTime start;
        using (var session = f.Session())
        {
            var zone = TimeZoneInfo.FindSystemTimeZoneById("Europe/Helsinki");
            var roster = await new ShiftRepository(session).ResolveRosterAsync(shift, Fixture.DayStart, Fixture.DayStart.AddDays(1), zone, default);
            start = DateTime.SpecifyKind(Assert.Single(roster).Occurrence.StartUtc, DateTimeKind.Utc);
        }

        using (var session = f.Session())
        {
            var set = await f.Visits(session).SetScheduledVisitCleaningType(shift.Id, new(start, "Deep"), default);
            Assert.Equal("Deep", set.CleaningType);
            // A start that is not one of the work order's visits is refused.
            await Assert.ThrowsAsync<NotFoundException>(() => f.Visits(session).SetScheduledVisitCleaningType(shift.Id, new(start.AddMinutes(30), "Deep"), default));
        }
        using (var session = f.Session())
        {
            var lookup = await VisitCleaningLookup.LoadAsync(new ShiftRepository(session), [shift.Id], default);
            Assert.Equal(("Deep", (decimal?)15m), lookup.For(shift.Id, null, start));
        }

        // Moving the visit keeps its type: the choice is held under the generated start, and the move record points to it.
        var moved = ShiftOccurrenceException.Create(shift.Id, start, start.AddHours(3), start.AddHours(5), ShiftOccurrenceExceptionStatus.Moved, "Customer asked");
        using (var writer = f.Store.LightweightSession(f.Tenant)) { writer.Store(moved); await writer.SaveChangesAsync(); }
        await SetPrice(f, 25m);
        using (var session = f.Session())
            Assert.Equal("Deep", (await f.Visits(session).SetScheduledVisitCleaningType(shift.Id, new(moved.StartUtc, "Deep", moved.Id), default)).CleaningType);
        using (var session = f.Session())
        {
            var lookup = await VisitCleaningLookup.LoadAsync(new ShiftRepository(session), [shift.Id], default);
            Assert.Equal(("Deep", (decimal?)15m), lookup.For(shift.Id, null, start));
            Assert.Single(await new ShiftRepository(session).ListVisitCleaningChoicesAsync(shift.Id, default));
        }
    }

    [QualityCycle.QualityCycleDatabaseFact]
    public async Task A_partner_can_book_a_deep_clean_only_once_the_company_has_a_price_and_the_booking_freezes_it()
    {
        using var f = await Fixture.Create();
        using (var session = f.Session())
        {
            var refused = await Assert.ThrowsAsync<ShiftConflictException>(() => f.Service(session).Create(f.Partner.Id,
                new(Guid.NewGuid(), f.Branch.Id, Fixture.Day, Fixture.Day, "08:00", null, "Deep"), default));
            Assert.Contains("Ask the office", refused.Message);
        }
        await SetPrice(f, 15m);
        Guid requestId;
        using (var session = f.Session())
        {
            var request = await f.Service(session).Create(f.Partner.Id, new(Guid.NewGuid(), f.Branch.Id, Fixture.Day, Fixture.Day, "08:00", null, "Deep"), default);
            Assert.Equal(15m, request.DeepSurchargeNet);
            requestId = request.Id;
        }
        // The price changes after booking: the booking keeps 15, and so does its visit once accepted.
        await SetPrice(f, 25m);
        using (var session = f.Session())
        {
            var service = f.Service(session);
            var request = (await service.Requests(f.Admin.Id, true, f.Company.Id, default)).Single(x => x.Id == requestId);
            var offered = await service.Offer(f.Admin.Id, request.Id, new(request.Version, f.Cleaner.Id), default);
            await service.Accept(f.Cleaner.Id, offered.OfferId!.Value, new(offered.Version), default);
        }
        using var reader = f.Reader();
        var stored = await reader.LoadAsync<PartnerCleaningRequest>(requestId);
        Assert.Equal(15m, stored!.DeepSurchargeNet);
        var visit = Assert.Single(await reader.Query<ShiftOccurrenceException>().Where(x => x.PartnerRequestId == requestId).ToListAsync());
        Assert.Equal((CleaningTypes.Deep, (decimal?)15m), (visit.CleaningType, visit.DeepSurchargeNet));
    }
}
