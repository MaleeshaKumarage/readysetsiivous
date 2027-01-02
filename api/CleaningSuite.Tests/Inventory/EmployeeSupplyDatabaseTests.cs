using CleaningSuite.Application.Common;
using CleaningSuite.Application.Inventory;
using CleaningSuite.Application.Tenants;
using CleaningSuite.Domain.Employees;
using CleaningSuite.Domain.Inventory;
using CleaningSuite.Infrastructure.Persistence;
using CleaningSuite.Tests.QualityCycle;
using FluentValidation;
using Microsoft.Extensions.Configuration;
using Moq;

namespace CleaningSuite.Tests.Inventory;

// The office chooses who is tracked and for which items; the employee's weekly check asks for what is Low or Out.
public sealed class EmployeeSupplyDatabaseTests(InventoryAcknowledgmentDatabaseFixture fixture) : IClassFixture<InventoryAcknowledgmentDatabaseFixture>
{
    private sealed class FixedClock : TimeProvider { public DateTimeOffset Now = new(2026, 12, 1, 8, 0, 0, TimeSpan.Zero); public override DateTimeOffset GetUtcNow() => Now; }
    private sealed record Setup(EmployeeSupplyService Supplies, SupplyRequestService Requests, FixedClock Clock, Employee Anna, Employee Ben, Employee Partner,
        InventoryItem Cloths, InventoryItem Spray, InventoryItem Old, Func<Task<IReadOnlyList<SupplyRequestDto>>> Queue)
    {
        public InventoryActor AnnaActor => new(Anna.Id, "Anna Test");
    }

    private async Task<Setup> Make()
    {
        var tenantId = "supplies-" + Guid.NewGuid().ToString("N");
        Employee Person(string name, string role) => new() { FirstName = name, LastName = "Test", Role = role, KeycloakUserId = Guid.NewGuid().ToString() };
        var (anna, ben, partner) = (Person("Anna", Employee.RoleEmployee), Person("Ben", Employee.RoleEmployee), Person("Pat", Employee.RolePartner));
        var gone = Person("Gone", Employee.RoleEmployee); gone.IsActive = false;
        InventoryItem Item(string name, string unit, bool active = true) => new() { Name = name, Unit = unit, IsActive = active };
        var (cloths, spray, old) = (Item("Cloths", "pcs"), Item("Bathroom spray", "bottle"), Item("Old polish", "pcs", false));
        await using (var db = fixture.Store.LightweightSession(tenantId)) { db.Store(anna, ben, partner, gone); db.Store(cloths, spray, old); await db.SaveChangesAsync(); }

        var clock = new FixedClock();
        // Each call gets its own session, as each web request does.
        TenantSessionFactory Session() { var tenant = new Mock<ITenantContext>(); tenant.SetupGet(x => x.TenantId).Returns(tenantId); return new(fixture.Store, tenant.Object); }
        var session = Session();
        var configuration = new ConfigurationBuilder().AddInMemoryCollection(new Dictionary<string, string?> { ["ConnectionStrings:DefaultConnection"] = fixture.Connection }).Build();
        var supplies = new EmployeeSupplyService(new PartnerStore(session), new ShiftWorkReservation(configuration, session), clock);
        var requests = new SupplyRequestService(Mock.Of<IInventoryRepository>(), new SupplyRequestRepository(session), clock, supplies);
        return new(supplies, requests, clock, anna, ben, partner, cloths, spray, old, () => requests.ListForReviewAsync(null, 0, 50, default));
    }

    private static Task<EmployeeSuppliesDto> Track(Setup s) => s.Supplies.SetAsync(s.Anna.Id, new(Guid.Empty, true, [s.Cloths.Id, s.Spray.Id]), default);

    [QualityCycleDatabaseFact]
    public async Task Tracking_is_off_until_the_office_switches_it_on_with_items()
    {
        var s = await Make();
        var list = await s.Supplies.ListAsync(default);
        Assert.Equal(["Anna Test", "Ben Test"], list.Select(x => x.EmployeeName)); // no partner contractor, nobody inactive
        Assert.All(list, x => Assert.False(x.Tracked || x.CheckDue || x.CheckLate));
        Assert.False((await s.Supplies.MineAsync(s.AnnaActor, default)).Tracked);
        await Assert.ThrowsAsync<ValidationException>(() => s.Supplies.CheckAsync(s.AnnaActor, new(Guid.Empty, []), default));

        await Assert.ThrowsAsync<ValidationException>(() => s.Supplies.SetAsync(s.Anna.Id, new(Guid.Empty, true, []), default));
        await Assert.ThrowsAsync<ValidationException>(() => s.Supplies.SetAsync(s.Anna.Id, new(Guid.Empty, true, [s.Old.Id]), default));
        await Assert.ThrowsAsync<NotFoundException>(() => s.Supplies.SetAsync(s.Partner.Id, new(Guid.Empty, true, [s.Cloths.Id]), default));
        var tracked = await Track(s);
        Assert.Equal([("Cloths", "Enough"), ("Bathroom spray", "Enough")], tracked.Items.Select(x => (x.ItemName, x.Level)));
        Assert.Equal((true, false), (tracked.CheckDue, tracked.CheckLate));
        // Someone else's older copy cannot overwrite it.
        await Assert.ThrowsAsync<InventoryConflictException>(() => s.Supplies.SetAsync(s.Anna.Id, new(Guid.Empty, false, []), default));
    }

    [QualityCycleDatabaseFact]
    public async Task A_check_asks_once_for_what_is_low_or_out_and_a_delivery_sets_it_back_to_enough()
    {
        var s = await Make(); var tracked = await Track(s);
        var checkedOnce = await s.Supplies.CheckAsync(s.AnnaActor, new(tracked.Version, [new(s.Cloths.Id, "Enough"), new(s.Spray.Id, "Out", 2)]), default);
        Assert.Equal(("Out", "Requested"), (checkedOnce.Items[1].Level, checkedOnce.Items[1].Request)); Assert.False(checkedOnce.CheckDue);
        var request = Assert.Single(await s.Queue());
        Assert.Equal(("Anna Test", "Bathroom spray", "bottle", 2), (request.EmployeeName, request.Lines[0].ItemName, request.Lines[0].Unit, request.Lines[0].Quantity));

        // Still out next week, and now low on cloths: only the cloths are new.
        s.Clock.Now = s.Clock.Now.AddDays(7);
        Assert.True((await s.Supplies.MineAsync(s.AnnaActor, default)).CheckDue);
        var again = await s.Supplies.CheckAsync(s.AnnaActor, new(checkedOnce.Version, [new(s.Cloths.Id, "Low"), new(s.Spray.Id, "Out")]), default);
        var all = await s.Queue(); Assert.Equal(2, all.Count);
        Assert.Equal((s.Cloths.Id, 1), (all.First(x => x.Id != request.Id).Lines.Single().ItemId, all.First(x => x.Id != request.Id).Lines.Single().Quantity));

        var approved = await s.Requests.DecideAsync("Office", request.Id, request.Version, SupplyDecision.Approve, null, default);
        Assert.Equal("Approved", (await s.Supplies.MineAsync(s.AnnaActor, default)).Items[1].Request);
        await s.Requests.DecideAsync("Office", request.Id, approved.Version, SupplyDecision.Fulfil, null, default);
        var after = (await s.Supplies.ListAsync(default)).Single(x => x.EmployeeId == s.Anna.Id);
        Assert.Equal([("Low", "Requested"), ("Enough", null)], after.Items.Select(x => (x.Level, x.Request)));
        Assert.NotEqual(again.Version, after.Version);
    }

    [QualityCycleDatabaseFact]
    public async Task A_check_needs_an_answer_for_every_item_and_a_current_list()
    {
        var s = await Make(); var tracked = await Track(s);
        Task Check(Guid version, params SupplyLevelInput[] items) => s.Supplies.CheckAsync(s.AnnaActor, new(version, items), default);
        await Assert.ThrowsAsync<ValidationException>(() => Check(tracked.Version, new SupplyLevelInput(s.Cloths.Id, "Low")));
        await Assert.ThrowsAsync<ValidationException>(() => Check(tracked.Version, new(s.Cloths.Id, "Some"), new(s.Spray.Id, "Low")));
        await Assert.ThrowsAsync<ValidationException>(() => Check(tracked.Version, new(s.Cloths.Id, "Low", 0), new(s.Spray.Id, "Low")));
        await Assert.ThrowsAsync<ValidationException>(() => Check(tracked.Version, new(s.Cloths.Id, "Low"), new(s.Spray.Id, "Low"), new(s.Old.Id, "Low")));
        await Assert.ThrowsAsync<InventoryConflictException>(() => Check(Guid.NewGuid(), new(s.Cloths.Id, "Low"), new(s.Spray.Id, "Low")));
        Assert.Empty(await s.Queue());
    }

    [QualityCycleDatabaseFact]
    public async Task Two_weeks_without_a_check_is_late_and_switching_off_ends_the_reminders()
    {
        var s = await Make(); var tracked = await Track(s);
        s.Clock.Now = s.Clock.Now.AddDays(14);
        Assert.True((await s.Supplies.ListAsync(default)).Single(x => x.EmployeeId == s.Anna.Id).CheckLate);
        var off = await s.Supplies.SetAsync(s.Anna.Id, new(tracked.Version, false, [s.Cloths.Id]), default);
        Assert.Equal((false, false, false), (off.Tracked, off.CheckDue, off.CheckLate));
        // Switched on again later, the two weeks start over and the chosen items are still there.
        var on = await s.Supplies.SetAsync(s.Anna.Id, new(off.Version, true, off.Items.Select(x => x.ItemId).ToArray()), default);
        Assert.Equal((true, false, 1), (on.CheckDue, on.CheckLate, on.Items.Count));
    }
}
