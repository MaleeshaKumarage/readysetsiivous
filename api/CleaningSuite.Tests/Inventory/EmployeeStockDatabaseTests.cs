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

// Counted items: taking adds, using and returning subtract, and a handover moves the count once the receiver confirms.
public sealed class EmployeeStockDatabaseTests(InventoryAcknowledgmentDatabaseFixture fixture) : IClassFixture<InventoryAcknowledgmentDatabaseFixture>
{
    private sealed class FixedClock : TimeProvider { public DateTimeOffset Now = new(2026, 12, 1, 8, 0, 0, TimeSpan.Zero); public override DateTimeOffset GetUtcNow() => Now = Now.AddMinutes(1); }
    private sealed record Setup(Func<(EmployeeStockService Stock, InventoryService Log)> Request, Employee Anna, Employee Ben, Employee Partner, Employee Gone,
        InventoryItem Linen, InventoryItem Spray, InventoryLocation Store)
    {
        public EmployeeStockService Stock => Request().Stock;
        public InventoryActor A => new(Anna.Id, "Anna Test");
        public InventoryActor B => new(Ben.Id, "Ben Test");
    }

    private async Task<Setup> Make(string? tenant = null)
    {
        var tenantId = tenant ?? "stock-" + Guid.NewGuid().ToString("N");
        Employee Person(string name, string role) => new() { FirstName = name, LastName = "Test", Role = role, KeycloakUserId = Guid.NewGuid().ToString() };
        var (anna, ben, partner, gone) = (Person("Anna", Employee.RoleEmployee), Person("Ben", Employee.RoleEmployee), Person("Pat", Employee.RolePartner), Person("Gone", Employee.RoleEmployee));
        gone.IsActive = false;
        var (linen, spray) = (new InventoryItem { Name = "Bed linen", Unit = "sets", IsCounted = true }, new InventoryItem { Name = "Spray", Unit = "bottle" });
        var store = new InventoryLocation { Name = "Main store" };
        await using (var db = fixture.Store.LightweightSession(tenantId)) { db.Store(anna, ben, partner, gone); db.Store(linen, spray); db.Store(store); await db.SaveChangesAsync(); }
        var clock = new FixedClock();
        var configuration = new ConfigurationBuilder().AddInMemoryCollection(new Dictionary<string, string?> { ["ConnectionStrings:DefaultConnection"] = fixture.Connection }).Build();
        // Each call gets its own session, as each web request does.
        (EmployeeStockService, InventoryService) Request()
        {
            var context = new Mock<ITenantContext>(); context.SetupGet(x => x.TenantId).Returns(tenantId);
            var session = new TenantSessionFactory(fixture.Store, context.Object);
            var stock = new EmployeeStockService(new PartnerStore(session), new ShiftWorkReservation(configuration, session), clock);
            var uploads = new Mock<IUploadContentValidator>(); uploads.Setup(x => x.ValidateServiceImage(It.IsAny<ReadOnlyMemory<byte>>())).Returns(".png");
            return (stock, new InventoryService(new InventoryRepository(session), Mock.Of<IInventoryFileStore>(), uploads.Object, clock, stock));
        }
        return new(Request, anna, ben, partner, gone, linen, spray, store);
    }

    private static Task Take(Setup s, int quantity, InventoryItem? item = null) =>
        s.Request().Log.RecordUsageAsync(s.A, s.Store.Id, (item ?? s.Linen).Id, quantity, null, [new byte[] { 1 }], default);
    private static async Task<int> Has(Setup s, InventoryActor who) => (await s.Stock.MineAsync(who, default)).Items.SingleOrDefault(x => x.ItemId == s.Linen.Id)?.Quantity ?? 0;

    [QualityCycleDatabaseFact]
    public async Task Taking_from_a_store_adds_and_using_or_returning_subtracts()
    {
        var s = await Make();
        await Take(s, 10); await Take(s, 2, s.Spray);
        var mine = await s.Stock.MineAsync(s.A, default);
        Assert.Equal(("Bed linen", "sets", 10), (Assert.Single(mine.Items).ItemName, mine.Items[0].Unit, mine.Items[0].Quantity));
        var used = await s.Stock.UseAsync(s.A, new(mine.Version, s.Linen.Id, 3, "Harbour 1"), default);
        Assert.Equal(7, used.Items[0].Quantity);
        // A repeated tap carries the old version and changes nothing.
        await Assert.ThrowsAsync<InventoryConflictException>(() => s.Stock.UseAsync(s.A, new(mine.Version, s.Linen.Id, 3), default));
        var back = await s.Stock.ReturnAsync(s.A, new(used.Version, s.Linen.Id, 2, s.Store.Id), default);
        Assert.Equal(5, back.Items[0].Quantity);
        await Assert.ThrowsAsync<ValidationException>(() => s.Stock.UseAsync(s.A, new(back.Version, s.Linen.Id, 6), default));
        await Assert.ThrowsAsync<ValidationException>(() => s.Stock.UseAsync(s.A, new(back.Version, s.Linen.Id, 0), default));
        await Assert.ThrowsAsync<ValidationException>(() => s.Stock.UseAsync(s.A, new(back.Version, s.Spray.Id, 1), default));
        Assert.Equal(new[] { "Returned 2", "Used 3", "Taken 10" }, (await s.Stock.HistoryAsync(s.Anna.Id, 50, default)).Select(x => $"{x.Kind} {x.Quantity}"));
        Assert.Equal(5, await Has(s, s.A));
    }

    [QualityCycleDatabaseFact]
    public async Task A_handover_moves_the_count_only_when_the_receiver_confirms()
    {
        var s = await Make(); await Take(s, 10);
        var mine = await s.Stock.MineAsync(s.A, default);
        var offered = await s.Stock.HandOverAsync(s.A, new(mine.Version, s.Linen.Id, 6, s.Ben.Id, "For Friday"), default);
        Assert.Equal((10, 6), (offered.Items[0].Quantity, offered.Items[0].Waiting));
        Assert.Equal(0, await Has(s, s.B));
        // Promised items cannot be used or given again.
        await Assert.ThrowsAsync<ValidationException>(() => s.Stock.UseAsync(s.A, new(offered.Version, s.Linen.Id, 5), default));
        var incoming = Assert.Single((await s.Stock.MineAsync(s.B, default)).Incoming);
        Assert.Equal(("Anna Test", 6, "For Friday"), (incoming.EmployeeName, incoming.Quantity, incoming.Note));
        // Only the receiver answers, and only the giver cancels.
        await Assert.ThrowsAsync<NotFoundException>(() => s.Stock.AnswerAsync(s.A, incoming.Id, new(incoming.Version, true), default));
        await Assert.ThrowsAsync<NotFoundException>(() => s.Stock.CancelAsync(s.B, incoming.Id, incoming.Version, default));
        var got = await s.Stock.AnswerAsync(s.B, incoming.Id, new(incoming.Version, true), default);
        Assert.Equal(6, got.Items[0].Quantity); Assert.Empty(got.Incoming);
        Assert.Equal(4, await Has(s, s.A));
        await Assert.ThrowsAsync<InventoryConflictException>(() => s.Stock.AnswerAsync(s.B, incoming.Id, new(incoming.Version, true), default));
        Assert.Equal(6, await Has(s, s.B));
    }

    [QualityCycleDatabaseFact]
    public async Task A_declined_or_cancelled_handover_leaves_the_items_with_the_giver()
    {
        var s = await Make(); await Take(s, 4);
        var first = await s.Stock.HandOverAsync(s.A, new((await s.Stock.MineAsync(s.A, default)).Version, s.Linen.Id, 4, s.Ben.Id), default);
        await s.Stock.AnswerAsync(s.B, first.Outgoing[0].Id, new(first.Outgoing[0].Version, false), default);
        var again = await s.Stock.HandOverAsync(s.A, new((await s.Stock.MineAsync(s.A, default)).Version, s.Linen.Id, 4, s.Ben.Id), default);
        var cancelled = await s.Stock.CancelAsync(s.A, again.Outgoing[0].Id, again.Outgoing[0].Version, default);
        Assert.Equal((4, 0), (cancelled.Items[0].Quantity, cancelled.Items[0].Waiting)); Assert.Empty(cancelled.Outgoing);
        Assert.Equal(new[] { "Cancelled", "Declined" }, cancelled.History.Where(x => x.Kind == "Handover").Select(x => x.Status));
        foreach (var id in new[] { s.Partner.Id, s.Gone.Id, s.Anna.Id })
            await Assert.ThrowsAsync<ValidationException>(() => s.Stock.HandOverAsync(s.A, new(cancelled.Version, s.Linen.Id, 1, id), default));
        Assert.Equal(["Ben Test"], (await s.Stock.ColleaguesAsync(s.A, default)).Select(x => x.Name));
    }

    [QualityCycleDatabaseFact]
    public async Task The_office_sees_everyone_corrects_a_count_and_settles_a_handover()
    {
        var s = await Make(); await Take(s, 10);
        var offered = await s.Stock.HandOverAsync(s.A, new((await s.Stock.MineAsync(s.A, default)).Version, s.Linen.Id, 6, s.Ben.Id), default);
        var all = await s.Stock.OverviewAsync(default);
        Assert.Equal(["Anna Test", "Ben Test"], all.People.Select(x => x.EmployeeName));
        Assert.Equal(["Bed linen"], all.Items.Select(x => x.Name));
        await Assert.ThrowsAsync<ValidationException>(() => s.Stock.SetAsync("Mika", s.Anna.Id, new(offered.Version, [new(s.Linen.Id, 5)], " "), default));
        var counted = await s.Stock.SetAsync("Mika", s.Anna.Id, new(offered.Version, [new(s.Linen.Id, 5)], "Counted at the store"), default);
        Assert.Equal(5, counted.Items[0].Quantity);
        var correction = (await s.Stock.HistoryAsync(s.Anna.Id, 50, default))[0];
        Assert.Equal(("Corrected", 10, 5, "Mika", "Counted at the store"), (correction.Kind, correction.Before, correction.Quantity, correction.AnsweredByName, correction.Note));
        // Six were promised but only five are left, so nothing moves.
        var waiting = Assert.Single(all.Waiting);
        await Assert.ThrowsAsync<InventoryConflictException>(() => s.Stock.SettleForAsync("Mika", waiting.Id, new(waiting.Version, true), default));
        Assert.Equal((5, 0), (await Has(s, s.A), await Has(s, s.B)));
        await s.Stock.SetAsync("Mika", s.Anna.Id, new(counted.Version, [new(s.Linen.Id, 8)], "Counted again"), default);
        var settled = await s.Stock.SettleForAsync("Mika", waiting.Id, new(waiting.Version, true), default);
        Assert.Empty(settled.Waiting); Assert.Equal((2, 6), (await Has(s, s.A), await Has(s, s.B)));
        // Someone deactivated stays on the list while they still have something.
        await s.Stock.SetAsync("Mika", s.Gone.Id, new(Guid.Empty, [new(s.Linen.Id, 1)], "Left with one"), default);
        Assert.Contains((await s.Stock.OverviewAsync(default)).People, x => x.EmployeeName == "Gone Test" && !x.IsActive);
        await Assert.ThrowsAsync<NotFoundException>(() => s.Stock.SetAsync("Mika", s.Partner.Id, new(Guid.Empty, [new(s.Linen.Id, 1)], "No"), default));
    }

    [QualityCycleDatabaseFact]
    public async Task Another_tenant_sees_nothing_and_two_answers_at_once_move_the_items_once()
    {
        var s = await Make(); await Take(s, 3);
        var other = await Make();
        Assert.All((await other.Stock.OverviewAsync(default)).People, x => Assert.Empty(x.Items));
        var offered = (await s.Stock.HandOverAsync(s.A, new((await s.Stock.MineAsync(s.A, default)).Version, s.Linen.Id, 3, s.Ben.Id), default)).Outgoing[0];
        await Assert.ThrowsAsync<NotFoundException>(() => other.Stock.SettleForAsync("Mika", offered.Id, new(offered.Version, true), default));
        var results = await Task.WhenAll(Enumerable.Range(0, 2).Select(async _ => { try { await s.Stock.AnswerAsync(s.B, offered.Id, new(offered.Version, true), default); return true; } catch (InventoryConflictException) { return false; } }));
        Assert.Single(results, x => x);
        Assert.Equal((0, 3), (await Has(s, s.A), await Has(s, s.B)));
    }
}
