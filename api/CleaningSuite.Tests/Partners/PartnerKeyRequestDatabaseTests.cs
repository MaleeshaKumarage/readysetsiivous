using CleaningSuite.Application.Common;
using CleaningSuite.Application.Inventory;
using CleaningSuite.Application.Partners;
using CleaningSuite.Application.Shifts;
using CleaningSuite.Application.Tenants;
using CleaningSuite.Domain.Companies;
using CleaningSuite.Domain.Employees;
using CleaningSuite.Domain.Inventory;
using CleaningSuite.Domain.Partners;
using CleaningSuite.Domain.Tenants;
using CleaningSuite.Infrastructure.Partners;
using CleaningSuite.Infrastructure.Persistence;
using CleaningSuite.Tests.QualityCycle;
using FluentValidation;
using Marten;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Moq;

namespace CleaningSuite.Tests.Partners;

[Collection("Database integration")]
public class PartnerKeyRequestDatabaseTests
{
    // Photo bytes kept in memory. The validator treats a single 0 byte as an invalid image.
    private sealed class MemoryKeyRequestFiles : IKeyRequestFileStore
    {
        public readonly Dictionary<(Guid Request, Guid Photo), byte[]> Stored = new();
        public Task SaveAsync(Guid requestId, KeyRequestPhoto photo, byte[] content, CancellationToken ct) { Stored[(requestId, photo.Id)] = content; return Task.CompletedTask; }
        public Task<byte[]?> ReadAsync(Guid requestId, KeyRequestPhoto photo, CancellationToken ct) => Task.FromResult(Stored.TryGetValue((requestId, photo.Id), out var bytes) ? bytes : null);
        public Task DeleteAsync(Guid requestId, KeyRequestPhoto photo) { Stored.Remove((requestId, photo.Id)); return Task.CompletedTask; }
    }

    private sealed record Fixture(PartnerKeyRequestService Service, Employee Partner, Employee OtherPartner, Employee Manager, Employee Cleaner, Employee Inactive, Employee Stranger, Branch Branch, Branch PlainBranch, Branch PricedBranch, TenantProfile Profile, Mock<ITenantProfileRepository> Profiles, MemoryKeyRequestFiles Files, Mock<IUploadContentValidator> Uploads, string TenantId, FixedClock Clock, ApartmentKeyService Keys, PartnerInvoiceSource Ledger);

    private static async Task<Fixture> Create()
    {
        var connection = Environment.GetEnvironmentVariable("QC_TEST_CONNECTION_STRING")!;
        var services = new ServiceCollection(); services.AddLogging();
        services.AddTestMarten(connection, databaseSchemaName: "partner_keys_" + Guid.NewGuid().ToString("N"));
        var provider = services.BuildServiceProvider();
        var store = provider.GetRequiredService<IDocumentStore>(); await store.Storage.ApplyAllConfiguredChangesToDatabaseAsync();
        var tenantId = "partner-keys-" + Guid.NewGuid().ToString("N");
        var tenant = new Mock<ITenantContext>(); tenant.SetupGet(t => t.TenantId).Returns(tenantId);
        var company = Company.Create("1234567-8", "Synthetic owner"); company.IsPartnerEnabled = true;
        var otherCompany = Company.Create("7654321-0", "Synthetic other owner"); otherCompany.IsPartnerEnabled = true;
        var partner = new Employee { Role = Employee.RolePartner, PartnerCompanyId = company.Id, IsActive = true };
        var otherPartner = new Employee { Role = Employee.RolePartner, PartnerCompanyId = otherCompany.Id, IsActive = true };
        var manager = new Employee { Role = Employee.RoleManager, IsActive = true };
        var cleaner = new Employee { Role = Employee.RoleEmployee, IsActive = true, FirstName = "Aino", LastName = "Virtanen" };
        var inactive = new Employee { Role = Employee.RoleEmployee, IsActive = false };
        var stranger = new Employee { Role = Employee.RoleEmployee, IsActive = true, FirstName = "Ilkka", LastName = "Korpi" };
        var branch = new Branch { CompanyId = company.Id, Name = "Synthetic lake flat", IsActive = true };
        // A customer without partner access: administrators can still create key requests for its work orders.
        var plainCompany = Company.Create("1111111-1", "Synthetic plain customer");
        var plainBranch = new Branch { CompanyId = plainCompany.Id, Name = "Synthetic office", IsActive = true };
        // A company with its own key fee, which overrides the tenant default.
        var pricedCompany = Company.Create("2222222-2", "Synthetic priced customer"); pricedCompany.KeyRequestFeeNet = 12.5m;
        var pricedBranch = new Branch { CompanyId = pricedCompany.Id, Name = "Synthetic warehouse", IsActive = true };
        using (var seed = store.LightweightSession(tenantId))
        {
            seed.Store(company); seed.Store(otherCompany); seed.Store(partner); seed.Store(otherPartner); seed.Store(manager); seed.Store(cleaner); seed.Store(inactive); seed.Store(stranger); seed.Store(branch); seed.Store(plainCompany); seed.Store(plainBranch); seed.Store(pricedCompany); seed.Store(pricedBranch);
            await seed.SaveChangesAsync();
        }
        var profile = new TenantProfile { Slug = "synthetic", KeyRequestFeeNet = 15m, DefaultVatRatePercent = 25.5m };
        var profiles = new Mock<ITenantProfileRepository>();
        profiles.Setup(p => p.GetAsync(tenantId, It.IsAny<CancellationToken>())).ReturnsAsync(profile);
        profiles.Setup(p => p.SaveAsync(tenantId, It.IsAny<TenantProfile>(), It.IsAny<CancellationToken>())).Returns(Task.CompletedTask);
        var config = new ConfigurationBuilder().AddInMemoryCollection(new Dictionary<string, string?> { { "ConnectionStrings:DefaultConnection", connection } }).Build();
        var session = new TenantSessionFactory(store, tenant.Object);
        var files = new MemoryKeyRequestFiles();
        // The real validator is covered by its own tests. Here an empty photo stands in for a file that is not a valid image.
        var uploads = new Mock<IUploadContentValidator>();
        uploads.Setup(v => v.ValidateKeyRequestPhoto(It.IsAny<ReadOnlyMemory<byte>>())).Returns(".jpg");
        uploads.Setup(v => v.ValidateKeyRequestPhoto(It.Is<ReadOnlyMemory<byte>>(m => m.Length == 0))).Throws(new ValidationException("Photo is not an image."));
        var clock = new FixedClock(Today);
        var service = new PartnerKeyRequestService(new PartnerStore(session), new ShiftWorkReservation(config, session), profiles.Object, tenant.Object, files, uploads.Object, clock);
        return new(service, partner, otherPartner, manager, cleaner, inactive, stranger, branch, plainBranch, pricedBranch, profile, profiles, files, uploads, tenantId, clock,
            new ApartmentKeyService(new PartnerStore(session), new ShiftWorkReservation(config, session), clock), new PartnerInvoiceSource(new PartnerStore(session)));
    }

    // The tests' dates are fixed, so the clock is too: "today" is 25 Nov 2026 in Helsinki.
    private static readonly DateTimeOffset Today = new(2026, 11, 25, 10, 0, 0, TimeSpan.Zero);
    // Tests that complete a request move the clock to its day, as staff would.
    private sealed class FixedClock(DateTimeOffset now) : TimeProvider { public DateTimeOffset Now { get; set; } = now; public override DateTimeOffset GetUtcNow() => Now; }
    private static readonly DateTimeOffset RequestDay = new(2026, 12, 1, 9, 0, 0, TimeSpan.Zero);

    private static async Task<PartnerKeyRequestDto> Pickup(Fixture f, DateOnly day) =>
        await f.Service.Create(f.Partner.Id, new(Guid.NewGuid(), f.Branch.Id, "Pickup", day), default);

    private static CreateStaffKeyRequest StaffPickup(Fixture f, Guid? clientId = null, string start = "09:00", string end = "09:30", Guid? employee = null) =>
        new(clientId ?? Guid.NewGuid(), f.PlainBranch.Id, "Pickup", new DateOnly(2026, 12, 4), start, end, employee ?? f.Cleaner.Id, "Keys at reception");

    [QualityCycleDatabaseFact]
    public async Task A_manager_creates_a_timed_assigned_key_request_for_a_company_without_partner_access()
    {
        var f = await Create();
        var clientId = Guid.NewGuid();
        var created = await f.Service.CreateForStaff(f.Manager.Id, StaffPickup(f, clientId), default);

        Assert.Equal(("Pickup", "Requested", f.PlainBranch.Id, f.PlainBranch.CompanyId), (created.Kind, created.Status, created.BranchId, created.CompanyId));
        Assert.Equal((f.Cleaner.Id, "Aino Virtanen"), (created.AssignedEmployeeId, created.AssignedEmployeeName));
        // 09:00-09:30 in Helsinki in December (UTC+2), and the current fee frozen with it.
        Assert.Equal((new DateTime(2026, 12, 4, 7, 0, 0, DateTimeKind.Utc), new DateTime(2026, 12, 4, 7, 30, 0, DateTimeKind.Utc)), (created.StartUtc, created.EndUtc));
        Assert.Equal((15m, 25.5m, "Keys at reception"), (created.FeeNet, created.VatRatePercent, created.Notes));
        Assert.Equal(created.Id, (await f.Service.CreateForStaff(f.Manager.Id, StaffPickup(f, clientId), default)).Id);
        Assert.Single((await f.Service.List(f.Manager.Id, true, f.PlainBranch.CompanyId, default)).Items);
        Assert.Contains((await f.Service.Assigned(f.Cleaner.Id, default)), item => item.Id == created.Id);
    }

    [QualityCycleDatabaseFact]
    public async Task A_company_key_fee_overrides_the_default_fee()
    {
        var f = await Create();
        var priced = await f.Service.CreateForStaff(f.Manager.Id, StaffPickup(f) with { BranchId = f.PricedBranch.Id }, default);
        var plain = await f.Service.CreateForStaff(f.Manager.Id, StaffPickup(f), default);
        Assert.Equal((12.5m, 15m), (priced.FeeNet, plain.FeeNet));
    }

    [QualityCycleDatabaseFact]
    public async Task Only_managers_create_staff_key_requests_and_bad_input_is_refused()
    {
        var f = await Create();
        await Assert.ThrowsAsync<UnauthorizedAccessException>(() => f.Service.CreateForStaff(f.Partner.Id, StaffPickup(f), default));
        await Assert.ThrowsAsync<UnauthorizedAccessException>(() => f.Service.CreateForStaff(f.Cleaner.Id, StaffPickup(f), default));
        await Assert.ThrowsAsync<ValidationException>(() => f.Service.CreateForStaff(f.Manager.Id, StaffPickup(f, start: "10:00", end: "09:00"), default));
        await Assert.ThrowsAsync<ValidationException>(() => f.Service.CreateForStaff(f.Manager.Id, StaffPickup(f, employee: f.Inactive.Id), default));
        await Assert.ThrowsAsync<ValidationException>(() => f.Service.CreateForStaff(f.Manager.Id, StaffPickup(f, employee: f.Partner.Id), default));
        await Assert.ThrowsAsync<ValidationException>(() => f.Service.CreateForStaff(f.Manager.Id, StaffPickup(f) with { BranchId = Guid.NewGuid() }, default));
        Assert.Empty((await f.Service.List(f.Manager.Id, true, f.PlainBranch.CompanyId, default)).Items);
    }

    [QualityCycleDatabaseFact]
    public async Task A_partner_pickup_request_freezes_the_current_fee_and_retries_idempotently()
    {
        var f = await Create();
        var created = await f.Service.Create(f.Partner.Id, new(Guid.NewGuid(), f.Branch.Id, "Pickup", new DateOnly(2026, 12, 1), "Lockbox 1234"), default);

        Assert.Equal("Pickup", created.Kind);
        Assert.Equal("Requested", created.Status);
        Assert.Equal(15m, created.FeeNet);
        Assert.Equal(25.5m, created.VatRatePercent);
        Assert.Equal("Synthetic lake flat", created.BranchName);

        // A retry with the same client request identifier returns the stored request, not a duplicate.
        var clientId = Guid.NewGuid();
        var first = await f.Service.Create(f.Partner.Id, new(clientId, f.Branch.Id, "Handover", new DateOnly(2026, 12, 2)), default);
        var retry = await f.Service.Create(f.Partner.Id, new(clientId, f.Branch.Id, "Handover", new DateOnly(2026, 12, 2)), default);
        Assert.Equal(first.Id, retry.Id);
        var list = await f.Service.List(f.Partner.Id, false, null, default);
        Assert.Equal(2, list.Items.Count);
    }

    [QualityCycleDatabaseFact]
    public async Task A_later_fee_change_does_not_rewrite_requests_already_submitted()
    {
        var f = await Create();
        var created = await Pickup(f, new DateOnly(2026, 12, 1));

        f.Profile.KeyRequestFeeNet = 40m;
        var list = await f.Service.List(f.Partner.Id, false, null, default);

        Assert.Equal(40m, list.FeeNet);
        Assert.Equal(15m, list.Items.Single(x => x.Id == created.Id).FeeNet);
    }

    [QualityCycleDatabaseFact]
    public async Task A_partner_cannot_request_keys_for_a_past_day_but_today_is_fine()
    {
        var f = await Create();
        var ex = await Assert.ThrowsAsync<ValidationException>(() => Pickup(f, new DateOnly(2026, 11, 24)));
        Assert.Equal("Date", Assert.Single(ex.Errors).PropertyName);
        Assert.Empty((await f.Service.List(f.Partner.Id, false, null, default)).Items);

        var today = await Pickup(f, new DateOnly(2026, 11, 25));
        Assert.Equal("Requested", today.Status);
    }

    [QualityCycleDatabaseFact]
    public async Task Missing_or_unknown_fields_are_named_together()
    {
        var f = await Create();
        var ex = await Assert.ThrowsAsync<ValidationException>(() =>
            f.Service.Create(f.Partner.Id, new(Guid.Empty, Guid.Empty, "Repaint", default), default));
        var fields = ex.Errors.Select(e => e.PropertyName).OrderBy(x => x).ToArray();
        Assert.Equal(new[] { "BranchId", "ClientRequestId", "Date", "Kind" }, fields);
    }

    [QualityCycleDatabaseFact]
    public async Task Cancelling_needs_a_reason_the_current_revision_and_the_owning_company()
    {
        var f = await Create();
        var created = await Pickup(f, new DateOnly(2026, 12, 1));

        await Assert.ThrowsAsync<ValidationException>(() => f.Service.Cancel(f.Partner.Id, created.Id, 1, "   ", default));
        await Assert.ThrowsAsync<ShiftConflictException>(() => f.Service.Cancel(f.Partner.Id, created.Id, 7, "Changed plans", default));
        await Assert.ThrowsAsync<NotFoundException>(() => f.Service.Cancel(f.OtherPartner.Id, created.Id, 1, "Not theirs", default));

        var cancelled = await f.Service.Cancel(f.Partner.Id, created.Id, 1, "Changed plans", default);
        Assert.Equal("Cancelled", cancelled.Status);
        Assert.Equal("Changed plans", cancelled.CancellationReason);
        Assert.Equal(2, cancelled.Revision);
    }

    [QualityCycleDatabaseFact]
    public async Task Only_managers_set_the_fee_and_it_rejects_negative_amounts()
    {
        var f = await Create();
        await Assert.ThrowsAsync<UnauthorizedAccessException>(() => f.Service.SetFee(f.Partner.Id, new(20m), default));
        await Assert.ThrowsAsync<ValidationException>(() => f.Service.SetFee(f.Manager.Id, new(-1m), default));

        var list = await f.Service.SetFee(f.Manager.Id, new(22.5m), default);
        Assert.Equal(22.5m, list.FeeNet);
        f.Profiles.Verify(p => p.SaveAsync(f.TenantId, It.IsAny<TenantProfile>(), It.IsAny<CancellationToken>()), Times.Once);
    }

    [QualityCycleDatabaseFact]
    public async Task Staff_assign_an_active_employee_and_partners_cannot()
    {
        var f = await Create();
        var created = await Pickup(f, new DateOnly(2026, 12, 1));

        await Assert.ThrowsAsync<UnauthorizedAccessException>(() => f.Service.Assign(f.Partner.Id, created.Id, new(created.Revision, f.Cleaner.Id), default));
        await Assert.ThrowsAsync<ShiftConflictException>(() => f.Service.Assign(f.Manager.Id, created.Id, new(9, f.Cleaner.Id), default));
        await Assert.ThrowsAsync<ValidationException>(() => f.Service.Assign(f.Manager.Id, created.Id, new(created.Revision, f.Inactive.Id), default));
        await Assert.ThrowsAsync<ValidationException>(() => f.Service.Assign(f.Manager.Id, created.Id, new(created.Revision, f.Partner.Id), default));

        var assigned = await f.Service.Assign(f.Manager.Id, created.Id, new(created.Revision, f.Cleaner.Id), default);
        Assert.Equal(f.Cleaner.Id, assigned.AssignedEmployeeId);
        Assert.Equal("Aino Virtanen", assigned.AssignedEmployeeName);
        Assert.Equal(created.Revision + 1, assigned.Revision);

        // The partner's view of the same request hides the assignee.
        var partnerView = (await f.Service.List(f.Partner.Id, false, null, default)).Items.Single();
        Assert.Null(partnerView.AssignedEmployeeId);
        Assert.Null(partnerView.AssignedEmployeeName);
        Assert.Empty(partnerView.Photos!);
    }

    // B12: keys are collected or handed over on the requested day, so staff cannot mark the request done before it.
    [QualityCycleDatabaseFact]
    public async Task A_key_request_can_be_completed_before_its_day()
    {
        var f = await Create();
        var created = await Pickup(f, new DateOnly(2026, 12, 1));
        var assigned = await f.Service.Assign(f.Manager.Id, created.Id, new(created.Revision, f.Cleaner.Id), default);

        // The clock is before the request day: the keys were handed over early, and that is allowed.
        Assert.True(f.Clock.Now < new DateTimeOffset(2026, 11, 30, 22, 0, 0, TimeSpan.Zero));
        var completed = await f.Service.Complete(f.Manager.Id, created.Id, new(assigned.Revision), default);
        Assert.Equal("Completed", completed.Status);
    }

    [QualityCycleDatabaseFact]
    public async Task Completion_needs_an_assignee_and_records_the_completion_time()
    {
        var f = await Create();
        var created = await Pickup(f, new DateOnly(2026, 12, 1));

        await Assert.ThrowsAsync<ShiftConflictException>(() => f.Service.Complete(f.Manager.Id, created.Id, new(created.Revision), default));

        var assigned = await f.Service.Assign(f.Manager.Id, created.Id, new(created.Revision, f.Cleaner.Id), default);
        f.Clock.Now = RequestDay;
        var completed = await f.Service.Complete(f.Manager.Id, created.Id, new(assigned.Revision), default);
        Assert.Equal("Completed", completed.Status);
        Assert.NotNull(completed.CompletedUtc);

        // Once completed, the request cannot be reassigned or cancelled by the partner.
        await Assert.ThrowsAsync<ShiftConflictException>(() => f.Service.Assign(f.Manager.Id, created.Id, new(completed.Revision, f.Manager.Id), default));
        await Assert.ThrowsAsync<ShiftConflictException>(() => f.Service.Cancel(f.Partner.Id, created.Id, completed.Revision, "Too late", default));
    }

    [QualityCycleDatabaseFact]
    public async Task Photos_need_an_assignee_and_stop_at_the_limit()
    {
        var f = await Create();
        var created = await Pickup(f, new DateOnly(2026, 12, 1));

        await Assert.ThrowsAsync<ShiftConflictException>(() => f.Service.AddPhoto(f.Manager.Id, created.Id, [1, 2, 3], default));

        // Once assigned, the employee can photograph the visit before completing it.
        var assigned = await f.Service.Assign(f.Manager.Id, created.Id, new(created.Revision, f.Cleaner.Id), default);
        var withPhoto = await f.Service.AddPhoto(f.Cleaner.Id, created.Id, [1, 2, 3], default);
        Assert.Single(withPhoto.Photos!);
        Assert.Equal(3, withPhoto.Photos![0].SizeBytes);
        Assert.Equal("Requested", withPhoto.Status);

        f.Clock.Now = RequestDay;
        var completed = await f.Service.Complete(f.Cleaner.Id, created.Id, new(withPhoto.Revision), default);
        for (var i = 1; i < PartnerKeyRequest.MaxPhotos; i++) await f.Service.AddPhoto(f.Cleaner.Id, created.Id, [1, (byte)i], default);
        await Assert.ThrowsAsync<ShiftConflictException>(() => f.Service.AddPhoto(f.Cleaner.Id, created.Id, [9], default));
        Assert.Equal(PartnerKeyRequest.MaxPhotos, f.Files.Stored.Count);
        Assert.Equal("Completed", completed.Status);
    }

    [QualityCycleDatabaseFact]
    public async Task Photos_cannot_be_added_to_a_cancelled_request()
    {
        var f = await Create();
        var created = await Pickup(f, new DateOnly(2026, 12, 1));
        var assigned = await f.Service.Assign(f.Manager.Id, created.Id, new(created.Revision, f.Cleaner.Id), default);
        await f.Service.Cancel(f.Partner.Id, created.Id, assigned.Revision, "Not needed", default);

        await Assert.ThrowsAsync<ShiftConflictException>(() => f.Service.AddPhoto(f.Cleaner.Id, created.Id, [1], default));
    }

    [QualityCycleDatabaseFact]
    public async Task A_rejected_photo_stores_nothing_and_only_managers_read_photos()
    {
        var f = await Create();
        var created = await Pickup(f, new DateOnly(2026, 12, 1));
        var assigned = await f.Service.Assign(f.Manager.Id, created.Id, new(created.Revision, f.Cleaner.Id), default);
        f.Clock.Now = RequestDay;
        await f.Service.Complete(f.Manager.Id, created.Id, new(assigned.Revision), default);

        await Assert.ThrowsAsync<ValidationException>(() => f.Service.AddPhoto(f.Manager.Id, created.Id, [], default));
        Assert.Empty(f.Files.Stored);

        var withPhoto = await f.Service.AddPhoto(f.Manager.Id, created.Id, [7, 7], default);
        Assert.Single(withPhoto.Photos!);
        var photoId = withPhoto.Photos!.Single().Id;
        var file = await f.Service.Photo(f.Manager.Id, created.Id, photoId, default);
        Assert.Equal(new byte[] { 7, 7 }, file.Content);
        Assert.Equal("image/jpeg", file.ContentType);
        await Assert.ThrowsAsync<UnauthorizedAccessException>(() => f.Service.Photo(f.Partner.Id, created.Id, photoId, default));
    }

    [QualityCycleDatabaseFact]
    public async Task Partners_see_completion_photos_but_not_the_assignee()
    {
        var f = await Create();
        var created = await Pickup(f, new DateOnly(2026, 12, 1));
        var assigned = await f.Service.Assign(f.Manager.Id, created.Id, new(created.Revision, f.Cleaner.Id), default);
        f.Clock.Now = RequestDay;
        var completed = await f.Service.Complete(f.Manager.Id, created.Id, new(assigned.Revision), default);
        var withPhoto = await f.Service.AddPhoto(f.Manager.Id, created.Id, [4, 5, 6], default);
        var photoId = withPhoto.Photos!.Single().Id;

        var partnerView = (await f.Service.List(f.Partner.Id, false, null, default)).Items.Single();
        Assert.Single(partnerView.Photos!);
        Assert.Null(partnerView.AssignedEmployeeId);
        Assert.Null(partnerView.AssignedEmployeeName);

        var file = await f.Service.PartnerPhoto(f.Partner.Id, created.Id, photoId, default);
        Assert.Equal(new byte[] { 4, 5, 6 }, file.Content);
        await Assert.ThrowsAsync<NotFoundException>(() => f.Service.PartnerPhoto(f.OtherPartner.Id, created.Id, photoId, default));
        Assert.Equal("Completed", completed.Status);
    }

    [QualityCycleDatabaseFact]
    public async Task The_assigned_employee_completes_and_photographs_their_key_request_and_nobody_else_can()
    {
        var f = await Create();
        var created = await Pickup(f, new DateOnly(2026, 12, 1));
        var assigned = await f.Service.Assign(f.Manager.Id, created.Id, new(created.Revision, f.Cleaner.Id), default);

        // Someone else's employee account cannot complete or photograph it.
        await Assert.ThrowsAsync<UnauthorizedAccessException>(() => f.Service.Complete(f.Stranger.Id, created.Id, new(assigned.Revision), default));
        await Assert.ThrowsAsync<UnauthorizedAccessException>(() => f.Service.AddPhoto(f.Stranger.Id, created.Id, [1], default));

        var mine = await f.Service.Assigned(f.Cleaner.Id, default);
        Assert.Single(mine);
        Assert.Equal(created.Id, mine[0].Id);
        Assert.Empty(await f.Service.Assigned(f.Stranger.Id, default));

        f.Clock.Now = RequestDay;
        var completed = await f.Service.Complete(f.Cleaner.Id, created.Id, new(assigned.Revision), default);
        Assert.Equal("Completed", completed.Status);
        var withPhoto = await f.Service.AddPhoto(f.Cleaner.Id, created.Id, [8, 9], default);
        var photoId = withPhoto.Photos!.Single().Id;

        var file = await f.Service.Photo(f.Cleaner.Id, created.Id, photoId, default);
        Assert.Equal(new byte[] { 8, 9 }, file.Content);
        await Assert.ThrowsAsync<UnauthorizedAccessException>(() => f.Service.Photo(f.Stranger.Id, created.Id, photoId, default));

        // The assignee cannot reassign the request, only managers can.
        await Assert.ThrowsAsync<UnauthorizedAccessException>(() => f.Service.Assign(f.Cleaner.Id, created.Id, new(completed.Revision, f.Stranger.Id), default));
    }

    private static async Task<PartnerKeyRequestDto> Assigned(Fixture f, string kind)
    {
        var created = await f.Service.Create(f.Partner.Id, new(Guid.NewGuid(), f.Branch.Id, kind, new DateOnly(2026, 12, 1)), default);
        return await f.Service.Assign(f.Manager.Id, created.Id, new(created.Revision, f.Cleaner.Id), default);
    }

    [QualityCycleDatabaseFact]
    public async Task A_pickup_moves_the_ticked_keys_to_the_employee_registers_a_typed_one_and_notes_what_was_not_received()
    {
        var f = await Create();
        var keys = await f.Keys.AddAsync(new(f.Branch.Id, ["4721-1", "4721-2"], "Apartment", ApartmentKey.WithCustomer), default);
        await f.Keys.AddAsync(new(f.Branch.Id, ["IN-1"], "Apartment", ApartmentKey.Office), default);
        var request = await Assigned(f, "Pickup");
        // Only keys the customer has can be picked up, and a partner never sees them.
        Assert.Equal(["4721-1", "4721-2"], request.KeyChoices!.Select(x => x.Number));
        var partnerView = (await f.Service.List(f.Partner.Id, false, null, default)).Items.Single();
        Assert.Null(partnerView.KeyChoices); Assert.Null(partnerView.Keys);

        await Assert.ThrowsAsync<ValidationException>(() => f.Service.Complete(f.Cleaner.Id, request.Id, new(request.Revision, [], [" "]), default));
        Assert.Contains("already in the list", (await Assert.ThrowsAsync<InventoryConflictException>(() => f.Service.Complete(f.Cleaner.Id, request.Id, new(request.Revision, [], ["4721-2"]), default))).Message);
        Assert.Contains("in the office", (await Assert.ThrowsAsync<InventoryConflictException>(() => f.Service.Complete(f.Cleaner.Id, request.Id, new(request.Revision, [], ["in-1"]), default))).Message);

        var done = await f.Service.Complete(f.Cleaner.Id, request.Id, new(request.Revision, [keys[0].Id], ["F-208"]), default);
        Assert.Equal(("Completed", null), (done.Status, done.KeyChoices));
        Assert.Equal([("4721-1", true), ("4721-2", false), ("F-208", true)], done.Keys!.Select(x => (x.Number, x.ChangedHands)));
        Assert.Null((await f.Service.List(f.Partner.Id, false, null, default)).Items.Single().Keys);

        var all = (await f.Keys.ListAsync(null, default)).ToDictionary(x => x.Number);
        Assert.Equal((ApartmentKey.WithEmployee, "Aino Virtanen", "Picked up from the customer by Aino Virtanen"), (all["4721-1"].Place, all["4721-1"].EmployeeName, all["4721-1"].History[0].What));
        Assert.Equal((ApartmentKey.WithCustomer, "Not received at the pickup"), (all["4721-2"].Place, all["4721-2"].History[0].What));
        Assert.Equal((ApartmentKey.WithEmployee, "K-004", f.Branch.Id), (all["F-208"].Place, all["F-208"].Tag, all["F-208"].BranchId));
        Assert.Equal(["4721-1", "F-208"], (await f.Keys.MineAsync(f.Cleaner.Id, default)).Select(x => x.Number));
    }

    [QualityCycleDatabaseFact]
    public async Task A_handover_returns_the_ticked_keys_to_the_customer_and_refuses_a_key_that_moved()
    {
        var f = await Create();
        var keys = await f.Keys.AddAsync(new(f.Branch.Id, ["1", "2", "3"], "Apartment", ApartmentKey.Office), default);
        foreach (var key in keys.Take(2)) await f.Keys.MoveAsync(key.Id, new(key.Version, ApartmentKey.WithEmployee, f.Cleaner.Id), default);
        var other = (await f.Keys.AddAsync(new(f.PlainBranch.Id, ["9"], "Apartment", ApartmentKey.Office), default))[0];
        var request = await Assigned(f, "Handover");
        Assert.Equal(["1", "2", "3"], request.KeyChoices!.Select(x => x.Number));
        await Assert.ThrowsAsync<ValidationException>(() => f.Service.Complete(f.Cleaner.Id, request.Id, new(request.Revision, [], []), default));
        // Another apartment's key is never accepted.
        await Assert.ThrowsAsync<InventoryConflictException>(() => f.Service.Complete(f.Cleaner.Id, request.Id, new(request.Revision, [other.Id], []), default));

        var done = await f.Service.Complete(f.Cleaner.Id, request.Id, new(request.Revision, [keys[0].Id], []), default);
        // Key 3 stayed in the office and was not expected, so only the employee's own key 2 is noted.
        Assert.Equal([("1", true), ("2", false)], done.Keys!.Select(x => (x.Number, x.ChangedHands)));
        var all = (await f.Keys.ListAsync(null, default)).Where(x => x.BranchId == f.Branch.Id).ToDictionary(x => x.Number);
        Assert.Equal((ApartmentKey.WithCustomer, ApartmentKey.WithEmployee, ApartmentKey.Office), (all["1"].Place, all["2"].Place, all["3"].Place));
        Assert.Single(all["3"].History);

        var second = await Assigned(f, "Handover");
        await f.Keys.MoveAsync(keys[2].Id, new(all["3"].Version, ApartmentKey.Missing, null, "Lost"), default);
        await Assert.ThrowsAsync<InventoryConflictException>(() => f.Service.Complete(f.Manager.Id, second.Id, new(second.Revision, [keys[2].Id], []), default));
        Assert.Equal("Requested", (await f.Service.Assigned(f.Cleaner.Id, default)).Single(x => x.Id == second.Id).Status);
    }

    [QualityCycleDatabaseFact]
    public async Task A_handover_of_keys_never_registered_and_an_older_page_still_complete()
    {
        var f = await Create();
        var handover = await Assigned(f, "Handover");
        Assert.Empty((await f.Service.Complete(f.Cleaner.Id, handover.Id, new(handover.Revision, [], []), default)).Keys!);
        var pickup = await Assigned(f, "Pickup");
        Assert.Equal("Completed", (await f.Service.Complete(f.Cleaner.Id, pickup.Id, new(pickup.Revision), default)).Status);
    }

    [QualityCycleDatabaseFact]
    public async Task An_employee_can_only_return_or_report_a_key_they_have()
    {
        var f = await Create();
        var key = (await f.Keys.AddAsync(new(f.Branch.Id, ["1"], "Apartment", ApartmentKey.Office), default))[0];
        key = await f.Keys.MoveAsync(key.Id, new(key.Version, ApartmentKey.WithEmployee, f.Cleaner.Id), default);
        await Assert.ThrowsAsync<NotFoundException>(() => f.Keys.MoveMineAsync(f.Stranger.Id, key.Id, new(key.Version, ApartmentKey.Office), default));
        await Assert.ThrowsAsync<ValidationException>(() => f.Keys.MoveMineAsync(f.Cleaner.Id, key.Id, new(key.Version, ApartmentKey.WithCustomer), default));
        await Assert.ThrowsAsync<ValidationException>(() => f.Keys.MoveMineAsync(f.Cleaner.Id, key.Id, new(key.Version, ApartmentKey.Missing), default));
        Assert.Empty(await f.Keys.MineAsync(f.Stranger.Id, default));
        Assert.Empty(await f.Keys.MoveMineAsync(f.Cleaner.Id, key.Id, new(key.Version, ApartmentKey.Missing, null, "Not in my bag"), default));
        var missing = (await f.Keys.ListAsync(null, default)).Single();
        Assert.Equal((ApartmentKey.Missing, "Aino Virtanen"), (missing.Place, missing.LastHolder));
        await Assert.ThrowsAsync<NotFoundException>(() => f.Keys.MoveMineAsync(f.Cleaner.Id, key.Id, new(missing.Version, ApartmentKey.Office), default));
    }

    [QualityCycleDatabaseFact]
    public async Task The_ledger_reads_completed_key_jobs_by_their_day()
    {
        var f = await Create();
        var done = await Assigned(f, "Handover"); // 1 Dec 2026
        await f.Service.Complete(f.Cleaner.Id, done.Id, new(done.Revision, [], []), default);
        await Assigned(f, "Handover");
        Assert.Equal(done.Id, Assert.Single(await f.Ledger.ListKeyJobsAsync(new(2026, 12, 1), new(2026, 12, 31), default)).Id);
        Assert.Empty(await f.Ledger.ListKeyJobsAsync(new(2026, 11, 1), new(2026, 11, 30), default));
    }
}
