using CleaningSuite.Application.Activity;
using CleaningSuite.Application.Common;
using CleaningSuite.Application.Companies;
using CleaningSuite.Application.Inventory;
using CleaningSuite.Application.Tenants;
using CleaningSuite.Domain.Activity;
using CleaningSuite.Domain.Companies;
using CleaningSuite.Domain.Employees;
using CleaningSuite.Domain.Inventory;
using CleaningSuite.Infrastructure.Persistence;
using CleaningSuite.Tests.QualityCycle;
using FluentValidation;
using Microsoft.Extensions.Configuration;
using Moq;

namespace CleaningSuite.Tests.Inventory;

public sealed class ApartmentKeyDatabaseTests(InventoryAcknowledgmentDatabaseFixture fixture) : IClassFixture<InventoryAcknowledgmentDatabaseFixture>
{
    private sealed record Seed(string Tenant, Company Company, Branch Flat, Branch Second, Employee Anna, Employee Partner);

    private async Task<Seed> SeedAsync()
    {
        var company = Company.Create("1234567-8", "Synthetic homes");
        var flat = Branch.Create(company.Id, "Harbour 1 A 2", "Harbour 1"); flat.PostalCode = "00100"; flat.City = "Helsinki";
        var second = Branch.Create(company.Id, "Harbour 1 A 3", "Harbour 1");
        var anna = new Employee { FirstName = "Anna", LastName = "Test", Role = Employee.RoleEmployee, KeycloakUserId = Guid.NewGuid().ToString() };
        var partner = new Employee { FirstName = "Pat", LastName = "Partner", Role = Employee.RolePartner, KeycloakUserId = Guid.NewGuid().ToString() };
        var seed = new Seed("keys-" + Guid.NewGuid().ToString("N"), company, flat, second, anna, partner);
        await using var db = fixture.Store.LightweightSession(seed.Tenant);
        db.Store(company); db.Store(flat, second); db.Store(anna, partner);
        await db.SaveChangesAsync();
        return seed;
    }

    private (ApartmentKeyService Keys, TenantSessionFactory Session) Open(string tenantId)
    {
        var tenant = new Mock<ITenantContext>(); tenant.SetupGet(x => x.TenantId).Returns(tenantId);
        var session = new TenantSessionFactory(fixture.Store, tenant.Object);
        var configuration = new ConfigurationBuilder().AddInMemoryCollection(new Dictionary<string, string?> { ["ConnectionStrings:DefaultConnection"] = fixture.Connection }).Build();
        return (new(new PartnerStore(session), new ShiftWorkReservation(configuration, session), TimeProvider.System), session);
    }

    private static AddKeysInput Add(Branch branch, params string[] numbers) => new(branch.Id, numbers, "Apartment", ApartmentKey.Office);

    [QualityCycleDatabaseFact]
    public async Task Keys_are_listed_per_apartment_with_number_tag_holder_and_history()
    {
        var s = await SeedAsync(); var (keys, _) = Open(s.Tenant);
        using var actor = ActivityScope.BeginActor(new ActivityActorSnapshot { Name = "Olli Office", Role = "admin" });
        await keys.AddAsync(Add(s.Flat, " 4721-1 ", "4721-2", ""), default);
        await keys.AddAsync(new(s.Second.Id, ["S 30"], "Storage", ApartmentKey.WithCustomer, "Blue cap"), default);

        var list = await keys.ListAsync(null, default);
        Assert.Equal(["4721-1", "4721-2", "S 30"], list.Select(x => x.Number));
        Assert.Equal(["K-001", "K-002", "K-003"], list.Select(x => x.Tag));
        Assert.Equal(("Harbour 1 A 2", "Harbour 1, 00100 Helsinki", "Synthetic homes"), (list[0].BranchName, list[0].Address, list[0].CompanyName));
        Assert.Equal((ApartmentKey.WithCustomer, "Storage", "Blue cap"), (list[2].Place, list[2].Opens, list[2].Notes));
        Assert.Equal(("Registered, in the office", "Olli Office"), (list[0].History[0].What, list[0].History[0].ByName));
        Assert.Equal(3, (await keys.ListAsync(s.Company.Id, default)).Count);
        Assert.Empty(await keys.ListAsync(Guid.NewGuid(), default));
    }

    [QualityCycleDatabaseFact]
    public async Task A_number_is_used_once_per_apartment_and_a_refused_batch_saves_nothing()
    {
        var s = await SeedAsync(); var (keys, _) = Open(s.Tenant);
        await keys.AddAsync(Add(s.Flat, "ab 12"), default);
        await Assert.ThrowsAsync<InventoryConflictException>(() => keys.AddAsync(Add(s.Flat, "NEW", "AB 12"), default));
        await Assert.ThrowsAsync<InventoryConflictException>(() => keys.AddAsync(Add(s.Flat, "X1", "x1"), default));
        await Assert.ThrowsAsync<ValidationException>(() => keys.AddAsync(Add(s.Flat, " "), default));
        await Assert.ThrowsAsync<ValidationException>(() => keys.AddAsync(Add(s.Flat, new string('9', 41)), default));
        await Assert.ThrowsAsync<ValidationException>(() => keys.AddAsync(new(s.Flat.Id, ["1"], "Roof", ApartmentKey.Office), default));
        await Assert.ThrowsAsync<ValidationException>(() => keys.AddAsync(new(s.Flat.Id, ["1"], "Apartment", ApartmentKey.Missing), default));
        await Assert.ThrowsAsync<ValidationException>(() => keys.AddAsync(new(Guid.NewGuid(), ["1"], "Apartment", ApartmentKey.Office), default));
        Assert.Single(await keys.ListAsync(null, default));
        // The same number on another apartment's key is fine.
        await keys.AddAsync(Add(s.Second, "AB 12"), default);
    }

    [QualityCycleDatabaseFact]
    public async Task A_key_moves_between_one_holder_at_a_time_and_a_missing_key_names_who_had_it_last()
    {
        var s = await SeedAsync(); var (keys, _) = Open(s.Tenant);
        var key = (await keys.AddAsync(Add(s.Flat, "7"), default))[0];
        await Assert.ThrowsAsync<ValidationException>(() => keys.MoveAsync(key.Id, new(key.Version, ApartmentKey.WithEmployee, s.Partner.Id), default));
        await Assert.ThrowsAsync<ValidationException>(() => keys.MoveAsync(key.Id, new(key.Version, "Somewhere"), default));
        await Assert.ThrowsAsync<InventoryConflictException>(() => keys.MoveAsync(key.Id, new(key.Version, ApartmentKey.Office), default));

        var given = await keys.MoveAsync(key.Id, new(key.Version, ApartmentKey.WithEmployee, s.Anna.Id), default);
        Assert.Equal((ApartmentKey.WithEmployee, "Anna Test", "Given to Anna Test"), (given.Place, given.EmployeeName, given.History[0].What));
        await Assert.ThrowsAsync<InventoryConflictException>(() => keys.MoveAsync(key.Id, new(key.Version, ApartmentKey.Office), default)); // stale version
        await Assert.ThrowsAsync<InventoryConflictException>(() => keys.MoveAsync(key.Id, new(given.Version, ApartmentKey.Retired, null, "Old"), default));
        await Assert.ThrowsAsync<ValidationException>(() => keys.MoveAsync(key.Id, new(given.Version, ApartmentKey.Missing, null, " "), default));

        var missing = await keys.MoveAsync(key.Id, new(given.Version, ApartmentKey.Missing, null, "Not in the bag"), default);
        Assert.Equal((ApartmentKey.Missing, "Anna Test", "Not in the bag"), (missing.Place, missing.LastHolder, missing.History[0].Reason));
        Assert.Null(missing.EmployeeId);
        var found = await keys.MoveAsync(key.Id, new(missing.Version, ApartmentKey.Office), default);
        Assert.Equal((ApartmentKey.Office, null, "Found, back in the office"), (found.Place, found.LastHolder, found.History[0].What));
        Assert.Equal(4, found.History.Count);
    }

    [QualityCycleDatabaseFact]
    public async Task Editing_keeps_numbers_unique_and_a_retired_number_can_be_used_again()
    {
        var s = await SeedAsync(); var (keys, _) = Open(s.Tenant);
        var added = await keys.AddAsync(Add(s.Flat, "1", "2"), default);
        await Assert.ThrowsAsync<InventoryConflictException>(() => keys.EditAsync(added[0].Id, new(added[0].Version, "2", "Apartment"), default));
        var edited = await keys.EditAsync(added[0].Id, new(added[0].Version, "1B", "Building", "Main gate"), default);
        Assert.Equal(("1B", "Building", "Main gate", "Number changed from 1 to 1B"), (edited.Number, edited.Opens, edited.Notes, edited.History[0].What));
        await Assert.ThrowsAsync<ValidationException>(() => keys.MoveAsync(edited.Id, new(edited.Version, ApartmentKey.Retired), default));
        var retired = await keys.MoveAsync(edited.Id, new(edited.Version, ApartmentKey.Retired, null, "Lock changed"), default);
        await Assert.ThrowsAsync<InventoryConflictException>(() => keys.MoveAsync(retired.Id, new(retired.Version, ApartmentKey.Office), default));
        Assert.Equal("2", Assert.Single(await keys.ListAsync(null, default)).Number);
        Assert.Equal("K-003", (await keys.AddAsync(Add(s.Flat, "1b"), default))[0].Tag);
    }

    [QualityCycleDatabaseFact]
    public async Task Another_tenant_sees_and_changes_nothing()
    {
        var s = await SeedAsync(); var (keys, _) = Open(s.Tenant); var (other, _) = Open("keys-other-" + Guid.NewGuid().ToString("N"));
        var key = (await keys.AddAsync(Add(s.Flat, "1"), default))[0];
        Assert.Empty(await other.ListAsync(null, default));
        Assert.Empty(await other.ApartmentsAsync(default));
        await Assert.ThrowsAsync<NotFoundException>(() => other.MoveAsync(key.Id, new(key.Version, ApartmentKey.WithCustomer), default));
        await Assert.ThrowsAsync<ValidationException>(() => other.AddAsync(Add(s.Flat, "2"), default));
        Assert.Equal(2, (await keys.ApartmentsAsync(default)).Count);
    }

    [QualityCycleDatabaseFact]
    public async Task An_apartment_with_keys_still_held_cannot_be_deleted_and_returned_keys_go_with_it()
    {
        var s = await SeedAsync(); var (keys, session) = Open(s.Tenant);
        var key = (await keys.AddAsync(Add(s.Flat, "1"), default))[0];
        s.Flat.Deactivate();
        await using (var db = fixture.Store.LightweightSession(s.Tenant)) { db.Update((await db.LoadAsync<Branch>(s.Flat.Id))!); await db.SaveChangesAsync(); }
        var held = await Assert.ThrowsAsync<InactiveRecordDeleteConflictException>(() => ApartmentKeyRemoval.StageAsync(session.Session, [s.Flat.Id], default));
        Assert.StartsWith("1 key is not returned yet.", held.Message);
        await keys.MoveAsync(key.Id, new(key.Version, ApartmentKey.WithCustomer), default);
        await ApartmentKeyRemoval.StageAsync(session.Session, [s.Flat.Id], default);
        await new BranchRepository(session).DeleteAsync(s.Flat.Id, default);
        Assert.Empty(await keys.ListAsync(null, default));
    }
}
