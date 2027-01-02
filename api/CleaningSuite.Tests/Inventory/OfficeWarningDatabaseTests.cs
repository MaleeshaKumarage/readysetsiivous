using CleaningSuite.Application.Inventory;
using CleaningSuite.Application.Tenants;
using CleaningSuite.Domain.Companies;
using CleaningSuite.Domain.Employees;
using CleaningSuite.Domain.Inventory;
using CleaningSuite.Domain.Partners;
using CleaningSuite.Domain.Shifts;
using CleaningSuite.Infrastructure.Persistence;
using CleaningSuite.Tests.QualityCycle;
using Moq;

namespace CleaningSuite.Tests.Inventory;

// Key and supply warnings for the Work queue, read from PostgreSQL. It is Tuesday 1 Dec 2026, 10:00 in Helsinki.
public sealed class OfficeWarningDatabaseTests(InventoryAcknowledgmentDatabaseFixture fixture) : IClassFixture<InventoryAcknowledgmentDatabaseFixture>
{
    private sealed class FixedClock : TimeProvider { public override DateTimeOffset GetUtcNow() => new(2026, 12, 1, 8, 0, 0, TimeSpan.Zero); }
    private readonly string tenantId = "warnings-" + Guid.NewGuid().ToString("N");
    private readonly Employee anna = Person("Anna"), ben = Person("Ben");
    private readonly Company company = Company.Create("1234567-8", "Synthetic homes");
    private int tag;

    private static Employee Person(string name) => new() { FirstName = name, LastName = "Test", Role = Employee.RoleEmployee, KeycloakUserId = Guid.NewGuid().ToString() };
    private Branch Flat(string name) => Branch.Create(company.Id, name, "Harbour 1");
    private ApartmentKey Key(Branch flat, string number, string place = ApartmentKey.Office, Employee? with = null, string opens = "Apartment")
    {
        var key = new ApartmentKey { CompanyId = company.Id, BranchId = flat.Id, TagNumber = ++tag, Opens = opens, Place = place,
            EmployeeId = with?.Id, EmployeeName = with is null ? null : $"{with.FirstName} {with.LastName}" };
        key.SetNumber(number);
        return key;
    }
    private object[] Visit(Branch flat, DateTime day, int hour, params Employee[] people)
    {
        var shift = Shift.Create(company.Id, flat.Id, "Clean " + flat.Name, new() { Type = ShiftScheduleType.OneTime, OneTimeDate = day, OneTimeStart = TimeSpan.FromHours(hour), OneTimeEnd = TimeSpan.FromHours(hour + 2) },
            null, new DateTime(2026, 11, 1), null);
        shift.CreatedUtc = new DateTime(2026, 11, 1, 0, 0, 0, DateTimeKind.Utc);
        return [shift, .. people.Select(x =>
        {
            var assignment = ShiftAssignment.Create(shift.Id, x.Id, null);
            assignment.AssignedAtUtc = new DateTime(2026, 11, 1, 0, 0, 0, DateTimeKind.Utc);
            return assignment;
        })];
    }

    private async Task<IReadOnlyList<OfficeWarning>> Read(params object[] documents)
    {
        await using (var db = fixture.Store.LightweightSession(tenantId)) { db.StoreObjects([anna, ben, company, .. documents]); await db.SaveChangesAsync(); }
        var tenant = new Mock<ITenantContext>(); tenant.SetupGet(x => x.TenantId).Returns(tenantId);
        using var session = new TenantSessionFactory(fixture.Store, tenant.Object);
        return await new OfficeWarningService(new PartnerStore(session), new ShiftRepository(session), new TenantProfileRepository(fixture.Store), tenant.Object, new FixedClock()).ListAsync(default);
    }

    private static readonly DateTime Today = new(2026, 12, 1), Tomorrow = new(2026, 12, 2);

    [QualityCycleDatabaseFact]
    public async Task A_visit_by_tomorrow_warns_when_nobody_on_it_has_a_door_key()
    {
        var (a, b, c, d, e, f) = (Flat("Flat A"), Flat("Flat B"), Flat("Flat C"), Flat("Flat D"), Flat("Flat E"), Flat("Flat F"));
        var warnings = await Read([a, b, c, d, e, f,
            Key(a, "A1"), Key(a, "A2", ApartmentKey.WithEmployee, ben), .. Visit(a, Tomorrow, 9, anna),
            Key(b, "B1", ApartmentKey.WithEmployee, ben), .. Visit(b, Tomorrow, 11, anna, ben), // Ben brings the key
            Key(c, "C1", ApartmentKey.WithCustomer), .. Visit(c, Tomorrow, 9, anna),            // the customer opens
            .. Visit(d, Tomorrow, 9, anna),                                                      // no keys registered
            Key(e, "E1"), .. Visit(e, Today, 8, anna), .. Visit(e, new(2026, 12, 3), 9, anna), .. Visit(e, Tomorrow, 9), // started already, too far off, nobody assigned
            Key(f, "F1", ApartmentKey.WithEmployee, anna, "Mailbox"), Key(f, "F2"), .. Visit(f, Today, 15, anna)]);

        Assert.Equal(["Anna Test has no key for Flat F", "Anna Test has no key for Flat A"], warnings.Select(x => x.Title));
        Assert.Equal("Visit today at 15:00. Key F2 is in the office.", warnings[0].Detail);
        Assert.Equal("Visit tomorrow at 09:00. Key A1 is in the office, A2 is with Ben Test.", warnings[1].Detail);
        Assert.All(warnings, x => Assert.Equal(OfficeWarningService.VisitWithoutKey, x.Kind));
    }

    [QualityCycleDatabaseFact]
    public async Task A_planned_pickup_for_the_employee_settles_the_visit_but_a_later_or_cancelled_one_does_not()
    {
        var (a, b, c) = (Flat("Flat A"), Flat("Flat B"), Flat("Flat C"));
        PartnerKeyRequest Pickup(Branch flat, DateOnly day, string status = PartnerKeyRequest.StatusRequested) =>
            new() { ClientRequestId = Guid.NewGuid(), CompanyId = company.Id, BranchId = flat.Id, Date = day, Status = status, AssignedEmployeeId = anna.Id };
        var warnings = await Read([a, b, c, Key(a, "1"), Key(b, "2"), Key(c, "3"),
            .. Visit(a, Tomorrow, 9, anna), .. Visit(b, Tomorrow, 10, anna), .. Visit(c, Tomorrow, 11, anna),
            Pickup(a, new(2026, 12, 2)), Pickup(b, new(2026, 12, 3)), Pickup(c, new(2026, 12, 2), PartnerKeyRequest.StatusCancelled)]);
        Assert.Equal(["Anna Test has no key for Flat B", "Anna Test has no key for Flat C"], warnings.Select(x => x.Title));
    }

    [QualityCycleDatabaseFact]
    public async Task Missing_keys_people_who_left_with_keys_and_supplies_that_are_out_are_listed_in_that_order()
    {
        var flat = Flat("Flat A"); var gone = Person("Gone"); gone.IsActive = false;
        var missing = Key(flat, "M1", ApartmentKey.Missing); missing.LastHolder = "Ben Test";
        var retired = Key(flat, "R1", ApartmentKey.Retired);
        InventoryItem Item(string name, bool active = true) => new() { Name = name, Unit = "pcs", IsActive = active };
        var (spray, cloths, old) = (Item("Spray"), Item("Cloths"), Item("Old polish", false));
        EmployeeSupplies Has(Employee who, bool tracked, params (InventoryItem Item, string Level)[] items) =>
            new() { Id = who.Id, Tracked = tracked, Items = items.Select(x => new EmployeeSupply(x.Item.Id, x.Item.Name, x.Item.Unit, x.Level)).ToList() };
        var warnings = await Read([flat, gone, missing, retired, Key(flat, "G1", ApartmentKey.WithEmployee, gone), Key(flat, "G2", ApartmentKey.WithEmployee, gone), Key(flat, "B1", ApartmentKey.WithEmployee, ben),
            spray, cloths, old, Has(anna, true, (spray, "Out"), (cloths, "Low"), (old, "Out")), Has(ben, false, (spray, "Out")), Has(gone, true, (spray, "Out")),
            new SupplyRequest { EmployeeId = anna.Id, EmployeeName = "Anna Test", Lines = [new(spray.Id, "Spray", "pcs", 1)], Status = SupplyRequestStatus.Approved }]);

        Assert.Equal([(OfficeWarningService.MissingKey, "Key M1 is missing", "Flat A, last with Ben Test"),
            (OfficeWarningService.LeaverWithKeys, "Gone Test left and still has 2 keys", "G1 (Flat A), G2 (Flat A)"),
            (OfficeWarningService.SupplyOut, "Anna Test is out of Spray", "Approved, not delivered yet")], warnings.Select(x => (x.Kind, x.Title, x.Detail)));
        Assert.Equal(["/admin/inventory/?tab=keys", "/admin/inventory/?tab=keys", "/admin/inventory/?tab=employee-supplies"], warnings.Select(x => x.Href));
    }

    [QualityCycleDatabaseFact]
    public async Task Nothing_to_act_on_gives_no_warnings() => Assert.Empty(await Read());
}
